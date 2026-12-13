---
title: "Alan Wake 2 渲染实现分析：Mesh Shader 驱动几何、两级 HZB 补绘与五 MRT GBuffer"
date: "2026-11-20T14:53:28+08:00"
permalink: 2026/11/20/alan-wake-2-rendering-analysis/
categories:
  - 图形学
tags:
  - 渲染分析
  - GPU-Driven
  - Alan Wake 2
  - Mesh Shader
  - DX12
mathjax: true
---

基于 14:53:28 湖岸场景的 4K（3840×2160）FSR2 PIX 截帧，逐条展开图形队列全部 78 次 `ExecuteIndirect`，结合 12 级深度金字塔构建、Compute 间接参数回放前后字节级变更实证、五 MRT GBuffer 逐槽通道解读以及 GBuffer 之后的 7 组后续几何阶段，拆解 Northlight 引擎的 Mesh Shader GPU-Driven 几何管线。

<!-- more -->

<div class="rendering-article">

<div class="rendering-figures rendering-stages">
  <figure>
    <a href="/images/rendering-analysis/alan-wake-2/gbuffer-rtv2.jpg" target="_blank" rel="noreferrer">
      <img src="/images/rendering-analysis/alan-wake-2/gbuffer-rtv2.jpg" alt="事件 552 后的 GBuffer RTV 2 基础反照率" loading="lazy" />
    </a>
    <figcaption>事件 552（五 MRT GBuffer 结束）时的基础反照率 RTV 2：无光照与体积雾，右侧仅见裸露的暗灰湖底泥沙，水面与大气层尚未绘制。</figcaption>
  </figure>
  <figure>
    <a href="/images/rendering-analysis/alan-wake-2/lake-final.webp" target="_blank" rel="noreferrer">
      <img src="/images/rendering-analysis/alan-wake-2/lake-final.webp" alt="Alan Wake 2 14:53:28 FSR2 湖岸最终画面" loading="lazy" />
    </a>
    <figcaption>同一帧（14:53:28，3840×2160 FSR2）最终输出：叠加后续水面反射、冷色调体积雾与大气散射后的完整画面。</figcaption>
  </figure>
</div>

> **证据与方法说明**：截帧为 14:53:28 的 FSR2 湖岸帧（DX12，3840×2160）。文中编号统一使用 **PIX Global ID**，资源编号（如 `#86`、`#13360`、`obj#2176`）仅在本帧内有效。图形队列全部 78 次 `ExecuteIndirect` 的 `MaxCommandCount` 均为 `1`、`pCountBuffer` 为空——即每条命令通过独立偏移读取 12 字节 `(X, Y, Z)` 参数，被剔除归零的桶以 `0 × 0 × 0` 空跑而非依赖 Count Buffer 跳过。下文严格区分 **【回放实证】** 与 **【视觉/架构推断】**。

## 1. 全帧间接绘制与整帧执行流程

全帧图形队列除 78 次 `ExecuteIndirect`（59 条间接 `DispatchMesh` + 19 条间接 Compute `Dispatch`）外，还包含 **240 条直接 `Dispatch`**、**78 条直接 `DrawIndexedInstanced`** 与 **29 条直接 `DrawInstanced`**。主视图几何主体完全由 Mesh Shader 间接调度驱动：

| 绘制阶段 | Global ID 范围 | 间接 Mesh 命令 | 有效命令（\cdot Y\cdot Z > 0$） | Mesh 工作组总数 | 占比 |
|---|---:|---:|---:|---:|---:|
| 主视图深度 · 第一段 | 340–364 | 9 | 8 | 23,013 | 47.5% |
| 主视图深度 · 补绘（Disocclusion） | 501–514 | 7 | 5 | **47** | **0.1%** |
| 五 MRT GBuffer | 522–552 | 11 | 9 | 22,260 | 46.0% |
| 后续其他 Mesh 绘制（7 组子阶段） | 553–1475 | 32 | 15 | 3,086 | 6.4% |
| **全帧 Mesh 间接提交合计** | **1–1475** | **59** | **37** | **48,406** | **100%** |

