---
title: "DOOM: The Dark Ages 渲染实现分析：两轮 GPU-Driven 剔除、HZB 奇偶保守构建与 Index Compaction"
date: "2026-11-19T18:44:45+08:00"
permalink: 2026/11/19/doom-tda-rendering-analysis/
categories:
  - 图形学
tags:
  - 渲染分析
  - GPU-Driven
  - DOOM
  - Vulkan
mathjax: true
---

以第 3116 帧（2560×1440，Vulkan 1.3，idTech）截帧、7 个关键 Compute Shader 的 SPIR-V 反编译源码以及两次离线回放的缓冲同步回读数据为基础，系统拆解《DOOM: The Dark Ages》的整帧负载结构、两轮无上一帧依赖的 GPU-Driven 剔除架构、NPOT 分辨率保守 HZB 构建、多格式顶点解包与 Subgroup 级 Index Buffer Compaction 实现。

<!-- more -->

<div class="rendering-article">

![DOOM: The Dark Ages 第 3116 帧截帧画面](/images/rendering-analysis/doom-tda/frame3116-final.webp)

> **证据与方法说明**：截帧来源 `DOOM-Vulkan_trim_trigger.gfxr`（第 3116 帧，2560×1440，Vulkan 1.3，回放 GPU NVIDIA GeForce RTX 5070）。导出全部 1,101 个 SPIR-V 并反编译主视图 7 个核心 Compute Shader（`CS-119455`、`CS-120347`、`CS-120349`、`CS-120209`、`CS-120354`、`CS-120748`、`CS-120455`），按 `vkQueueSubmit` 重建 Command Buffer 顺序与描述符绑定，并在 Command Buffer 412 的 6 次关键剔除 Dispatch 前后完成两次一致性验证的同步回读（44 / 50 份缓冲快照，共享计数完全一致）。下文 **【证据】** 为截帧、反编译或回读直接可见，**【推断】** 为基于证据的推理。

## 1. 全帧负载与混合管线全景

整帧共录制 **75 个 Command Buffer**、通过 **18 次 `vkQueueSubmit`** 提交，包含 **66 个动态渲染区段（`vkCmdBeginRendering`）**，GPU 输入装配阶段累计处理 **7,875,201 个三角形**。从 API 分布可以一眼看出 idTech 的混合设计取向——**零 Mesh Shader、重度 Indirect Compute + Index Compaction、混合硬件光追与 VRS**：

| API 类别 | 代表调用 | 全帧次数 | 说明 |
|---|---|---:|---|
| 间接计数绘制 | `vkCmdDrawIndexedIndirectCount` | 173 | 承载全帧约 **6.13M / 7.88M** 输入三角形，为核心 GPU-Driven 提交方式 |
| 间接绘制 | `vkCmdDrawIndexedIndirect` | 1,175 | 固定条数间接提交 |
| 直接索引绘制 | `vkCmdDrawIndexed` | 2,400 | 主要集中在 4096² 缓存静态阴影等路径 |
| Mesh Shader | `vkCmdDrawMeshTasks*` | **0** | 整帧几何前端 100% 走传统 Vertex Shader |
| 计算分派 | `vkCmdDispatchIndirect` / `vkCmdDispatch` | 719 / 344 | GPU 剔除、HZB、材质着色、后处理等共 1,063 次计算分派 |
| 硬件光追 | `vkCmdBuildAccelerationStructuresKHR` / `vkCmdTraceRaysKHR` | 3 / 2 | CB 228 批量更新 12 个加速结构（CB 236 / 169 各 1 个）；光追分派分别为 `256×1×1`（CB 375）与 **`853×480×1`**（CB 1014，恰好为 2560×1440 的 $1/3 \times 1/3$ 分辨率） |
| 可变速率着色 | `vkCmdSetFragmentShadingRateKHR` | 41 | 多个渲染区段启用 VRS 控制片元着色密度 |

### 全帧主要渲染区段按三角形规模拆解

按 `vkCmdBeginRendering` 的原始调用编号（Scope ID）聚合全帧输入三角形分布，阴影深度与主视图 Visibility 占据了绝大部分几何负载：

| 代表 Scope ID | 分辨率 | 颜色附件 + 深度 | 输入三角形 | 角色定位 |
|---|---|---|---|---|
| `#360744` / `#361857` / `#357984` / `#358734` / `#357763` / `#358146` | 1024×1024 | 0 色 + Depth | 3,136,197 + 1,008,073 + 239,976 + 137,527 + 110,811 + 66,622（合计 **4.70M**） | 动态阴影图 / 局部光源阴影深度（含 52 次 `DrawIndexedIndirectCount` 等） |
| `#344897` / `#344517` | 4096×4096 | 0 色 + Depth | 919,113 + 646,144（合计 **1.57M**） | 4096² D16 大尺寸阴影图（共 2,090 次直接 `DrawIndexed`，【推断】缓存静态阴影） |
| `#350878` / `#343606` / `#344281` | 2560×1440 | 4 色 + Depth | 1,219,528 + 191,037 + 15,813（合计 **1.43M**） | 主视图核心 Visibility Buffer 几何写入 |
| `#348614` | 1280×1440 | 3 色 + Depth | 130,050 | 半宽分辨率几何/辅助视图 |
| `#357938` | 2560×1440 | **7 色** + Depth | 6,825 | 7 MRT 混合 GBuffer 路径（CB 882） |
| `#360535` / `#361568` / `#346352` 等其余区段 | 2560×1440 等 | 1–4 色 + Depth | 约 4.5 万 | 透明、特效与辅助渲染 |

## 2. 主视图单帧执行流程（Command Buffer 412 及后续 CB）

<ol class="rendering-frame-flow" aria-label="DOOM: The Dark Ages 主视图 GPU-Driven 执行流程">
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">第一轮剔除</span><a href="#two-round-culling">静态世界几何无遮挡粗筛与 GTC</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>依次运行 Model 剔除（<code>CS-120347</code>，#344294）、Surface 剔除与离散 LOD 选择（<code>CS-120349</code>，#344447）、分组准备（<code>CS-120748</code>）和三角形级裁剪（<code>CS-120455</code>，#345794）。本轮不采样任何 HZB，仅依赖视锥、背面与亚像素裁剪。</dd>
<dt>输出</dt><dd>压缩后的 16-bit 索引缓冲、原始 <code>primitiveID</code> 映射表与各 PSO Bucket 的 <code>VkDrawIndexedIndirectCommand</code>。</dd>
</dl>
<p class="rendering-flow-note"><strong>输入来源</strong><code>buf58073</code>（3,493 个 Model），usage 仅 <code>STORAGE_BUFFER</code> 且本帧无 GPU 写入，推断为 CPU 经 Area/Portal 预筛后直接写入映射内存的静态世界列表。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">主视图一轮</span><a href="#two-round-culling">Visibility Pass A &amp; B（构建本帧遮挡体）</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>Pass A 清除并写入 Visibility Buffer（<code>R32G32_SFLOAT</code>）与 <code>D32S8</code> 主深度（15 次 <code>DrawIndexedIndirectCount</code>），Pass B 追加 8 次同类绘制，均消费第一轮可见集。</dd>
<dt>输出</dt><dd>第一轮完整主深度 <code>img35354</code> 与静态几何 Visibility Buffer → 作为本帧 HZB 的精确 Occluder。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">深度金字塔</span><a href="#hzb-build">基于本帧深度构建 10 级 HZB</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd><code>CS-119455</code> 连续执行 10 次 Compute Dispatch（8×8 Workgroup），将 2560×1440 的 <code>img35354</code> 翻转深度后逐级保守降采样，生成 <code>R32_SFLOAT</code> 10 级 Mip 金字塔 <code>img34313</code>。</dd>
<dt>输出</dt><dd>本帧实时 HZB <code>img34313</code> → 供第二轮 Model / Surface / Triangle 三级遮挡剔除共同采样。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">第二轮剔除</span><a href="#two-round-culling">全槽位扫描 + 三级本帧 HZB 遮挡剔除（无回补）</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>GPU 扫描 65,536 个 Model 槽位（按 Mask <code>71</code> 与 View <code>43</code> 过滤出 19,608 个候选），依次运行带 4 点 HZB 采样的 Model（<code>CS-120209</code>，#357850）、Surface（<code>CS-120354</code>，#357959）与 Triangle（<code>CS-120455</code>，#366093）。</dd>
<dt>输出</dt><dd>第二轮存活的 207,070 个 GTC 三角形与 950 个 Bypass Surface → 写入共享 Indirect Args Buffer <code>buf58531</code>。</dd>
</dl>
<p class="rendering-flow-note"><strong>无 Post Pass</strong>整帧不再复测被第二轮剔除的几何，彻底不依赖上一帧历史深度。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">主视图二轮</span><a href="#submission-and-shading">混合 Visibility Pass 与 7 MRT GBuffer Pass</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>CB 705 / 804 / 808 / 882 消费同一 Indirect Args Buffer <code>buf58531</code>：Visibility Pass 额外输出 <code>R16G16_SFLOAT</code>（<code>img35916</code>，推断为 Motion Vector），CB 882 保留 7 MRT GBuffer 路径处理特殊材质。</dd>
<dt>输出</dt><dd>完整主视图 Visibility Buffer、Motion Vector、主深度与混合 GBuffer。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">着色与光追</span><a href="#submission-and-shading">Compute 材质解包、1/3 分辨率硬件光追与合成</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>Compute 读取 Visibility Buffer（含压缩后 <code>primitiveID</code> 表）完成表面材质求值，并结合 CB 1014 的 <code>853×480×1</code> 硬件光追（<code>vkCmdTraceRaysKHR</code>）及阴影/后处理完成最终输出。</dd>
<dt>输出</dt><dd>最终显示画面（2560×1440）。</dd>
</dl>
</div>
</li>
</ol>