<ol class="rendering-frame-flow" aria-label="Alan Wake 2 湖岸帧 GPU-Driven 几何执行流程">
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">前置计算</span><a href="#dual-stream">屏幕 / 剔除前置间接分派（234–249）</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>连续 8 条二维工作组间接 Compute <code>Dispatch</code>（<code>8×4</code> 至 <code>16×14</code>，共 572 组，分属 <code>obj#37/#38/#42/#46/#47/#48/#49/#54</code>）。</dd>
<dt>输出</dt><dd>为后续主视图可见性准备前置状态与参数。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">深度一轮</span><a href="#dual-stream">主视图预深度 · 第一段（340–364）</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>通过 <code>obj#2176</code>（7 个桶，11,802 组）与 <code>obj#13337</code>（2 个槽，11,211 组）两条并行参数流，仅绑定主深度 <code>#86</code> 写入首轮深度覆盖。</dd>
<dt>输出</dt><dd>主视图第一段深度 <code>#86</code>（合计 23,013 个 Mesh 工作组）→ 本帧 HZB 输入。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">深度金字塔</span><a href="#hzb-replay">单次 Dispatch 构建 12 级 HZB（367–369）</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>事件 367 将主深度 <code>#86</code> 从 <code>DEPTH_WRITE</code> 转为计算可读；事件 369 仅用一次 <code>64×64×1</code> Compute Dispatch 更新 2048×2048 <code>R16_FLOAT</code> 金字塔 <code>#13360</code> 的前 11 级 Mip。</dd>
<dt>输出</dt><dd>严格 2×2 Max 下采样的深度金字塔 <code>#13360</code> → 供给二级 Compute 剔除与独立分支剔除。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">两级剔除</span><a href="#hzb-replay">HZB 复测与间接参数缓冲改写（429–491）</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>429 采样 <code>#13360</code> 产出粗筛列表 → 469 更新 <code>#2186</code>（985→986）→ 478 间接发起 479（986 组）再读 <code>#13360</code> → 491 同步写出补绘参数 <code>#2187</code> 与 GBuffer 参数 <code>#2176</code> 后半段。</dd>
<dt>输出</dt><dd>补绘间接参数（<code>obj#2187</code> 偏移 48–228）与 GBuffer 间接参数（<code>obj#2176</code> 偏移 288–468）。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">深度补绘</span><a href="#dual-stream">主视图预深度 · 漏绘修补（501–514）</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>读取 <code>obj#2187</code> 中与第一段严格同偏移的 7 个桶，仅提交 <strong>47 个 Mesh 工作组</strong>（5 条有效、2 条归零）补齐主深度 <code>#86</code> 中的遮挡漏绘。</dd>
<dt>输出</dt><dd>完整的本帧主深度 <code>#86</code> → 供五 MRT GBuffer 做精确 Early-Z 深度测试。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">主表面</span><a href="#gbuffer-channels">独立分支裁剪 + 五 MRT GBuffer（516–552）</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>516/518 独立分支读 <code>#13360</code> 将 <code>obj#12121</code> 裁剪至 10,433 组（522/523 绘制），随后 535–552 消费 <code>obj#2176</code> 后半段 9 个桶（11,827 组），共同写入 5 张颜色附件（<code>#60/#43/#44/#136/#45</code>）+ 主深度 <code>#86</code>。</dd>
<dt>输出</dt><dd>全部不透明/植被/角色的法线、SSS、反照率、分层 ID 与毛发参数（共 22,260 组）。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">后续几何</span><a href="#post-gbuffer">多视图、跨 Pass 复用与水面透明层（556–1310）</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>32 次间接 <code>DispatchMesh</code>（15 条有效，3,086 组）按 RTV/DSV 分为 7 组子阶段：含单通道遮罩、多槽位自动裁零的阴影/反射视图、206 组跨 4 阶段复用的独立集合，以及 <code>1076–1095</code> 绑定主深度 <code>#86</code> 的 2,092 组重头覆盖层。</dd>
<dt>输出</dt><dd>水面、透明、辅助视图与后续照明/合成所需表面数据。</dd>
</dl>
</div>
</li>
</ol>

<span id="dual-stream"></span>

## 2. 双参数缓冲流与逐桶偏移对齐规律【回放实证】

把主视图第一段深度（340–364）、深度补绘（501–514）与五 MRT GBuffer（522–552）的间接参数缓冲和字节偏移横向排开，能直接看出 Northlight 引擎的几何分流与桶布局设计：

1. **所有桶偏移均为 12 字节整数倍**：DX12 D3D12_DISPATCH_MESH_ARGUMENTS 结构为 3 个 UINT32（ThreadGroupCountX/Y/Z，恰好 12 字节），引擎把不同材质/PSO 桶紧凑排列在同一参数缓冲的固定 12 字节槽位中。
2. **主视图明确拆成两条并行 Meshlet 参数流**：
   - **主几何流 A（obj#2176 / obj#2187）**：覆盖 7 个深度桶 + 9 个 GBuffer 桶。注意补绘缓冲 obj#2187 的 7 个偏移与第一段 obj#2176 **完全一一对应**；而且 第一段 (11,802) + 补绘 (47) = 11,849，与 GBuffer 阶段消费 obj#2176 后半段（偏移 288–468）的总工作组 **11,827** 几乎严丝合缝！
   - **独立分支流 B（obj#13337 → obj#12121）**：在深度与 GBuffer 两阶段均固定读取偏移 80 与 92（其中偏移 92 本帧均为 0），单凭偏移 80 一条命令就在深度阶段产出 **11,211 组**、经事件 516/518 HZB 裁剪后在 GBuffer 阶段产出 **10,433 组**（缩减约 6.9%），几乎独占整个主视图一半的 Meshlet 负载。

### 逐桶工作组精确对照表

| 桶路径 | 第一段深度（obj#2176 / #13337） | 深度补绘（obj#2187） | 五 MRT GBuffer（obj#2176 / #12121） |
|---|---:|---:|---:|
| 流 A · 桶 1（偏移 48 / GBuffer 288,312） | 3（#340） | 4（#501） | 0 + 7（#535,#537） |
| 流 A · 桶 2（偏移 132 / GBuffer 372） | 1,286（#342） | 6（#503） | 1,292（#539，恰好 +6$） |
| 流 A · 桶 3（偏移 144 / GBuffer 384） | 1,800（#344） | 4（#505） | 1,788（#541） |
| 流 A · 桶 4（偏移 192 / GBuffer 408,432） | 5,513（#346） | **30**（#507） | 15 + 4,151（#543,#545） |
| 流 A · 桶 5（偏移 204 / GBuffer 444） | 49（#348） | 0（#509） | 1,807（#547） |
| 流 A · 桶 6（偏移 216 / GBuffer 456） | 85（#350） | 0（#511） | 1,462（#549） |
| 流 A · 桶 7（偏移 228 / GBuffer 468） | 3,066（#352） | 3（#513） | 1,305（#551） |
| **流 A 小计** | **11,802** | **47** | **11,827** |
| 流 B · 槽 0（偏移 80） | 11,211（#361） | —（走 516/518 独立裁剪） | 10,433（#522） |
| 流 B · 槽 1（偏移 92） | 0（#363） | — | 0（#524） |
| **主视图总计** | **23,013** | **47（占第一段 0.2%）** | **22,260** |

> 仔细观察「流 A · 桶 2」：1,286（第一段）+ 6（补绘）= **1,292**（GBuffer 事件 #539 的实测值一字不差！），直接印证了 Two-Phase 补绘结果被精确合并进随后的 GBuffer 最终可见列表；而部分桶在 GBuffer 阶段按着色器/材质进一步拆分为多个 PSO 子桶（偏移 408–468）。

<span id="hzb-replay"></span>

## 3. HZB 构建与两级 Compute 间接参数回放验证【回放实证】

在 PIX 中逐一截取屏障与关键 Compute Dispatch 前后的实际缓冲/纹理内容，确认了完整的数据驱动链：

1. **单 Pass 构建 12 级深度金字塔（Global ID 367–369）**
   - 事件 367 执行资源屏障，将主深度 #86 从 DEPTH_WRITE 转为 Compute 着色器可读。
   - 事件 369 仅以一次 **64 × 64 × 1** 的 Compute Dispatch 就更新了 #13360（**2048×2048、R16_FLOAT、共 12 级 Mip**）的前 11 级 Mip——属于典型的 **Single-Pass Downsampler（SPD）** 架构，一次 Dispatch 跨多级 Mip 写完，省去逐 Mip 屏障开销（与 DOOM 的 10 次独立 Dispatch 形成鲜明对比）。
   - 回放逐像素校验确认：从 mip 1 到 mip 11，每个像素严格等于上一级对应 2×2 区域的**最大值**。
2. **第一级 HZB 粗筛与二级间接 Compute 调度（Global ID 429–479）**
   - 事件 429 绑定深度金字塔 #13360，输出中间候选列表 #2179、#2185 等 UAV。
   - 事件 469 读取上述两份 UAV，实测将 #2186 起始位置（偏移 0）的参数从 (985, 1, 1) 改写为 **(986, 1, 1)**。
   - 事件 475 将 #2186 状态转换为 INDIRECT_ARGUMENT，随后 478 间接拉起 479（986 个 Compute 工作组）；紧跟其后的 480–487 还执行了 4 次轻量间接计算（分别为 2、1、3、20 组）。
3. **二级细筛同步产出“深度补绘”与“GBuffer”参数（Global ID 479–491）**
   - 事件 479 再次读取 #13360，绑定 #2175、#2184、#13406、#13413 为 UAV 执行细粒度 Meshlet 剔除。
   - 事件 491 汇总参数前后，实测观察到两处关键改写：
     - obj#2187 偏移 192 字节从 (16, 1, 1) 变为 **(30, 1, 1)** → 直接被 507/508 用于主视图深度补绘；
     - obj#2176 偏移 432 字节从 (4138, 1, 1) 变为 **(4151, 1, 1)** → 直接被 545/546 用于五 MRT GBuffer 绘制。
4. **独立 HZB 分支（Global ID 516–523）**
   - 事件 516 独立读取 #13360，绑定 #12121 和 #2906 为 UAV；
   - 事件 518 将 obj#12121 偏移 80 字节从 (10455, 1, 1) 裁剪为 **(10433, 1, 1)**，随即由 522/523 率先写入五 MRT GBuffer。

<span id="gbuffer-channels"></span>

## 4. 五 MRT GBuffer 通道实拍与语义拆解（事件 552）

事件 552 结束时绑定 5 个 8 位 RGBA UNORM（或对应 typeless）颜色附件与主深度 #86。下表结合 RGB 通道实拍特征，逐槽定位每个附件的视觉内容与材质职责：