<span id="two-round-culling"></span>

## 3. 两轮 GPU-Driven 剔除与精确回读分析

### 3.1 回读统计全表

在 Command Buffer 412 的六次核心剔除 Dispatch 前后进行同步缓冲拷贝，得到完整漏斗数据：

| 阶段指标 | 第一轮（静态 / 无 HZB） | 第二轮（动态 / 本帧 HZB） | 工程含义 |
|---|---:|---:|---|
| Model 输入列表 / 扫描槽位 | 3,493 | 65,536（Mask 通过 19,609 / 候选 19,608） | 一轮 CPU 预筛直传；二轮 GPU 全槽位掩码扫描 |
| Model Gather 计数（`m0`） | 2,211 | 4,351 | 视锥/粗筛后留存的 Model |
| 产出 Surface 任务的 Model 数 | 2,132 | 4,309 | 跨两轮重合 Model ID 为 2,119 个 |
| Surface 候选 → 输出数 | 5,376 → 5,218 | 8,832 → 2,696 | 二轮 Surface 在 HZB 介入后被裁掉 **69.5%** |
| Surface 候选源三角形总数 | 3,162,483 | 7,145,583 | 二轮进入 Surface 级的原始体量超过一轮两倍 |
| Surface 输出源三角形总数 | 3,136,624 | 988,099 | 仅 Model + Surface 两级就在二轮压掉 **86.2%** 源三角形 |
| **Bypass（绕过 GTC）Surface / 三角形** | **976 / 5,448**（均 5.6 面） | **950 / 8,939**（均 9.4 面） | 极小面数 Surface 直接跳过 GTC，避免 Compute 调度开销 |
| 进入 GTC 的 Surface / Model 数 | 4,242 / 1,862 | 1,746 / 1,381 | 仅大面数 Surface 进入三角形裁剪 |
| GTC 派发 Workgroup 数（每组 256 面） | 14,791 | 4,753 | 与输入三角形数严格匹配（$14791 \times 256 \approx 3.78\text{M}$ 上界） |
| **GTC 输入 → 存活三角形** | **3,131,176 → 1,214,080** | **979,160 → 207,070** | 剔除 1,917,096 / 772,090 个三角形 |
| **GTC 阶段剔除率** | **61.2%**（无遮挡） | **78.9%**（含本帧 HZB） | 一轮纯靠背面+视锥+亚像素即可滤掉六成 |
| 双 Draw Slot Surface 数 / 重复面 | 1 / 0 | 3 / 215 | 少数 Surface 同时绑定两个 Draw 命令槽 |

### 3.2 四条核心行为实证

1. **第一轮彻底关闭 Occlusion Culling【证据】**：反编译统计确认，`CS-120347`（一轮 Model）与 `CS-120349`（一轮 Surface）均含 **0 次纹理采样、0 次 `log2`**；第一轮 `CS-120455`（Dispatch 345794）的 HZB 槽位（`set1 b1`）绑定的是 16×16 `R8G8B8A8` 占位图（`img1408`）。在阶段 ④ 构建 HZB 之前，CB 412 没有任何 Dispatch 绑定 `img34313`。
2. **第二轮三级全部执行本帧 HZB 遮挡，且不做 Post Pass 回补【证据】**：`CS-120209`（二轮 Model，4 次 `textureLod` + 1 次 `log2`）、`CS-120354`（二轮 Surface，4 次 `textureLod` + 1 次 `log2` + 40 次原子分发）与 `CS-120455`（二轮 Triangle）全部采样由本帧深度生成的 `img34313`。结合上表可见，第二轮 Surface 源三角形从 7.15M 骤降至 988K，进入 GTC 后进一步压至 207K——**二级叠加的总三角形留存率不足 3%**。
3. **小面数 Surface 自动绕过 GTC【证据】**：从 `surface_out_records` 的 `word5 bit9` 标志位及源三角形统计可见，两轮各有近千个 Surface 绕过 GTC，其平均面数仅 **5.6 面** 与 **9.4 面**（部分甚至为 0 索引的退化条目）。对不到十个三角形的 Surface 单独开一个 256-tri Workgroup 得不偿失，直接写入原始索引范围的间接绘制命令更高效。
4. **跨两轮重合与拆分规则**：两轮产出 Surface 任务的 Model 有 2,119 个重叠，但同时出现在两轮最终 Surface 输出中的仅 492 个，说明同一 Model 下的不同 Surface 可能依据材质/动态标记分流到不同轮次（例如需要写 Motion Vector 或特殊着色路径的部件落入第二轮）。

## 4. 二进制数据结构与 4 种顶点压缩解包【证据】

结合反编译源码与回读布局，可精确还原从 Model 表到 GTC Header 的四级间接寻址链：

1. **Surface 压缩标识 `word0`（32-bit）**：在 `CS-120349`、`CS-120354` 与 `CS-120748` 中统一按位解包：
   - `bit[0:16]`（`& 131071u`）：17-bit **Model ID**（寻址上限 131,072 个 Model）；
   - `bit[17:28]`（`>> 17u & 4095u`）：12-bit **Local Surface Index**（单 Model 最多 4,096 个 Surface）；
   - `bit[29:31]`（`>> 29u & 7u`）：3-bit **离散 LOD 级别**（最多 8 级，逐 Surface 切换，不存在 Cluster DAG）。
2. **Surface → Geometry → GTC Header 链**：通过 `modelWord64[43:62]` 得到 Surface 基址，加上 `localSurface` 索引到 76 字节 Surface 记录，取 `word[11 + lod]` 指向 80 字节 Geometry 记录（偏移 32 字节处为该 LOD 的源索引数）。标记 GTC（`word5 bit9 = 1`）的 Surface 会分配 88 字节的 GTC Header（`buf58634`），记录源三角形数、Model ID、压缩顶点偏移及最多 **2 个 Draw Command Slot**，每 256 个三角形映射到一个 Workgroup Header ID（`buf58638`）。
3. **`CS-120455` 内置 4 种顶点位置实时解包（不经固定管线 IA）**：Compute Shader 读取 16-bit 源索引后，按格式标志 `_342`、`_254` 与 `_715` 现场解码顶点坐标：

| 路径条件 | 存储布局 | 实时反量化公式（源自 `CS-120455` L404–487） |
|---|---|---|
| `_342 < 2` 且 `_254 == true` | `uint16 × 3`（每顶点占 2 个 `uint32`） | $\mathbf{p} = \text{u16\_xyz} \cdot s + \mathbf{b}$ |
| `_342 < 2` 且 `_254 == false` | `float32 × 3`（未压缩 12 字节） | $\mathbf{p} = \text{f32\_xyz} \cdot s + \mathbf{b}$ |
| `_342 > 1` 且 `_715 == 0` | **32-bit `11-11-10` 打包**（单 `uint32`） | $x = \frac{\text{bits}_{0..10}}{2047}s + b_x,\; y = \frac{\text{bits}_{11..21}}{2047}s + b_y,\; z = \frac{\text{bits}_{22..31}}{1023}s + b_z$ |
| `_342 > 1` 且 `_715 != 0` | **64-bit `21-21-22` 跨字位打包**（双 `uint32`） | 三分量按 $\frac{1}{2^{21}-1} \approx 4.76837\times 10^{-7}$ 精度跨两个 `uint32` 拼接还原 |