<div class="rendering-figures">
  <figure>
    <a href="/images/rendering-analysis/alan-wake-2/gbuffer-rtv0.jpg" target="_blank" rel="noreferrer">
      <img src="/images/rendering-analysis/alan-wake-2/gbuffer-rtv0.jpg" alt="Global ID 552 的 RTV 0" loading="lazy" />
    </a>
    <figcaption>RTV 0 · obj#60（表面法线 / 编码方向与粗糙度）</figcaption>
  </figure>
  <figure>
    <a href="/images/rendering-analysis/alan-wake-2/gbuffer-rtv1.jpg" target="_blank" rel="noreferrer">
      <img src="/images/rendering-analysis/alan-wake-2/gbuffer-rtv1.jpg" alt="Global ID 552 的 RTV 1" loading="lazy" />
    </a>
    <figcaption>RTV 1 · obj#43（角色 SSS 分区与远山植被透射通道）</figcaption>
  </figure>
  <figure>
    <a href="/images/rendering-analysis/alan-wake-2/gbuffer-rtv2.jpg" target="_blank" rel="noreferrer">
      <img src="/images/rendering-analysis/alan-wake-2/gbuffer-rtv2.jpg" alt="Global ID 552 的 RTV 2" loading="lazy" />
    </a>
    <figcaption>RTV 2 · obj#44（无光照基础反照率 BaseColor）</figcaption>
  </figure>
  <figure>
    <a href="/images/rendering-analysis/alan-wake-2/gbuffer-rtv3.jpg" target="_blank" rel="noreferrer">
      <img src="/images/rendering-analysis/alan-wake-2/gbuffer-rtv3.jpg" alt="Global ID 552 的 RTV 3" loading="lazy" />
    </a>
    <figcaption>RTV 3 · obj#136（前景角色与场景分层 ID 灰度图）</figcaption>
  </figure>
  <figure>
    <a href="/images/rendering-analysis/alan-wake-2/gbuffer-rtv4.jpg" target="_blank" rel="noreferrer">
      <img src="/images/rendering-analysis/alan-wake-2/gbuffer-rtv4.jpg" alt="Global ID 552 的 RTV 4" loading="lazy" />
    </a>
    <figcaption>RTV 4 · obj#45（仅角色发丝与体毛区域有值）</figcaption>
  </figure>
</div>

| 槽位 | 资源 ID | 截帧直接可见特征【实证】 | 通道职责【视觉/管线推断】 |
|---|---|---|---|
| **RTV 0** | obj#60 | 角色背部与右侧湿润岩岸呈现连续等高线状高频彩色量化条纹，山体与树冠大面积呈黄绿基底，天空为纯黑 | 高精度压缩编码的世界/视图空间法线（如多字节量化或 Octahedral 编码，辅以表面微结构/粗糙度参数） |
| **RTV 1** | obj#43 | 仅**角色皮肤**与**远景针叶林**非零：角色清晰分为头颈（红）、上背（棕）、下肢（橄榄黄）与手掌（绿）多个色块；远山植被大面积纯白/亮绿；岩石、倒木与湖底全黑 | 特殊光照响应通道——同时承载角色次表面散射（SSS Profile / 散射权重）与植被双面透射（Foliage Subsurface）参数 |
| **RTV 2** | obj#44 | 完整无光照漫反射颜色：清晰可见角色皮肤污迹、倒木木纹、冷杉叶色、远峰积雪与裸露的暗灰湖底泥沙 | 基础反照率（BaseColor / Albedo），印证湖面与厚重体积雾均在 GBuffer 之后合成 |
| **RTV 3** | obj#136 | 无任何高频纹理，全图仅呈现干净的阶梯状纯灰块：前景角色为较深灰，中远景山体/地形统一为浅灰，天空纯黑 | 材质/物体分组标识或光照通道掩码（区分动态角色与静态场景的着色/降噪策略） |
| **RTV 4** | obj#45 | 除角色**头顶短发与肩背体毛边缘**有高饱和品红/青绿编码外，画面其余 95% 以上区域严格为 0 | 角色毛发/各向异性着色专用扩展通道（如 Hair Tangent / Marschner 散射参数），非毛发像素不写入 |

<span id="post-gbuffer"></span>

## 5. GBuffer 之后的 32 次间接 Mesh 绘制拆解（Global ID 556–1310）

五 MRT GBuffer 结束后，帧内还有 32 条间接 `DispatchMesh`（15 条有效，共 3,086 个工作组）。按绑定的 RTV / DSV 目标与参数缓冲复用关系，可以清晰归类为 **7 个功能子阶段**：

| 子阶段（Global ID） | 有效 / 总命令 | Mesh 工作组 | 绑定 RTV / DSV | 参数缓冲与结构特征 |
|---|---:|---:|---|---|
| ① 辅助写入（556–559） | 1 / 2 | 3 | #137 + 主深度 #86 | obj#2191 偏移 0/12，紧接 GBuffer 之后基于主深度补充写入单目标辅助信息 |
| ② 无深度离屏几何（619–632） | 2 / 2（+1 间接计算） | 169 | #65（无 DSV） | 间接计算 21 组后驱动 obj#13015 偏移 0/12（111 + 58 组），脱离主深度独立绘制 |
| ③ 多槽位动态裁剪视图（674–856） | 1 / 4（+5 间接计算） | 204 | #13365 + 独立深度 #96 / #86 | 5 组「间接计算 → 间接 Mesh」成对模式，仅 obj#4890（偏移 72）命中 **204 组**，其余 4 组（#4925/#8431/#5267/#13152）本帧全部被 GPU 裁零 |
| ④ 双目标离屏视图（913–925） | 2 / 5 | 206 | #13361, #13383 + 独立深度 #12127 | 复用 obj#2182（2 组）+ obj#4890（偏移 48，204 组），其余 3 个共享缓冲槽仍为 0 |
| ⑤ **主深度重头覆盖层（1076–1095）** | **5 / 8** | **2,092** | **#77, #79 + 主深度 #86** | **占后续几何 68%**：obj#2118（3 + 8 组）+ obj#2160（7 + 1,292 + 782 组），复用主深度 #86 写双目标，高度对应主视图湖面/透明前向几何层 |
| ⑥ 三目标独立视图（1136–1161） | 2 / 5 | 206 | #13399, #13397, #13657 + 独立深度 #12122 | 再次复用同一套 obj#2182（2 组）+ obj#4890（偏移 24，204 组） |
| ⑦ 主深度双目标复绘（1220–1246）及尾段（1309–1310） | 2 / 6 | 206 | #13368, #13372 + 主深度 #86 | 第 4 次复用 obj#2182（2 组）+ obj#4890（偏移 0，204 组）；1309 槽位本帧裁零 |