其中 `11-11-10` 与 `21-21-22` 路径均使用 `precise float` 修饰，确保 Compute 裁剪阶段还原出的顶点坐标与后续 Vertex Shader 严格位对齐，防止缝隙或闪烁。

<span id="hzb-build"></span>

## 5. HZB 奇偶保守构建拆解（`CS-119455`）【证据】

`CS-119455.glsl` 仅 161 行，结构非常干净，却包含两个工业级工程细节：

1. **Mip 0 深度翻转 + 2×2 批量写出**：
   - `local_size = (8, 8, 1)`。当参数 `_59._m1 == 0`（从主深度 `img35354` 生成 Mip 0）时，单线程通过 `textureGather(...).wzxy` 一次取出 2×2 四个深度值，直接执行 `1.0 - depth` 翻转，再以 4 次 `imageStore` 写入 `r32f` 输出图。
   - 原本 Vulkan Reverse-Z 下近平面为 1、远平面为 0；翻转为正序（近 0 远 1）后，后续全部 Mip 统一取 `max` 即可表示区域内**最远深度**。
2. **NPOT 非 2 的幂分辨率奇数边保守补采**：
   - 本帧分辨率为 2560×1440，逐级减半到 Mip 5 时尺寸为 **80×45**（高度变为奇数 45），后续还有 40×22 → 20×11 → 10×5 → 5×2。若只做普通 2×2 降采样，奇数行/列边缘的像素会被直接丢弃，导致遮挡测试漏判。
   - `CS-119455` 显式检测源尺寸奇偶位 `oddX = (size.x & 1u) != 0` 与 `oddY = (size.y & 1u) != 0`：当宽为奇数时多采右侧 `(2, 1)` 取 `max`，高为奇数时多采下侧 `(1, 2)` 取 `max`，宽高同为奇数时再补采右下角 `(2, 2)` 取 `max`（配合硬件 Max Reduction Sampler，等效于 3×2 / 2×3 / 3×3 保守覆盖）。

```glsl
// CS-119455.glsl 核心降采样逻辑（精简还原）
float d = textureLod(sampler2D(srcTex, maxSampler), (vec2(coord * 2) + vec2(1.0)) * invSrcSize, 0.0).x;
bool oddX = (srcSize.x & 1u) != 0u;
bool oddY = (srcSize.y & 1u) != 0u;
if (oddX)         d = max(d, textureLod(sampler2D(srcTex, maxSampler), (vec2(coord * 2) + vec2(2.0, 1.0)) * invSrcSize, 0.0).x);
if (oddY)         d = max(d, textureLod(sampler2D(srcTex, maxSampler), (vec2(coord * 2) + vec2(1.0, 2.0)) * invSrcSize, 0.0).x);
if (oddX && oddY) d = max(d, textureLod(sampler2D(srcTex, maxSampler), (vec2(coord * 2) + vec2(2.0, 2.0)) * invSrcSize, 0.0).x);
imageStore(dstMip, coord, vec4(d));
```

<span id="gtc-compaction"></span>

## 6. Triangle Culling 与 Subgroup Index Compaction（`CS-120455`）【证据】

`CS-120455` 是整个前端最精华的 Shader（707 行，依赖 `GL_KHR_shader_subgroup_ballot` 与 `GL_EXT_shader_16bit_storage`）。每个 Workgroup 仅有 **32 个线程**，但通过 `[[unroll]]` 8 轮循环固定覆盖 **256 个三角形**（单线程处理 8 个三角形），将所有状态压在寄存器中，零 Shared Memory 同步开销。

### 6.1 五项裁剪判定（按执行顺序）

1. **TAA 亚像素 Jitter 同步补偿**：三顶点变换到裁剪空间 $\mathbf{c}_k = (x_k, y_k, z_k, w_k)$ 后，立即加上本帧 TAA 抖动偏移：
   $$c_{k,xy} \leftarrow c_{k,xy} + \mathbf{j}_{xy} \cdot c_{k,w}$$
   保证裁剪阶段看到的三角形屏幕落点与硬件光栅化完全一致。
2. **齐次 3×3 行列式背面剔除（bit 1）**：不经透视除法，直接构造矩阵 $M = [\mathbf{c}_0^{xyw},\; \mathbf{c}_1^{xyw},\; \mathbf{c}_2^{xyw}]$，当非双面材质（`_229 == false`）且
   $$s_{\text{winding}} \cdot \det(M) > 0$$
   时直接剔除（`_238` 处理负缩放镜像翻转）。齐次行列式判定天然免疫部分顶点跨过近平面（$w < 0$）带来的符号翻转陷阱。
3. **视锥裁剪（bit 0）**：统计 $w < 0$ 的顶点数 $n_{\text{behind}}$；若 $n_{\text{behind}} = 3$ 直接剔除；若 $n_{\text{behind}} = 0$，则透视除法映射到 $[0,1]^2$ 后检测屏幕包围盒是否完全落在 $[0,1]^2$ 之外。
4. **Small Primitive 像素中心裁剪（bit 2）**：当 $n_{\text{behind}} = 0$ 时，将屏幕包围盒两端乘以视口分辨率后四舍五入取整：
   $$\mathbf{p}_{\min} = \text{round}(\mathbf{uv}_{\min} \cdot \mathbf{R}), \quad \mathbf{p}_{\max} = \text{round}(\mathbf{uv}_{\max} \cdot \mathbf{R})$$
   只要满足 `any(equal(p_min, p_max))`（包围盒在 X 或 Y 方向未跨过任何整数像素中心），即被视作不会点亮像素的微三角形直接剔除。
5. **HZB 4 点采样与 `+0.5` 线性深度安全边距（bit 3）**：仅在非免遮挡标记且 $n_{\text{behind}} = 0$ 时触发：
   - 计算覆盖的 HZB 像素尺寸 $\Delta = (\text{clamp}(\mathbf{uv}_{\max}) - \text{clamp}(\mathbf{uv}_{\min})) \cdot \mathbf{R}_{\text{hzb}}$，取层级 $m = \max\bigl(0,\; \lceil \log_2 \max(1, \Delta_x, \Delta_y) \rceil - 1\bigr)$；
   - 在包围盒四个角点对 HZB 做 4 次 `textureLod` 取最大值 $d_{\text{hzb}}$，连同三角形最近点翻转深度 $d_{\text{tri}} = 1 - \max_k z_k$ 一并经函数 `_62(d)` 线性化，若满足
     $$Z_{\text{lin}}(d_{\text{hzb}}) + 0.5 < Z_{\text{lin}}(d_{\text{tri}})$$
     则判定被遮挡剔除。额外的 **0.5 线性深度容差** 用来兜底量化与插值误差，避免远距离薄壁穿帮。

### 6.2 零原子竞争的 Subgroup Ballot Compaction 与双槽写出

```glsl
// 1. 8 轮循环中仅寄存器累积存活掩码，不碰全局内存
uvec4 ballots[8];
uint totalAlive = 0u;
for (int i = 0; i < 8; i++) {
    ballots[i] = subgroupBallot(!culled);
    totalAlive += subgroupBallotBitCount(ballots[i]);
}

// 2. 整个 256-tri Workgroup 仅由 1 个当选线程执行 1 次 atomicAdd（支持双 Draw Slot 同步追加）
uint baseIndexOffset = 0u;
if (subgroupElect()) {
    if (slot0 != 0xFFFFFFFFu) baseIndexOffset = atomicAdd(drawCmds[slot0].indexCount, totalAlive * 3u);
    if (slot1 != 0xFFFFFFFFu) baseIndexOffset = atomicAdd(drawCmds[slot1].indexCount, totalAlive * 3u);
}
uint writePtr = (firstIndex - globalBase) + subgroupBroadcastFirst(baseIndexOffset);

// 3. 无分支紧凑写出 16-bit 索引与原始 primitiveID 映射表
for (int i = 0; i < 8; i++) {
    if (subgroupInverseBallot(ballots[i])) {
        uint laneOffset = subgroupBallotExclusiveBitCount(ballots[i]) * 3u;
        compactedIndices[writePtr + laneOffset + 0u] = uint16_t(triIdx[i].x);
        compactedIndices[writePtr + laneOffset + 1u] = uint16_t(triIdx[i].y);
        compactedIndices[writePtr + laneOffset + 2u] = uint16_t(triIdx[i].z);
        compactedPrimID[(writePtr + laneOffset) / 3u] = sourceTriId; // 供 Visibility Buffer 解码原始面片
    }
    writePtr += subgroupBallotBitCount(ballots[i]) * 3u;
}
```