这里暴露出两个极具代表性的工业设计细节：
- **零开销空桶占位**：在阶段 ③④⑥⑦ 中，obj#5267、obj#8431、obj#4925、obj#4890 四个缓冲槽按固定序列反复出现，但本帧前三个槽位全部为   × 0 × 0，说明命令录制是**固定拓扑模板**，由 GPU 剔除动态决定哪些对象类或视锥分区真正激活。
- **206 组特定几何跨 4 个不同渲染目标复用**：obj#4890（偏移 72 → 48 → 24 → 0 倒序读取，每次均为 204 组）与 obj#2182（偏移 96 → 72 → 0，每次 2 组）在同一帧内连续服务于 4 组不同的 RTV/DSV 目标，体现出引擎在一次剔除后为多阶段（如前向反射/阴影/重投影或角色多 Pass 特效）复用同一套 Meshlet 可见结果的能力。

## 6. 与《DOOM: The Dark Ages》GPU-Driven 路线横向对比

结合同期的 [DOOM: The Dark Ages 截帧分析](/2026/11/19/doom-tda-rendering-analysis/)，两款 3A 引擎在 GPU-Driven 几何前端上走了两条截然不同、但各自高度自洽的技术路线：

| 对比维度 | Alan Wake 2（Northlight / DX12） | DOOM: The Dark Ages（idTech / Vulkan） |
|---|---|---|
| 几何前端 | **Mesh Shader**（ExecuteIndirect + DispatchMesh） | **纯 Vertex Shader**（kCmdDrawIndexedIndirectCount + Index Compaction） |
| 遮挡与补绘策略 | **Two-Phase + 补绘**：第一段深度（23,013 组）→ 建 HZB → 仅 47 组（0.2%）深度补绘 → GBuffer | **两轮无回补**：CPU 预筛静态一轮全绘 → 建 HZB → 二轮全槽位遮挡剔除，无 Post Pass |
| HZB 构建方式 | **单次 Compute Dispatch**（64×64×1）生成 2048² 12 级 R16_FLOAT 金字塔 | **10 次独立 Dispatch** 生成 2560×1440 10 级 R32_SFLOAT 金字塔（含 NPOT 奇偶边保守补采） |
| 间接命令跳过方式 | MaxCommandCount = 1、pCountBuffer = nullptr（空桶以  ×0×0 占位） | DrawIndexedIndirectCount（由 GPU Count Buffer 精确控制绘制条数） |
| 表面着色架构 | **五 MRT GBuffer**（含独立 SSS/植被槽与角色毛发槽） | **Visibility Buffer**（R32G32_SFLOAT）+ Compute 着色，仅保留少量 7 MRT GBuffer 混合 |

## 7. 全部 78 条 ExecuteIndirect 间接命令明细

若需按参数缓冲与字节偏移在 PIX 中逐条核对，可展开下方完整事件索引（按 Global ID 顺序排列）：

<details class="capture-details">
<summary>展开完整 78 条 ExecuteIndirect 明细表（Global ID 234–1310）</summary>