这里有两个非常值得注意的细节：
- **同时写出 `compactedPrimID`（第 702 行）**：因为 Index Compaction 打乱了原始三角形序号，后续 Visibility Buffer 的 Fragment Shader 输出的是压缩后 `gl_PrimitiveID`，Compute 材质着色必须借助这张同步压缩的 `compactedPrimID` 映射表才能找回原始几何面片属性。
- **单 Workgroup 仅 1 次全局原子写**：相比逐三角形 `atomicAdd`，原子竞争降低多达 256 倍。

<span id="submission-and-shading"></span>

## 7. 提交方式、混合着色与架构对比

- **PSO Bucket 固定偏移提交**：每个 PSO（VS + FS 组合）对应一次 `vkCmdDrawIndexedIndirectCount`，最大绘制数从 1 到 29,368 不等，Bucket 偏移在录制阶段即固定（推断由 CPU 预划分）。
- **Visibility Buffer + 7 MRT GBuffer 混合**：大部分不透明与 Alpha Test（带 `discard`）表面走 Visibility Pass 写入 `R32G32_SFLOAT` 后由 Compute 完成材质着色；同时在阶段 ⑥（CB 882，Scope `#357938`）保留 7 MRT GBuffer 路径承接不适合延迟解包的特殊着色器（本帧仅 6,825 个三角形）。

### 与典型 Two-Phase Cluster GPU-Driven 架构对比

| 设计维度 | DOOM: The Dark Ages（本帧） | 典型 Two-Phase Cluster 方案 |
|---|---|---|
| Occlusion Culling 结构 | 两轮：第一轮（CPU 预筛静态世界）无遮挡全绘；本帧 Depth 建 HZB 后第二轮全量遮挡，**无回补** | Two-Phase：Main Pass 测上一帧 HZB，Post Pass 用本帧 HZB 复测 Occluded List |
| 上一帧深度依赖 | 不依赖（镜头切换零 Pop-in 风险） | 依赖上一帧 HZB，镜头突变需退化处理 |
| 剔除粒度 | Model → Surface → Triangle（无 Cluster 层级） | Instance → Cluster / Meshlet（DAG / BVH） |
| LOD 体系 | 逐 Surface 离散 LOD（3-bit，最多 8 级） | Cluster 级连续 / DAG LOD |
| 三角形级剔除 | Compute 内完成 Backface / Frustum / Small Prim / HZB + Index Compaction | 通常止步于 Cluster 级，或在 Mesh Shader 阶段做图元裁剪 |
| 几何前端 | 纯 Vertex Shader + `vkCmdDrawIndexedIndirectCount` | Vertex Shader 或 Mesh Shader（`DispatchMesh`） |
| 着色路径 | Visibility Buffer + Compute 材质，保留 7 MRT GBuffer 混合 | Visibility Buffer 或按材质 Bucket 直写多 MRT GBuffer |

### 关键工程启示

1. **纯 Vertex Shader + Index Compaction 依然能打 800 万面级场景**：只要把背面、视锥、亚像素和 HZB 压进 32 线程 Subgroup Compaction，且用小面数 Bypass 避开调度浪费，不依赖 Mesh Shader 也能把光栅输入压到极低。
2. **省掉“上一帧 HZB + Post Pass”的前提是强 CPU 粗筛**：DOOM 第一轮仅输入 3,493 个 Model，靠的是 CPU 侧 Area/Portal 可见性与 61% 三角形剔除共同兜底。若开放世界缺乏强 CPU 静态预筛，强行照搬会让第一轮承受严重 Overdraw，此时 Two-Phase + 补绘（见同期 [Alan Wake 2 分析](/2026/11/20/alan-wake-2-rendering-analysis/)）才是更稳妥的通用解。

## 8. 分析局限

- 本文重点拆解主视图（CB 412 及关联绘制），Shadow 相关区段仅统计了 Scope 规模与 API 形态，未逐条反编译阴影剔除 Shader。
- “第一轮 = 静态世界、第二轮 = 动态 / 需输出 Motion Vector 的几何”属于基于缓冲 usage 与 `img35916` 输出目标的推断；两轮重合的 492 个 Model 在 Surface 粒度的精确划分条件尚待进一步验证。
- `CS-120455` 的标志位掩码 `_350` 在两轮中的逐项实值未逐条回读，第一轮未做 HZB 遮挡的结论依据的是 `img1408` 占位纹理绑定以及一轮 Model / Surface Shader 中无纹理采样指令。

</div>