<table><thead><tr><th>父事件</th><th>展开事件</th><th>命令</th><th>绘制范围</th><th>参数缓冲</th><th>偏移 B</th><th>X × Y × Z</th><th>组数</th><th>RTV 资源</th><th>DSV 资源</th></tr></thead><tbody><tr><td>234</td><td>235</td><td>Dispatch</td><td>计算</td><td>obj#46</td><td>0</td><td>8 × 4 × 1</td><td>32</td><td>—</td><td>—</td></tr><tr><td>236</td><td>237</td><td>Dispatch</td><td>计算</td><td>obj#49</td><td>0</td><td>8 × 6 × 1</td><td>48</td><td>—</td><td>—</td></tr><tr><td>238</td><td>239</td><td>Dispatch</td><td>计算</td><td>obj#37</td><td>0</td><td>4 × 1 × 1</td><td>4</td><td>—</td><td>—</td></tr><tr><td>240</td><td>241</td><td>Dispatch</td><td>计算</td><td>obj#42</td><td>0</td><td>16 × 14 × 1</td><td>224</td><td>—</td><td>—</td></tr><tr><td>242</td><td>243</td><td>Dispatch</td><td>计算</td><td>obj#38</td><td>0</td><td>8 × 6 × 1</td><td>48</td><td>—</td><td>—</td></tr><tr><td>244</td><td>245</td><td>Dispatch</td><td>计算</td><td>obj#54</td><td>0</td><td>8 × 2 × 1</td><td>16</td><td>—</td><td>—</td></tr><tr><td>246</td><td>247</td><td>Dispatch</td><td>计算</td><td>obj#47</td><td>0</td><td>8 × 5 × 1</td><td>40</td><td>—</td><td>—</td></tr><tr><td>248</td><td>249</td><td>Dispatch</td><td>计算</td><td>obj#48</td><td>0</td><td>16 × 10 × 1</td><td>160</td><td>—</td><td>—</td></tr><tr><td>340</td><td>341</td><td>DispatchMesh</td><td>主视图深度 · 第一段</td><td>obj#2176</td><td>48</td><td>3 × 1 × 1</td><td>3</td><td>—</td><td>#86</td></tr><tr><td>342</td><td>343</td><td>DispatchMesh</td><td>主视图深度 · 第一段</td><td>obj#2176</td><td>132</td><td>1286 × 1 × 1</td><td>1286</td><td>—</td><td>#86</td></tr><tr><td>344</td><td>345</td><td>DispatchMesh</td><td>主视图深度 · 第一段</td><td>obj#2176</td><td>144</td><td>1800 × 1 × 1</td><td>1800</td><td>—</td><td>#86</td></tr><tr><td>346</td><td>347</td><td>DispatchMesh</td><td>主视图深度 · 第一段</td><td>obj#2176</td><td>192</td><td>5513 × 1 × 1</td><td>5513</td><td>—</td><td>#86</td></tr><tr><td>348</td><td>349</td><td>DispatchMesh</td><td>主视图深度 · 第一段</td><td>obj#2176</td><td>204</td><td>49 × 1 × 1</td><td>49</td><td>—</td><td>#86</td></tr><tr><td>350</td><td>351</td><td>DispatchMesh</td><td>主视图深度 · 第一段</td><td>obj#2176</td><td>216</td><td>85 × 1 × 1</td><td>85</td><td>—</td><td>#86</td></tr><tr><td>352</td><td>353</td><td>DispatchMesh</td><td>主视图深度 · 第一段</td><td>obj#2176</td><td>228</td><td>3066 × 1 × 1</td><td>3066</td><td>—</td><td>#86</td></tr><tr><td>361</td><td>362</td><td>DispatchMesh</td><td>主视图深度 · 第一段</td><td>obj#13337</td><td>80</td><td>11211 × 1 × 1</td><td>11211</td><td>—</td><td>#86</td></tr><tr><td>363</td><td>364</td><td>DispatchMesh</td><td>主视图深度 · 第一段</td><td>obj#13337</td><td>92</td><td>0 × 0 × 0</td><td>0</td><td>—</td><td>#86</td></tr><tr><td>478</td><td>479</td><td>Dispatch</td><td>计算</td><td>obj#2186</td><td>0</td><td>986 × 1 × 1</td><td>986</td><td>—</td><td>—</td></tr><tr><td>480</td><td>481</td><td>Dispatch</td><td>计算</td><td>obj#2194</td><td>0</td><td>2 × 1 × 1</td><td>2</td><td>—</td><td>—</td></tr><tr><td>482</td><td>483</td><td>Dispatch</td><td>计算</td><td>obj#2168</td><td>0</td><td>1 × 1 × 1</td><td>1</td><td>—</td><td>—</td></tr><tr><td>484</td><td>485</td><td>Dispatch</td><td>计算</td><td>obj#2111</td><td>0</td><td>3 × 1 × 1</td><td>3</td><td>—</td><td>—</td></tr><tr><td>486</td><td>487</td><td>Dispatch</td><td>计算</td><td>obj#2165</td><td>0</td><td>20 × 1 × 1</td><td>20</td><td>—</td><td>—</td></tr><tr><td>501</td><td>502</td><td>DispatchMesh</td><td>主视图深度 · 补绘</td><td>obj#2187</td><td>48</td><td>4 × 1 × 1</td><td>4</td><td>—</td><td>#86</td></tr><tr><td>503</td><td>504</td><td>DispatchMesh</td><td>主视图深度 · 补绘</td><td>obj#2187</td><td>132</td><td>6 × 1 × 1</td><td>6</td><td>—</td><td>#86</td></tr><tr><td>505</td><td>506</td><td>DispatchMesh</td><td>主视图深度 · 补绘</td><td>obj#2187</td><td>144</td><td>4 × 1 × 1</td><td>4</td><td>—</td><td>#86</td></tr><tr><td>507</td><td>508</td><td>DispatchMesh</td><td>主视图深度 · 补绘</td><td>obj#2187</td><td>192</td><td>30 × 1 × 1</td><td>30</td><td>—</td><td>#86</td></tr><tr><td>509</td><td>510</td><td>DispatchMesh</td><td>主视图深度 · 补绘</td><td>obj#2187</td><td>204</td><td>0 × 0 × 0</td><td>0</td><td>—</td><td>#86</td></tr><tr><td>511</td><td>512</td><td>DispatchMesh</td><td>主视图深度 · 补绘</td><td>obj#2187</td><td>216</td><td>0 × 0 × 0</td><td>0</td><td>—</td><td>#86</td></tr><tr><td>513</td><td>514</td><td>DispatchMesh</td><td>主视图深度 · 补绘</td><td>obj#2187</td><td>228</td><td>3 × 1 × 1</td><td>3</td><td>—</td><td>#86</td></tr><tr><td>522</td><td>523</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#12121</td><td>80</td><td>10433 × 1 × 1</td><td>10433</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>524</td><td>525</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#12121</td><td>92</td><td>0 × 0 × 0</td><td>0</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>535</td><td>536</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#2176</td><td>288</td><td>0 × 0 × 0</td><td>0</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>537</td><td>538</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#2176</td><td>312</td><td>7 × 1 × 1</td><td>7</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>539</td><td>540</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#2176</td><td>372</td><td>1292 × 1 × 1</td><td>1292</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>541</td><td>542</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#2176</td><td>384</td><td>1788 × 1 × 1</td><td>1788</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>543</td><td>544</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#2176</td><td>408</td><td>15 × 1 × 1</td><td>15</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>545</td><td>546</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#2176</td><td>432</td><td>4151 × 1 × 1</td><td>4151</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>547</td><td>548</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#2176</td><td>444</td><td>1807 × 1 × 1</td><td>1807</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>549</td><td>550</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#2176</td><td>456</td><td>1462 × 1 × 1</td><td>1462</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>551</td><td>552</td><td>DispatchMesh</td><td>五 MRT GBuffer</td><td>obj#2176</td><td>468</td><td>1305 × 1 × 1</td><td>1305</td><td>#60, #43, #44, #136, #45</td><td>#86</td></tr><tr><td>556</td><td>557</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2191</td><td>0</td><td>3 × 1 × 1</td><td>3</td><td>#137</td><td>#86</td></tr><tr><td>558</td><td>559</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2191</td><td>12</td><td>0 × 0 × 0</td><td>0</td><td>#137</td><td>#86</td></tr><tr><td>619</td><td>620</td><td>Dispatch</td><td>计算</td><td>obj#13013</td><td>0</td><td>21 × 1 × 1</td><td>21</td><td>—</td><td>—</td></tr><tr><td>629</td><td>630</td><td>DispatchMesh</td><td>其他几何</td><td>obj#13015</td><td>0</td><td>111 × 1 × 1</td><td>111</td><td>#65</td><td>—</td></tr><tr><td>631</td><td>632</td><td>DispatchMesh</td><td>其他几何</td><td>obj#13015</td><td>12</td><td>58 × 1 × 1</td><td>58</td><td>#65</td><td>—</td></tr><tr><td>674</td><td>675</td><td>Dispatch</td><td>计算</td><td>obj#4884</td><td>0</td><td>2 × 1 × 1</td><td>2</td><td>—</td><td>—</td></tr><tr><td>688</td><td>689</td><td>DispatchMesh</td><td>其他几何</td><td>obj#4890</td><td>72</td><td>204 × 1 × 1</td><td>204</td><td>#13365</td><td>#96</td></tr><tr><td>722</td><td>723</td><td>Dispatch</td><td>计算</td><td>obj#4893</td><td>0</td><td>0 × 0 × 1</td><td>0</td><td>—</td><td>—</td></tr><tr><td>733</td><td>734</td><td>DispatchMesh</td><td>其他几何</td><td>obj#4925</td><td>72</td><td>0 × 0 × 0</td><td>0</td><td>#13365</td><td>#86</td></tr><tr><td>767</td><td>768</td><td>Dispatch</td><td>计算</td><td>obj#8422</td><td>0</td><td>0 × 0 × 1</td><td>0</td><td>—</td><td>—</td></tr><tr><td>777</td><td>778</td><td>DispatchMesh</td><td>其他几何</td><td>obj#8431</td><td>72</td><td>0 × 0 × 0</td><td>0</td><td>#13365</td><td>#86</td></tr><tr><td>811</td><td>812</td><td>Dispatch</td><td>计算</td><td>obj#5260</td><td>0</td><td>0 × 0 × 1</td><td>0</td><td>—</td><td>—</td></tr><tr><td>821</td><td>822</td><td>DispatchMesh</td><td>其他几何</td><td>obj#5267</td><td>0</td><td>0 × 0 × 0</td><td>0</td><td>#13365</td><td>#86</td></tr><tr><td>855</td><td>856</td><td>Dispatch</td><td>计算</td><td>obj#13152</td><td>0</td><td>0 × 0 × 1</td><td>0</td><td>—</td><td>—</td></tr><tr><td>913</td><td>914</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2182</td><td>96</td><td>2 × 1 × 1</td><td>2</td><td>#13361, #13383</td><td>#12127</td></tr><tr><td>916</td><td>917</td><td>DispatchMesh</td><td>其他几何</td><td>obj#5267</td><td>24</td><td>0 × 0 × 0</td><td>0</td><td>#13361, #13383</td><td>#12127</td></tr><tr><td>918</td><td>919</td><td>DispatchMesh</td><td>其他几何</td><td>obj#8431</td><td>48</td><td>0 × 0 × 0</td><td>0</td><td>#13361, #13383</td><td>#12127</td></tr><tr><td>921</td><td>922</td><td>DispatchMesh</td><td>其他几何</td><td>obj#4925</td><td>48</td><td>0 × 0 × 0</td><td>0</td><td>#13361, #13383</td><td>#12127</td></tr><tr><td>924</td><td>925</td><td>DispatchMesh</td><td>其他几何</td><td>obj#4890</td><td>48</td><td>204 × 1 × 1</td><td>204</td><td>#13361, #13383</td><td>#12127</td></tr><tr><td>1076</td><td>1077</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2118</td><td>0</td><td>3 × 1 × 1</td><td>3</td><td>#77, #79</td><td>#86</td></tr><tr><td>1078</td><td>1079</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2118</td><td>12</td><td>0 × 0 × 0</td><td>0</td><td>#77, #79</td><td>#86</td></tr><tr><td>1080</td><td>1081</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2118</td><td>120</td><td>8 × 1 × 1</td><td>8</td><td>#77, #79</td><td>#86</td></tr><tr><td>1082</td><td>1083</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2118</td><td>132</td><td>0 × 0 × 0</td><td>0</td><td>#77, #79</td><td>#86</td></tr><tr><td>1084</td><td>1085</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2118</td><td>156</td><td>0 × 0 × 0</td><td>0</td><td>#77, #79</td><td>#86</td></tr><tr><td>1088</td><td>1089</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2160</td><td>24</td><td>7 × 1 × 1</td><td>7</td><td>#77, #79</td><td>#86</td></tr><tr><td>1091</td><td>1092</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2160</td><td>60</td><td>1292 × 1 × 1</td><td>1292</td><td>#77, #79</td><td>#86</td></tr><tr><td>1094</td><td>1095</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2160</td><td>96</td><td>782 × 1 × 1</td><td>782</td><td>#77, #79</td><td>#86</td></tr><tr><td>1136</td><td>1137</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2182</td><td>72</td><td>2 × 1 × 1</td><td>2</td><td>#13399, #13397, #13657</td><td>#12122</td></tr><tr><td>1154</td><td>1155</td><td>DispatchMesh</td><td>其他几何</td><td>obj#5267</td><td>48</td><td>0 × 0 × 0</td><td>0</td><td>#13399, #13397, #13657</td><td>#12122</td></tr><tr><td>1156</td><td>1157</td><td>DispatchMesh</td><td>其他几何</td><td>obj#8431</td><td>24</td><td>0 × 0 × 0</td><td>0</td><td>#13399, #13397, #13657</td><td>#12122</td></tr><tr><td>1158</td><td>1159</td><td>DispatchMesh</td><td>其他几何</td><td>obj#4925</td><td>24</td><td>0 × 0 × 0</td><td>0</td><td>#13399, #13397, #13657</td><td>#12122</td></tr><tr><td>1160</td><td>1161</td><td>DispatchMesh</td><td>其他几何</td><td>obj#4890</td><td>24</td><td>204 × 1 × 1</td><td>204</td><td>#13399, #13397, #13657</td><td>#12122</td></tr><tr><td>1220</td><td>1221</td><td>DispatchMesh</td><td>其他几何</td><td>obj#2182</td><td>0</td><td>2 × 1 × 1</td><td>2</td><td>#13368, #13372</td><td>#86</td></tr><tr><td>1239</td><td>1240</td><td>DispatchMesh</td><td>其他几何</td><td>obj#5267</td><td>72</td><td>0 × 0 × 0</td><td>0</td><td>#13368, #13372</td><td>#86</td></tr><tr><td>1241</td><td>1242</td><td>DispatchMesh</td><td>其他几何</td><td>obj#8431</td><td>0</td><td>0 × 0 × 0</td><td>0</td><td>#13368, #13372</td><td>#86</td></tr><tr><td>1243</td><td>1244</td><td>DispatchMesh</td><td>其他几何</td><td>obj#4925</td><td>0</td><td>0 × 0 × 0</td><td>0</td><td>#13368, #13372</td><td>#86</td></tr><tr><td>1245</td><td>1246</td><td>DispatchMesh</td><td>其他几何</td><td>obj#4890</td><td>0</td><td>204 × 1 × 1</td><td>204</td><td>#13368, #13372</td><td>#86</td></tr><tr><td>1309</td><td>1310</td><td>DispatchMesh</td><td>其他几何</td><td>obj#13149</td><td>0</td><td>0 × 0 × 0</td><td>0</td><td>#12932</td><td>#86</td></tr></tbody></table>

</details>

---

**参考资料**：Northlight 引擎的 Mesh Shader GPU-Driven 架构背景可对照 Erik Jansson 讲稿 [GPU-Driven Rendering with Mesh Shaders in Alan Wake 2 (Digital Dragons 2024)](https://presentations.remedy.fi/gpu-driven-rendering-with-mesh-shaders-in-alan-wake-2-dd2024.ppsx)（第 15–16、28、36–38、43–46 页）。

</div>