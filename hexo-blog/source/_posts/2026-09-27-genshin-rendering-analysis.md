---
title: "《原神》渲染分析｜木偶的眼睛与雪城的积雪"
date: "2026-09-27T18:44:00+08:00"
updated: "2026-12-13T18:27:02+08:00"
permalink: 2026/09/27/genshin-rendering-analysis/
categories:
  - 图形学
tags:
  - astra
  - 渲染分析
  - 原神
mathjax: true
---

转动镜头，木偶虹膜里的齿轮会相对眼前的亮点移动。雪城栏杆上的积雪也有闪点，但它们的明暗还会受历史颜色影响。要理解这两种效果，先看图案贴在哪一层，再看光线怎样改变颜色，最后看相机移动后哪些细节应该保留。

<!-- more -->

<link rel="stylesheet" href="/css/rendering-articles.css?v=20261213">

<div class="rendering-article">

先看[木偶的眼睛](#eyes)和[脸上的明暗边界](#face-effects)，再看[雪层的混合权重](#snow-material)怎样影响[时序重建](#temporal)。

{% peanut genshin %}

<span id="frame"></span><span id="美术资源与渲染概况"></span>

## 木偶与雪城怎样分开着色

木偶的眼睛、头发和衣料分别计算自己的着色结果。雪城先把表面颜色、法线和材质类别写入多张纹理，再统一计算光照。两条路径共享深度，最后一起进入雾、泛光和时序重建。

![雪城场景，木偶位于阶梯、覆雪栏杆与建筑前](/images/rendering-analysis/figures/genshin-city.png)

<span id="effects"></span><span id="渲染分析"></span><span id="渲染分析概况"></span>

| 查找对象 | 文章索引 |
|---|---|
| 场景 | [建筑积雪](#snow-material) · [植被](#vegetation-shading) · [窗体](#window-material) · [天空](#sky-layers) · [雾](#fog) · [天气粒子](#weather-particles) |
| 受光 | [阴影解压](#shadows) · [环境照明与反射](#environment) · [材质扩散](#screen-diffusion) · [四类遮蔽](#environment-occlusion) |
| 木偶 | [环境反馈](#character-environment) · [头发与腿部](#hair-shading) · [脸与表情](#face-effects) · [眼睛](#eyes) · [衣料](#cloth-effects) · [晶体](#crystal-material) |
| 输出 | [运动模糊与泛光](#postprocessing) · [运动矢量](#motion) · [边缘抗锯齿](#spatial-aa) · [时序重建](#temporal) |
| 资料 | [整帧流程](#pipeline) · [模型与材质](#resources) · [角色纹理](#character-textures) · [系列对照](/2026/09/27/rendering-analysis-overview/) |

### 眼睛、面部阴影和积雪的控制量

| 效果 | 主要输入 | 决定什么 |
|---|---|---|
| 虹膜视差 | [眼部几何与分层图案](#eyes) | 齿轮、瞳孔和前层高光随视角移动的相对距离 |
| 面部阴影怎样转向 | [脸部 SDF](#face) 的 R 和 alpha 通道 | 同一处皮肤随主光方向跨过明暗分界的条件 |
| 雪面闪点 | [雪面标记和运动矢量](#temporal) | 边缘处理后保留多少历史颜色 |

观察眼睛时，可以先固定主光、转动视角，再固定视角、转动主光。前一次主要看齿轮轮廓相对亮点的位置，后一次看虹膜内部的受光。放大后如果连眼白的边界都偏了，先去查[脸部几何的覆盖范围](#face-vertex-visibility)。

<span id="pipeline"></span><span id="整帧流程与表面数据"></span>

<span id="整帧流程"></span>

## 雪城的整帧流程

留意两次读取的先后。木偶绘制时读到的是上次保存的环境反馈。等到雪城的材质和阴影都可用，程序才更新这份反馈。整帧颜色则先做显示转换和边缘抗锯齿，再与历史帧融合。

<details class="frame-index">
<summary>展开雪城的 16 个阶段，选择阶段名可跳转到对应分析</summary>
<ol class="rendering-frame-flow" aria-label="原神整帧执行流程">
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">准备</span><a href="#height-cache">形变、环境与高度准备</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>处理风场、局部交互、表面高度候选和角色几何准备，为后续物体形状及材质查询提供输入。</dd>
<dt>输出</dt><dd>形变后的几何、环境状态和独立的地表高度缓存。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">可见性</span><a href="#gbuffer">早期深度与几何</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>从主视图绘制早期深度和相应几何，建立后续表面处理所需的可见性基础。</dd>
<dt>输出</dt><dd>主视图深度及几何覆盖 → 材质、分级深度和屏幕空间查询。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">表面</span><a href="#gbuffer">主材质与贴花</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>场景写入颜色、方向和分类，雪层在材质内形成覆盖，人物执行脸部、眼睛、衣料等专用分支，随后处理贴花。</dd>
<dt>输出</dt><dd>六路表面数据及深度 → 阴影解析、环境查询与照明。</dd>
</dl>
<p class="rendering-flow-note"><strong>读取时机</strong>木偶的着色器在这里读取上次保存的环境反馈。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">筛选</span><a href="#environment-occlusion">分级深度、剔除与屏幕遮蔽</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>整理深度层级，进行相应剔除，并准备屏幕遮蔽和反射相关候选，供后续环境与表面处理使用。</dd>
<dt>输出</dt><dd>屏幕空间的可见性与环境辅助数据 → 受光和反射相关处理。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">照明输入</span><a href="#shadows">静态阴影解压、阴影绘制与解析</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>把静态压缩深度恢复为可查询的阴影输入，结合当前阴影几何，再按可见表面位置解析阴影并准备空间照明输入。</dd>
<dt>输出</dt><dd>表面对应的阴影与空间照明数据 → 环境取样和延迟照明。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-history">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">反馈</span><a href="#character-environment">角色环境取样与反馈更新</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>分别从材质颜色与阴影取得空间样本，筛选有效样本并汇总。颜色与阴影按各自规则更新反馈。</dd>
<dt>输出</dt><dd>更新后的环境颜色与阴影反馈 → 之后的角色环境使用。</dd>
</dl>
<p class="rendering-flow-note"><strong>更新时机</strong>新的反馈留给后续绘制，已经画完的木偶仍使用旧值。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">照明</span><a href="#environment">主体延迟照明</a>与<a href="#screen-diffusion">材质扩散</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>先组合反射候选与环境探针，查询距离场的开放程度和方向，生成并重建空间照明，按表面类别计算照明，最后只对指定材质做屏幕扩散。</dd>
<dt>输出</dt><dd>当前主体 HDR 颜色 → 天空、雾与后续效果。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">合成</span><a href="#sky-layers">天空背景</a>、<a href="#fog">雾与空间效果</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>绘制天空分层。更新介质与两份体积光照，复用历史并修复无效位置，按 128 个非均匀深度段积累颜色与透射率。随后结合距离／高度空气项，按表面深度合成到 HDR。</dd>
<dt>输出</dt><dd>含天空和雾的 HDR 颜色 → 透明与粒子。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">合成</span><a href="#weather-particles">天气、透明与粒子合成</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>绘制透明表面和粒子效果，按各自覆盖及混合条件加入当前场景。</dd>
<dt>输出</dt><dd>当前合成颜色 → 运动模糊与显示处理。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">运动</span><a href="#motion">运动矢量写入与目标复用</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>照明读完法线后，根据前后两帧的相机与几何位置计算运动矢量，写回同一张纹理。</dd>
<dt>输出</dt><dd>当前屏幕位移 → 运动模糊和稍后的历史重投影。</dd>
</dl>
<p class="rendering-flow-note"><strong>资源顺序</strong>法线与运动复用同一张图。运动开始覆盖之前，所有仍需要法线的读取必须结束。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">后处理</span><a href="#postprocessing">运动模糊</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>按运动信息组织颜色采样，对移动造成的画面变化进行模糊处理。</dd>
<dt>输出</dt><dd>运动模糊后的 HDR 颜色 → 泛光与后续显示合成。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">后处理</span><a href="#postprocessing">泛光准备与过滤</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>从当前颜色准备高亮贡献，并经过多层过滤得到扩散结果。</dd>
<dt>输出</dt><dd>泛光颜色 → 最终颜色映射与合成。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">显示域</span><a href="#postprocessing">颜色映射与显示合成</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>将 HDR 颜色映射到当前显示域，并组合前面的后处理贡献。</dd>
<dt>输出</dt><dd>当前显示域颜色 → 空间边缘处理及整帧历史重建。</dd>
</dl>
<p class="rendering-flow-note"><strong>颜色空间</strong>先做显示转换，再进行时序重建。重建阶段使用显示空间的颜色。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">抗锯齿</span><a href="#spatial-aa">当前帧边缘处理</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>在当前图像中检测边缘，计算混合权重，再按权重混合相邻颜色。</dd>
<dt>输出</dt><dd>空间抗锯齿后的当前颜色 → 时序重建。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-history">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">历史</span><a href="#temporal">整帧时序重建与状态更新</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>选择前景运动并重投影，重建当前颜色和旧颜色，检查差异、控制历史贡献，同时更新积累状态。</dd>
<dt>输出</dt><dd>重建后的画面 → 末段输出。颜色和积累状态 → 后续帧。</dd>
</dl>
<p class="rendering-flow-note"><strong>跨帧输入</strong>这里读取自己的旧颜色与积累状态。它与前面的角色环境反馈承担不同任务。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">显示</span><a href="#conclusion">界面与最终输出</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>在重建后的画面上合成界面，避免界面文字进入场景的历史缓冲。</dd>
<dt>输出</dt><dd>最终显示画面。</dd>
</dl>
</div>
</li>
</ol>
</details>

### 从材质颜色到界面绘制前的画面

<div class="rendering-figures rendering-stages">
<figure><a href="/images/rendering-analysis/genshin/stage-material.png"><img src="/images/rendering-analysis/genshin/stage-material.png" alt="主材质颜色，雪覆盖和角色分区已经存在。" loading="lazy" width="1200" height="502"></a><figcaption>主材质颜色，雪覆盖和角色分区已经存在。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/stage-lighting.png"><img src="/images/rendering-analysis/genshin/stage-lighting.png" alt="主体延迟照明完成，天空与后续效果仍未全部接入。" loading="lazy" width="1200" height="502"></a><figcaption>主体延迟照明完成，天空与后续效果仍未全部接入。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/stage-fog.png"><img src="/images/rendering-analysis/genshin/stage-fog.png" alt="天空和雾之后，远景与空气贡献进入 HDR。" loading="lazy" width="1200" height="502"></a><figcaption>天空和雾之后，远景与空气贡献进入 HDR。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/stage-transparent.png"><img src="/images/rendering-analysis/genshin/stage-transparent.png" alt="透明与效果之后的当前颜色。" loading="lazy" width="1200" height="502"></a><figcaption>透明与效果之后的当前颜色。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/stage-tonemap.png"><img src="/images/rendering-analysis/genshin/stage-tonemap.png" alt="显示转换后，继续交给边缘与历史处理。" loading="lazy" width="1200" height="502"></a><figcaption>显示转换后，继续交给边缘与历史处理。</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/genshin-city.png"><img src="/images/rendering-analysis/figures/genshin-city.png" alt="历史重建后的场景颜色，界面随后叠加。" loading="lazy" width="3440" height="1440"></a><figcaption>历史重建后的场景颜色，界面随后叠加。</figcaption></figure>
</div>

第一张按 sRGB 解释材质色。中间的 HDR 图固定显示 0 到 1 的范围，后两张已做显示转换。相邻两张可能隔着多次绘制，适合定位变化发生在哪一段。

<span id="gbuffer"></span>

<span id="六路表面输出怎样承载不同材质"></span>

### 六个渲染目标分别存了什么

延迟照明要读取一组保存表面属性的纹理，通常称为 G-buffer。雪城主视图可以同时写入六个颜色目标，另有深度与模板。木偶的眼睛也会更新这些目标中的属性，便于后续处理识别角色像素。其他材质可以只写需要的通道。

| 数据职责 | 格式 | 具体含义与使用者 |
|---|---|---|
| 表面方向 | RGB10A2 | 当前保存法线，供照明与遮蔽读取。后面复用为运动 |
| 材质颜色 | RGBA8 sRGB | 场景色与经过部位材质处理的角色颜色，环境取样也读取 |
| 辅助着色／材质参数 | RGBA8 sRGB | 不同部位输出不同的颜色和控制量 |
| 材质类别与历史控制 | R8 | 低位选择照明类别，高两位参与历史状态 |
| 附加材质标量 | R8 | 与其他控制量共同决定表面响应 |
| 扩展标记 | R8 | 保存材质与效果的分支状态，后面还会更新 |
| 深度与模板 | D32S8 | 可见性、位置重建以及身体和眼睛等绘制分类 |

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/surface-colour.png"><img src="/images/rendering-analysis/genshin/surface-colour.png" alt="材质颜色，保留表面与角色的颜色分区" loading="lazy" width="1000" height="419"></a><figcaption>材质颜色，保留表面与角色的颜色分区</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/surface-normal.png"><img src="/images/rendering-analysis/genshin/surface-normal.png" alt="同一场景的法线编码" loading="lazy" width="1000" height="419"></a><figcaption>同一场景的法线编码</figcaption></figure>
</div>

两张图来自同一视角。法线图里，建筑立面与台阶的颜色分界对应朝向变化。

方向的读取采用 $\operatorname{normalize}(2C-1)$。材质颜色的 alpha 可能是附加控制，不能统一当作透明度。另一个单通道材质量也没有被证明在全图始终等于粗糙度或 AO。

模板用于在绘制时筛选身体、眼睛等区域。R8 类别图则能在后续着色器里采样。一个像素可以同时拥有这两类标记，不能直接互换数值。

贴花阶段还能修改颜色与法线，同时保留某些扩展标记。表面输入不仅要看最初由谁写入，也要看照明读取之前是否经过局部修改。

<span id="height-cache"></span>

<span id="高度层缓存选择可以写入的表面候选"></span>

#### 高度缓存怎样筛选表面

更新表面高度时，利用光栅化选出几何覆盖的位置。像素着色器把高度写进 2048×2048 的精细缓存，同时更新 256×256 的粗网格标记。这个步骤不改动场景颜色。

##### 进入缓存前的过滤

归一化法线的竖直分量必须大于约 0.642788，也就是表面与向上方向的夹角小于约 50°。程序还检查换算后的深度变化率，排除不适合当前高度层的陡斜或不连续区域。

像素坐标加上当前环形偏移后，以 2048 为周期寻址。缓存能够围绕局部区域移动使用，不必始终以固定世界原点解释同一个像素。

##### 粗网格先判断高度分布是否连续

每个 8×8 精细区域对应一个粗格。归一化高度区间被分成 32 层，由位集合表示哪些层被表面占据。加入当前候选后，程序只继续接受集中在最低两个相邻层附近的情况。

这一限制可以减少多层重叠。若一个区域里存在彼此远离的表面，不能轻易把它们当成同一连续高度层。

##### 精细更新以高度优先竞争

高度被量化到约 65532 的整数范围，再与旧值比较。允许厚度由当前高度范围与厚度系数换算，例如取高度范围 32、厚度 1.2，阈值为

$$
\left\lceil\frac{65532\times1.2}{32}\right\rceil=2458
$$

程序把新高度放在高位、高度差放在低位，对组合整数取原子最大值。高位的高度优先决定谁能赢得竞争。只有真正更新成功的像素才标记粗网格发生变化。

高度缓存保存每个位置的表面高度。若要用它实现动态压雪，还需要在雪面着色或形变阶段采样缓存，把高度差转为形变或覆盖权重。

<span id="snow-material"></span><span id="积雪覆盖与细碎亮点"></span>

<span id="雪层覆盖分区方向细节与历史控制"></span>

## 雪城的建筑和植被

### 雪怎样留在栏杆上

把目光放在阶梯旁的栏杆上。栏杆的顶面和立面共用建筑材质，顶面覆雪更厚。分界的位置受雪层法线的朝向和顶点颜色的 alpha 共同控制。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/architecture-located.png"><img src="/images/rendering-analysis/genshin/architecture-located.png" alt="本节公式对应的建筑实例，黄色线框定位几何。" loading="lazy" width="700" height="469"></a><figcaption>本节公式对应的建筑实例，黄色线框定位几何。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/architecture-material.png"><img src="/images/rendering-analysis/genshin/architecture-material.png" alt="同一局部的材质阶段颜色，尚未完成场景照明。" loading="lazy" width="700" height="469"></a><figcaption>同一局部的材质阶段颜色，尚未完成场景照明。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/architecture-final.png"><img src="/images/rendering-analysis/genshin/architecture-final.png" alt="同一局部的最终外观，天空、人物和其他建筑由各自路径加入。" loading="lazy" width="700" height="469"></a><figcaption>同一局部的最终外观，天空、人物和其他建筑由各自路径加入。</figcaption></figure>
</div>

三张图依次标出同一段建筑的网格、材质色和显示结果。白色在材质阶段已经出现，说明应当从建筑的两层贴图查起。

#### 顶点 alpha 为什么出现了两次

建筑和雪层各自计算纹理坐标、颜色、法线和材质参数。着色器再用同一个覆盖权重混合这些结果，最后归一化方向。

栏杆材质以世界向上为参考方向，取雪层的世界空间法线 $N_s$，顶点颜色的 alpha 记为 $a$。代入当前材质参数得到

$$
t=\operatorname{saturate}\left(\frac{N_s\cdot(0,1,0)+a-0.53}{0.34}\right)
$$
$$
w_{direction}=a\,t^2(3-2t),\qquad
w_{layer}=a\,w_{direction}=a^2t^2(3-2t)
$$

第一个 $a$ 参与方向判断，还会缩放平滑后的权重。选取图层遮罩时，着色器再次选择了顶点 alpha，所以最终有 $a^2$ 这一项。

以朝上的平面为例，$N_s$ 的竖直分量为 1，此时 $t=1$。即使朝向完全相同，顶点 alpha 从 1 降到 0.5，雪层权重也会从 1 降到 0.25。这个公式适用于建筑表面，植物使用另一套覆盖规则。

#### 细碎亮点为什么要受屏幕导数约束

同一处雪面离相机越远，相邻像素覆盖的纹理范围通常越大。对世界雪法线和闪光遮罩采样时，程序用屏幕导数总量 $D$ 计算以下衰减因子

$$
k_{\text{detail}}=\max(1-24D,0)
$$

$D$ 越大，细微的取样偏移就越弱。着色器还可以调整纹理层级偏置，并在视角偏移后多采一次。

边缘色的权重含有 $(1-\operatorname{saturate}(V\cdot N))^3$。当视线几乎擦过表面时，这一项最强。

#### 雪材质同时给抗锯齿留下状态

雪材质在类别字节的低位保存普通材质分类，在高两位写入历史控制标记。[时序重建](#temporal)读出这两位，决定如何约束旧颜色、更新保留状态。这条联系解释了为什么比较雪面闪点时也要检查类别图。

<span id="vegetation-shading"></span>

### 植物轮廓、配色与表面覆雪

阶梯两侧的叶片共用成组面片。要找叶尖的轮廓，先看深度绘制。要找叶片的冷暖变化，再看颜色阶段怎样读取同一张控制图。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/plants-location.png"><img src="/images/rendering-analysis/genshin/plants-location.png" alt="阶梯两侧植物带的网格范围。" loading="lazy" width="700" height="377"></a><figcaption>阶梯两侧植物带的网格范围。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/plants-final.png"><img src="/images/rendering-analysis/genshin/plants-final.png" alt="相同位置的最终植物带与覆雪环境。" loading="lazy" width="700" height="377"></a><figcaption>相同位置的最终植物带与覆雪环境。</figcaption></figure>
</div>

对照线框图和场景图，能看到每片叶子只占面片的一部分。

#### R、G、B、A 分工不同

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/plants-control-r.png"><img src="/images/rendering-analysis/genshin/plants-control-r.png" alt="植物控制图 R 通道，保持与原图集一致的方向。" loading="lazy" width="700" height="700"></a><figcaption>植物控制图 R 通道，保持与原图集一致的方向。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/plants-control-g.png"><img src="/images/rendering-analysis/genshin/plants-control-g.png" alt="植物控制图 G 通道，保持与原图集一致的方向。" loading="lazy" width="700" height="700"></a><figcaption>植物控制图 G 通道，保持与原图集一致的方向。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/plants-control-b.png"><img src="/images/rendering-analysis/genshin/plants-control-b.png" alt="植物控制图 B 通道，保持与原图集一致的方向。" loading="lazy" width="700" height="700"></a><figcaption>植物控制图 B 通道，保持与原图集一致的方向。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/plants-control-a.png"><img src="/images/rendering-analysis/genshin/plants-control-a.png" alt="植物控制图 A 通道，保持与原图集一致的方向。" loading="lazy" width="700" height="700"></a><figcaption>植物控制图 A 通道，保持与原图集一致的方向。</figcaption></figure>
</div>

| 通道 | 着色器怎样使用 |
|---|---|
| R | 在两种材质颜色间插值，提供图案内部的深浅变化 |
| G | 与 A 相乘，调节局部颜色／受光分量，也进入雪层覆盖条件 |
| B | 前置深度程序的轮廓剪裁值，叶片形状主要在这里 |
| A | 在图案色与另一基础颜色之间插值，并限制部分受光贡献，不是这一程序的叶片剪裁通道 |

原图呈蓝绿色，是因为预览把配色权重、受光控制与剪裁值当成了三个颜色分量显示。该图没有直接保存最终植物的 RGB 底色。

#### 先剪裁深度，再按相同表面写材质

前置深度绘制用 B 通道做阈值测试，并依据距离、朝向调整保留范围。后续颜色绘制关闭深度写入，只有深度相等的像素才能通过。这样，早先裁掉的背景就不会被重新涂上颜色。

#### 颜色先由调色参数生成

设采样的控制分量为 $(R,G,B,A)$，三种基色为 $C_0,C_1,C_2$，基础配色先计算

$$
C_b=\operatorname{lerp}\left(C_2,\operatorname{lerp}(C_0,C_1,R),A\right)
$$

植物材质用白色作为默认底图，叶片的色彩变化来自打包纹理与三组颜色参数。三种颜色可取 $(0.0048,0.0350,0.0539)$、$(0.0883,0.1527,0.3050)$ 与 $(0.0499,0.0552,0.0777)$，均在线性空间中参与计算。

接下来用 $GA$ 与顶点传入的光照控制调节颜色，并按顶点 alpha 混合局部色，背向主光的表面还可获得单独的颜色调制。用于后续受光的附加颜色与主体颜色分开写入，不能把材质目标当作最终已经完整受光的叶片。

#### 覆雪使用植物自己的方向与遮罩规则

植物把图案的 G 通道和实例偏移 $b_i$ 一起放进阈值，顶点 alpha $a_v$ 另行限制覆盖范围。令 $N_y$ 为法线的竖直分量，可得

$$
u=\operatorname{saturate}\left(\frac{N_y+G+b_i}{0.45}\right)
$$
$$
w_s=\operatorname{saturate}\left[1.2u^2(3-2u)\right]
\operatorname{saturate}(1.8a_v-0.8)
$$

读到的实例参数为 $b_i=-1.2$。例如 $N_y=1$ 时，要让 $u$ 大于零，图案的 G 通道就必须大于 0.2。即使满足这个条件，顶点 alpha 太低也会把权重压回零。

亮点来自同一张雪闪光纹理的两次 B 通道取样，其中一次 UV 带有视线在表面方向基上的偏移。两个样本相乘后取 0.71 次幂

$$
q=(s_1s_2)^{0.71},\qquad C_s=C_{snow,base}+qC_{snow,bright}
$$

随后以 $w_s$ 混合植物颜色与 $C_s$，并同步组织材质响应。两次取样具有不同坐标缩放，并使用偏细节的层级偏置。最终细碎亮点仍会受到后续显示与历史处理影响。当前输出方向来自这条几何的方向基，不是从植物数值图的 RGB 恢复一张法线。

<span id="window-material"></span>

### 窗体颜色与环境反射参数

塔楼窗体有自己的底色、法线和控制图。它看起来发蓝、带反光，这两种特征分别能追到颜色衰减和镜面参数。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/window-control.png"><img src="/images/rendering-analysis/genshin/window-control.png" alt="窗体控制图，G 与金属混合、R 与光滑量相关，RGB 预览不是底色。" loading="lazy" width="700" height="700"></a><figcaption>窗体控制图，G 与金属混合、R 与光滑量相关，RGB 预览不是底色。</figcaption></figure>
</div>

#### 法线决定表面方向，控制图拆分漫反射与镜面

法线从三分量方向输入恢复，经过强度调整与方向基变换后归一化。控制图 G 调节金属混合 $m$，R 调节光滑量 $s$。设经过局部颜色控制的窗体颜色为 $C'$，则本路径计算

$$
C_{diffuse}=0.96(1-m)C',\qquad
F_0=0.04(1-m)+mC'
$$

漫反射和镜面分量随后交给照明阶段。这里还没有采样窗内的景物。

#### 窗体颜色中的一个视角系数为何保持不变

程序先由 $x=\operatorname{saturate}(N\cdot V)$ 计算 $x2^{k(x-1)}$，取 $k=3.4$，然后在两个系数之间插值。若两个端点都设为 0.281，结果就恒为 0.281，观察角度不会影响这一项。

将传入的局部控制记为 $h$、底色 alpha 记为 $a$，当前颜色衰减可以整理为

$$
C'=C\,[1-0.281(1-h)a]
$$

这一项保持常量，后续环境反射仍然会随方向变化。该次绘制关闭了透明 RGB 混合，也没有在像素阶段执行房间盒投影或穿窗射线查询。

<span id="shadows"></span><span id="场景与角色的投影阴影"></span>

<span id="阴影把压缩静态深度恢复到统一查询流程"></span>

## 雪城里的光照与遮蔽

### 静态阴影如何还原成深度

静态建筑的阴影有一部分以压缩数据保存。角色则从光源方向重新绘制深度。两路数据最后写进可供比较采样的深度目标，所以照明阶段可以用同一套坐标查询遮挡。

![场景阴影图集的深度预览](/images/rendering-analysis/genshin/shadow-atlas.png)

图集中可以看到多个不同覆盖范围的深度区域。灰度表示从相应光源视角记录的深度，不是主相机看到的光照颜色。角色环境阴影取样和场景着色都会读取这些遮挡信息。

#### 静态和动态深度在使用前汇合

解压只在准备阴影图集时执行。照明阶段直接查深度，避开逐像素遍历压缩树的开销。

阴影图集给子区块预留边界。例如分配尺寸为 256、512、1024 的格子，实际可绘制范围分别为 252、508、1020，起点内缩两个像素。边界留白为相邻区域的过滤提供隔离空间。

#### 两种深度记录对应不同局部形态

| 记录类型 | 恢复方式 | 为什么这样组织 |
|---|---|---|
| 平面 | 恢复两个斜率与一个截距，再在像素中心求值 | 局部近似平面可以用少量系数描述 |
| 2×2 量化深度 | 根据像素奇偶选分量，与共享尺度组合 | 保存小范围里不能由一个平面充分描述的变化 |

平面模式可以写成

$$
z=a_xx+a_yy+c
$$

这里的坐标与截距要按当前块原点调整。量化模式则按两个坐标的奇偶选择相应字段，各字段的有效位数并不完全相同。

解码后的深度继续用于阴影比较、屏幕空间解析和过滤。把阴影结果写入独立通道，后续照明即可按材质选择遮挡值。

#### 块坐标、树内路径和叶子载荷是三种地址

<figure class="rendering-diagram"><a href="/images/rendering-analysis/genshin/shadow-decode.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/genshin/shadow-decode.svg" alt="原神压缩阴影的查找和解码示意，32 像素块、四叉树路径、平面或四点深度" loading="lazy" width="1000" height="1030"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*算法示意，依据实际解压程序重绘。图中树的分支形状用于解释查询过程，不是该图集全部节点的可视化。*

一个输出像素先用整数坐标除以 32，查找所属块的元数据。剩余的块内坐标用于树内查询。每下降一层，分别取横纵坐标的一个二进制位，组合为象限

$$
q=b_x+2b_y,\qquad q\in\{0,1,2,3\}
$$

当前寻址依次使用块内坐标从较高到较低的四个位，因此可以从 32×32 区域逐级进入 16×16、8×8、4×4、2×2 子区域，中途遇到叶子则结束。最后剩余的最低一位，恰好可用于 2×2 载荷中的像素选择。查树与读四点数据因此衔接起来，而不是两段互不相关的位运算。

节点本身采用 10 位描述，一个 32 位整数中存三个节点，剩余两位不属于这三个描述。设要查询的节点序号为 $j$，则其存储字和字内位置由

$$
\text{word}=\left\lfloor j/3\right\rfloor,\qquad
\text{lane}=j\bmod3
$$

确定，再从偏移 $10\,\text{lane}$ 处取出 10 位。节点标志决定是否继续下降，后续字段则给出子节点或载荷的相对位置。此时只找到了压缩记录的位置，还要继续解码深度。

#### 平面斜率怎样从位字段恢复

平面载荷从一个 32 位整数中拆出模式位、两个 10 位字段和一个 11 位字段。程序把两个 10 位字段移到半精度浮点编码的高位，补足低位后转为浮点数，11 位字段采用另一种补位方式恢复截距相关量。

把这些字段除以 1023 会丢掉半精度编码中的符号和指数。

恢复斜率 $a_x,a_y$ 和块基准值 $c_b$ 后，程序先用块原点 $u_b$ 调整截距

$$
c=c_b-a_xu_{b,x}-a_yu_{b,y}
$$
$$
z=a_xu_x+a_yu_y+c
$$

$u$ 来自当前像素中心，即整数坐标加 0.5 后归一化。写成等价的语义形式，是 $z=c_b+a_x(u_x-u_{b,x})+a_y(u_y-u_{b,y})$。基准位置和像素中心都参与计算。若只把系数代入未归一化的屏幕整数坐标，斜率所代表的尺度会完全改变。

#### 四点载荷采用不等长量化字段

另一种模式把四个深度样本和共享尺度放入一个 32 位整数。令块内最低坐标位为 $x_0,y_0$，解码时选择的字段起点为

$$
b=6+6x_0+13y_0
$$

| 2×2 内的位置 | 字段偏移 | 字段位数 |
|---|---:|---:|
| 左上 $(0,0)$ | 6 | 6 |
| 右上 $(1,0)$ | 12 | 7 |
| 左下 $(0,1)$ | 19 | 6 |
| 右下 $(1,1)$ | 25 | 7 |

低位保留模式与共享尺度信息。右侧两个样本比左侧多一位，但程序同时调整重建尺度，所以不能直接比较左右整数码值。实际深度是选中整数与对应尺度组合后的结果，不是把这四段拼成 RGBA 颜色。

解压得到的深度可以直接用于阴影查询。动态角色的阴影仍由几何绘制生成。

<span id="environment"></span>

### 场景环境照明与反射

窗体上的倒影会随视角变化，墙面背光处也能看到颜色。前者要查反射方向和粗糙度，后者要查附近空间的光照。两条路径都依赖深度与法线，取样方式却不同。

<span id="间接光反射与体积雾的接入位置"></span>

#### 反射先使用已有候选，再分配探针权重

代表性的反射合成程序读取场景深度、法线、材质参数、已有反射候选的层级图、局部立方体探针数组及全局立方体环境图。深度恢复表面位置，法线与视线确定反射方向，材质 R 对应的光滑量经 $r=1-R$ 转成粗糙度相关控制。

候选颜色按粗糙程度选择层级并取得有效权重。随后程序根据屏幕位置和线性深度查询 32×24×16 的空间分组，每个分组的两个位掩码指出应检查哪些探针。位掩码只用于筛选候选，探针记录还必须提供位置、局部变换、包围盒、过渡宽度与采样参数。

将位置变换到探针局部空间后，用它到包围盒外侧的距离 $d_{box}$ 和过渡宽度 $b$ 得到权重

$$
w_p=\operatorname{saturate}\left(1-\frac{d_{box}}b\right)
$$

在盒内，$d_{box}=0$，越出盒边界后，贡献随距离衰减。对镜面颜色，实际使用的权重还受剩余额度限制

$$
\Delta w=\min(w_p,1-w_{used}),\qquad
C_{sum}\leftarrow C_{sum}+\Delta w\,C_{probe}
$$

已有反射候选先占用权重，局部探针补充剩余部分。如果全部局部探针处理后仍未填满，全局立方体环境图继续补足。候选覆盖不足与“反射颜色为零”不是同一件事，前者可以触发环境回退。

#### 盒投影修正反射方向，粗糙度选择过滤层级

有盒投影标记的探针，会先求反射射线与探针包围范围的交点，再使用“交点相对探针中心”的方向读取立方体贴图。附近墙面和地板因此能随表面位置改变反射采样方向。未开启此标记的分支直接用反射方向读取。

粗糙度同时参与探针采样的层级选择，细节较多的环境输入并不意味着每个表面都显示锐利倒影。这里的空间筛选、位置校正与粗糙过滤分别回答“用哪个探针”“朝哪里读取”“读取多模糊的结果”。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/reflection-combined-detail.png"><img src="/images/rendering-analysis/genshin/reflection-combined-detail.png" alt="环境反射合成颜色，HDR 预览范围 0—0.5。" loading="lazy" width="1200" height="502"></a><figcaption>环境反射合成颜色，HDR 预览范围 0—0.5。</figcaption></figure>
</div>

图中是供后续照明使用的环境反射颜色，HDR 预览范围为零到 0.5，尚未乘齐最终材质与显示处理。角色等部分区域由独立分类路径处理，黑色区域不能解释成最终画面没有环境受光。反射候选在此前还经历了自己的历史限制与层级生成。其最前端的完整追踪和未命中判断仍需单独展开，本节不把这张合成图当成纯屏幕反射。

#### 空间照明先保持低分辨率表面的对应关系

另一条空间照明链使用较低分辨率的深度、法线与[距离场开放方向](#distance-field-occlusion)。预处理先检查全分辨率 2×2 深度，在交错位置分别选取极小或极大值，并取同一个像素的法线。选中位置的两个低位坐标编码到 RGB10A2 的 alpha，保留它在原始 2×2 中的位置。

假设一个 2 × 2 区域刚好跨过衣袖与墙面。若深度选中衣袖、法线却落在墙上，下一步就会从衣袖的位置沿着墙面的方向查询光照。把采样坐标存在两位 alpha 里可以避免这种错配。

空间查询先生成 860 × 360 的颜色，经半分辨率整理后再重建到全分辨率。

#### 重建按深度与方向拒绝跨表面混色

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/environment-quarter-detail.png"><img src="/images/rendering-analysis/genshin/environment-quarter-detail.png" alt="860×360 空间照明候选，放大到文章宽度。" loading="lazy" width="1200" height="502"></a><figcaption>860×360 空间照明候选，放大到文章宽度。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/environment-full-detail.png"><img src="/images/rendering-analysis/genshin/environment-full-detail.png" alt="经过表面约束重建的 3440×1440 环境结果。" loading="lazy" width="1200" height="502"></a><figcaption>经过表面约束重建的 3440×1440 环境结果。</figcaption></figure>
</div>

两图为四分之一宽高的空间照明颜色与重建后的全尺寸结果，均按零到 0.5 HDR 范围显示。它们提供环境照明输入，画面中的人物剪影与粗略结构不代表最终人物着色，也不能用这两张图衡量直接光的贡献。

最终重建对当前全分辨率像素分别取深度 $z$、法线 $N$，对四个已整理的低分辨率候选使用

$$
w_i=\max\left(10^{-4},
\max\left(0,1-20\frac{|z_i-z|}{z}\right)
\max(0,N_i\cdot N-0.5)\right)
$$
$$
C=\max\left(0,\frac{\sum_iw_iC_i}{\sum_iw_i}\right)
$$

相对深度差达到 5%，或者法线点积不超过 0.5，候选的主要权重便降为零，但仍保留 $10^{-4}$ 下限。因此它是强烈抑制跨表面混合，不能表述成绝对禁止所有跨边缘贡献。

每个计算线程处理对应的四个全分辨率像素，按各自的深度与方向重算权重。将混合系数设为 1 时，新结果直接覆盖已有输出。延迟照明随后读取这张全分辨率纹理，把环境光与表面颜色结合。

<span id="screen-diffusion"></span>

### 特定材质的屏幕扩散

屏幕空间扩散只处理带有扩散类别的像素。先用分类图选择扩散轮廓，再根据相邻表面之间的距离分配权重。脸颊上的大面积明暗过渡还要由[脸部距离场](#face)单独控制。

#### 按材质选择扩散轮廓

程序先读取一个材质字节的高四位，零值直接返回零贡献，非零值选择对应的 RGB 扩散参数。它还读取深度、打包照明、半分辨率候选数据、较粗的区域信息和蓝噪声。扩散规模因此由材质、深度和当前采样档共同控制。

邻域位置来自预存采样分布，蓝噪声与帧状态共同旋转采样方向。候选同时满足区域与有效性条件才被接受，距离用于计算不同颜色通道的权重。将每通道的有效衰减系数记为 $s_j$、候选距离为 $d$，其中一组权重可整理为

$$
w_j(d)\propto\frac{2^{-s_jd}+2^{-3s_jd}}{d}
$$

RGB 分别累加加权照明、分别除以权重和。没有有效邻居时退回中心值。之后继续与中心照明组合，乘材质颜色相关的调制，再以加法混合进入 HDR。它依赖表面分类与三维距离，不能用一次全图高斯模糊代替。

<span id="environment-occlusion"></span><span id="场景局部遮蔽"></span>

### 哪一层遮蔽让木偶身边变暗

遮蔽纹理保存的是开放度。白色表示光线可以通过，值越小，表面越暗。屏幕采样、形状代理与局部体积共同影响标量开放度，距离场另外提供开放方向，供空间照明使用。

| 路径 | 输入与输出 | 用途 |
|---|---|---|
| 18 点屏幕采样 | 深度与法线 → 标量开放度 | 估算可见表面附近的遮挡，强度为零时返回 1 |
| 形状代理遮蔽 | 局部变换、分块列表和查找表 → 标量开放度 | 近似头发、衣领和身体之间的遮挡 |
| 局部遮蔽体 | 预存的三维方向与强度 → 标量开放度 | 只在体积覆盖范围内进一步衰减光照 |
| 距离场查询 | 三维几何距离 → 开放程度和开放方向 | 进入之后的空间照明，不是前述标量目标的另一个颜色通道 |

<figure class="rendering-diagram"><a href="/images/rendering-analysis/genshin/occlusion-paths.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/genshin/occlusion-paths.svg" alt="标量遮蔽和距离场开放方向的两条路径" loading="lazy" width="1120" height="680"></a><figcaption>局部遮蔽的计算顺序 · 点击查看大图</figcaption></figure>

<span id="screen-ao-status"></span>

#### 屏幕采样怎样转换成开放度

这条路径先恢复观察空间位置，并将表面法线转到相同空间。噪声决定方向旋转和采样间隔，随后遍历 18 个预存方向，逐步向外扩展取样半径。

每个深度样本恢复为观察空间位置，形成相对向量 $\Delta P_i$。遮挡候选使用

$$
o_i=\operatorname{saturate}\left(N\cdot\frac{\Delta P_i}{\lVert\Delta P_i\rVert}-0.075\right)
\operatorname{saturate}\left(1+\frac{\lVert\Delta P_i\rVert^2}{c z^2}\right)
$$

距离系数取 $c\approx-0.0325521$，让远处样本的权重降低。强度参数 $s$ 控制最终开放度 $A=\max(A_{min},1+s\sum_i o_i/18)$。**当 $s=0$、$A_{min}=0$ 时，输出为 1。** 此时屏幕采样不会压暗画面，后续仍可以把形状代理和局部体积的开放度乘进来。

<span id="proxy-occlusion"></span>

#### 人物附近的暗部来自另一组形状代理

后面的计算使用 64 字节的局部变换记录表示遮蔽代理。先把屏幕按 8×8 个半分辨率像素分块，形成 215×90 个格子，利用分级深度和局部范围筛选每格需要检查的代理，每格最多保留 32 个索引。

逐像素计算只遍历自己的列表。深度恢复表面位置，法线结合光方向形成查询方向，两者再转到代理局部空间。设局部位置为 $p$、归一化查询方向为 $n$

$$
d=\lVert p\rVert,\quad
\mu=n\cdot\frac{-p}{d},\quad r=\frac{0.5}{d}
$$

程序以 $(\mu,r)$ 读取一张 128×64 查找表的 alpha，得到 $Q$。这里的 0.5 是代理局部尺度，局部变换含有缩放时，世界中的影响形状也会随之改变，不能把它当成半径固定为半米的球。

$$
f=\max\left(0,1-\frac{d^2}{56.25}\right)^2,
\qquad A_i=1+f[(1-r^2)Q-1]
$$
$$
A_{out}=A_{in}\prod_i A_i
$$

远离代理后 $f$ 回到零，对应因子回到一。分块列表筛选出附近的代理，查找表和距离衰减决定实际贡献。计算时只需查询代理形状，省去了沿屏幕深度的多点搜索。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/ao-compute.png"><img src="/images/rendering-analysis/genshin/ao-compute.png" alt="形状代理处理后的半分辨率开放度，灰度范围 0—1。" loading="lazy" width="1200" height="502"></a><figcaption>形状代理处理后的半分辨率开放度，灰度范围 0—1。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/ao-normal-final.png"><img src="/images/rendering-analysis/genshin/ao-normal-final.png" alt="叠加形状代理遮蔽后的角色。" loading="lazy" width="700" height="1135"></a><figcaption>叠加形状代理遮蔽后的角色。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/ao-without-proxy-final.png"><img src="/images/rendering-analysis/genshin/ao-without-proxy-final.png" alt="关闭形状代理，保留其他遮蔽项。" loading="lazy" width="700" height="1135"></a><figcaption>关闭形状代理，保留其他遮蔽项。</figcaption></figure>
</div>

第一张图显示代理计算后的开放度。对比后两张图时，注意头发与脸颊、脖颈与衣领之间的交界。代理把这些区域的开放度压低，让相邻部件之间出现较柔和的暗部。

#### 小型三维遮蔽体保存方向与强度

后面两次局部绘制读取 16×16×16 和 16×16×8 的三维纹理。位置先沿表面法线偏移，再转到局部盒中，盒外片元丢弃，纹理 RGB 解码为方向，alpha 提供强度相关数据。查询还使用表面法线，故该体积并非只有一个与朝向无关的暗度。

在 alpha 非零的样本处，将体积强度记为 $a$，恢复的方向为 $D$，则本组参数对应

$$
F=1-0.3a\operatorname{saturate}\left(\frac12+\frac{N\cdot D}{2a}\right)
$$

局部坐标最大绝对分量记为 $m$，边缘权重为 $e=1-\operatorname{saturate}(2.5-5m)$，最终输出 $\operatorname{lerp}(F,1,e)$。靠近盒边缘时逐渐回到一，再以乘法合并到已有遮蔽，避免在盒边界出现突然的暗边。

局部体积只影响落入其范围的表面，形状代理的影响范围随角色部件移动。两者都可以直接乘进标量开放度。下面的距离场还要为环境光提供方向。

<span id="distance-field-occlusion"></span>

#### 哪个方向能接收到更多环境光

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/distance-visibility.png"><img src="/images/rendering-analysis/genshin/distance-visibility.png" alt="距离场开放程度，白色更开放，暗部表示受到局部几何限制。" loading="lazy" width="1200" height="502"></a><figcaption>距离场开放程度，白色更开放，暗部表示受到局部几何限制。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/distance-bent-normal.png"><img src="/images/rendering-analysis/genshin/distance-bent-normal.png" alt="开放方向的 RGB 编码，用于后续环境查询，不是光照颜色。" loading="lazy" width="1200" height="502"></a><figcaption>开放方向的 RGB 编码，用于后续环境查询，不是光照颜色。</figcaption></figure>
</div>

两图来自同一个 860×360 结果，alpha 是开放程度，白色接近无遮挡，变暗表示较少环境方向可见，RGB 为编码后的开放方向。方向图的颜色不表示照明色，也不能当作普通材质法线贴回模型。输出会进入后续空间照明查询。

开放程度回答“还剩多少环境”，开放方向回答“剩余环境更偏向哪里”。例如表面一侧紧贴墙体，正上方与另一侧可能更开放，把结果压成一个标量会丢掉这种方向差别。

#### 六层距离场覆盖不同空间尺度

距离场保存在 128×128×780 的单通道三维纹理中。程序使用六组中心与范围，当前半范围依次为 16、32、64、128、256、512 个场景单位，沿纹理深度打包不同覆盖层，并在层间保留边界采样空间。

像素先由对应的深度和法线恢复表面位置，再选择能够容纳当前位置及查询半径的最细覆盖层。当前只对视深小于 600 的表面执行这组查询，搜索半径为

$$
R=\max(1,0.125z)
$$

$z$ 为该路径恢复的线性视深。半径随深度变化，使远处表面使用更大的空间范围。它不是把一个固定屏幕像素半径直接投到三维世界。

将所选层半范围记为 $E$，基准单元尺度为 $h=2E/128$。纹理采样值 $s$ 解码成有符号距离

$$
d=(8s-4)h
$$

这说明纹理中的灰度表示邻近几何距离。它本身既不保存物体颜色，也不直接保存最终遮蔽。

#### 六个方向分别最多走五步

程序由表面方向建立局部正交基，将预存的六个半球方向转到表面附近。每个方向从一个基准单元尺度开始，最多采样五次。一旦走到查询半径就停止。

第 $i$ 个方向的开放权重初始为一。在行进距离 $t$ 处取得距离场值 $d$ 后，用以下约束更新

$$
v_i\leftarrow\min\left(v_i,
\max\left[
\operatorname{saturate}\left(\frac{d}{0.497493744t}\right),
\min\left(1,0.6\left(\frac{d+t}{R}\right)^2\right)
\right]\right)
$$

第一项比较到几何的距离与随行进长度扩张的查询尺度。第二项为较远位置提供距离相关限制。接着按 $\max(d,h/4)$ 前进，既利用距离场跳过空旷区，也保留最小步长，避免贴近表面时停止推进。

全部方向完成后，标量与方向分别整理为

$$
A=\frac16\sum_{i=1}^{6}v_i,\qquad
B=\operatorname{normalize}\left(\sum_{i=1}^{6}v_i\hat d_i\right)
$$

权重过小时，方向退回原表面方向。接近覆盖层边缘时，还会在相邻较粗层重复查询并混合，减轻空间层切换造成的突变。最后把 $B$ 编码为 $0.5B+0.5$ 写入 RGB，把 $A$ 写入 alpha。

开放度决定有多少光能抵达表面，开放方向则决定从哪里查询环境光。即便两个像素的开放度相同，只要周围几何留出的方向不同，得到的环境色也可能不同。

<span id="sky-layers"></span><span id="天空背景与分层颜色"></span>

## 天空、雾与天气

### 天空背景的三层颜色

看远处屋顶上方。主体照明结束后，先画大气背景，再叠加星空与银河纹理，最后调整天空色。三层使用的混合因子不同。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/sky-before.png"><img src="/images/rendering-analysis/genshin/sky-before.png" alt="天空绘制区间之前，建筑之间的背景仍缺少星点与分层颜色。" loading="lazy" width="1200" height="502"></a><figcaption>天空绘制区间之前，建筑之间的背景仍缺少星点与分层颜色。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/sky-after.png"><img src="/images/rendering-analysis/genshin/sky-after.png" alt="天空绘制区间之后，拱桥上方等背景区域出现星点与颜色变化。" loading="lazy" width="1200" height="502"></a><figcaption>天空绘制区间之后，拱桥上方等背景区域出现星点与颜色变化。</figcaption></figure>
</div>

三层天空依次混合，填入远处的背景。两图采用相同的 0 到 1 HDR 预览范围，便于观察天际线与云层的颜色变化。

| 层 | 当前读取的内容 | 颜色组合方式 |
|---|---|---|
| 大气背景 | 环境噪声、星色调色板、天空渐变 | 写入该绘制覆盖范围内的背景颜色 |
| 星云／银河相关层 | 噪声、遮罩、云状图案与星点输入 | 源颜色乘已有颜色后，再与已有颜色相加 |
| 天空染色层 | 曝光与天空色彩图案，部分变体另读方向扰动 | 采用源 alpha 与一减源 alpha 混合 |

第二条混合可以写为 $C_{new}=C_{old}(1+C_{layer})$，第三条则是 $C_{new}=\alpha C_{layer}+(1-\alpha)C_{old}$。前者会放大原有亮度，后者按覆盖率在两种颜色之间插值。

<span id="fog"></span>

### 雾与空间层次

雪城里有些远景几乎一样清晰，雾的颜色却有冷暖之分。把 160 × 68 × 128 的体积纹理拆开看，透射率控制远处物体还剩多少对比，沿视线累积的散射则决定多出什么颜色。

<figure class="rendering-diagram"><a href="/images/rendering-analysis/genshin/fog-volume-flow.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/genshin/fog-volume-flow.svg" alt="雪城体积雾，从局部状态到表面合成" loading="lazy" width="1120" height="836"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

#### 先分清介质、光照和累积结果

| 数据 | 当前格式与尺寸 | 保存的含义 |
|---|---|---|
| 介质系数 | RGBA16F，160×68×128 | 两项指数衰减系数，以及第二项随距离变化的控制 |
| 两组局部光照 | 各为 R11G11B10F，160×68×128 | 参加后续积分的两份颜色输入 |
| 上一次体积状态 | 与前三份数据对应 | 在旧视锥中查询的介质与光照 |
| 累积体积 | RGBA16F，160×68×128 | RGB 为从近处积累到当前深度的颜色，alpha 为透射率 |

前两项描述一个体素的介质和光照。最后一项从相机开始累积，已经包含沿途经过的其他体素。

#### 近处均匀，远处按指数分层

深度并非均匀切成 128 份。前 16 段以 0.3125 个场景单位为间距，覆盖到深度 5。后 112 段按指数分布延伸到 500。令段边界 $j=1,\ldots,128$，$d_0=0$

$$
d_j=\begin{cases}
0.3125j,&j\le16,\\
5\cdot100^{(j-16)/112},&j>16.
\end{cases}
$$

因此近处的深度层较密，远处一层能覆盖更大的范围。下图的 5、50 和 500 均表示视深，单位沿用着色器的场景坐标。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/fog-near-colour.png"><img src="/images/rendering-analysis/genshin/fog-near-colour.png" alt="累积到视深约 5 的空气颜色，HDR 预览范围 0—0.1。" loading="lazy" width="960" height="408"></a><figcaption>累积到视深约 5 的空气颜色，HDR 预览范围 0—0.1。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/fog-middle-colour.png"><img src="/images/rendering-analysis/genshin/fog-middle-colour.png" alt="累积到视深约 50 的空气颜色，相同预览范围。" loading="lazy" width="960" height="408"></a><figcaption>累积到视深约 50 的空气颜色，相同预览范围。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/fog-far-colour.png"><img src="/images/rendering-analysis/genshin/fog-far-colour.png" alt="累积到视深约 500 的空气颜色，相同预览范围。" loading="lazy" width="960" height="408"></a><figcaption>累积到视深约 500 的空气颜色，相同预览范围。</figcaption></figure>
</div>

三张图分别显示累积到视深约 5、50、500 时的 RGB，均用零到 0.1 的 HDR 范围预览。近处颜色较弱，深度增加后可见更强的暖色局部分布，超过预览范围的亮部会截亮。它们是体积平面的累积数据，没有用场景几何轮廓裁出最终可见区。

#### 体积历史重投影与无效位置修复

局部更新读取灯光数据、阴影、噪声及旧体积。每个当前体素的位置转换到旧相机，再按同样的深度分层规则计算旧体积坐标。当前历史使用开关为一。对进入完整更新、且旧坐标落在允许范围内的体素，介质与两份光照分别执行

$$
X_{new}=0.95X_{old}+0.05X_{current}
$$

这条平滑发生在沿线积分之前，稳定的是局部介质与光照。另有复用已有光照的分支，并非所有体素都在每次调用里重新计算同样多的工作。

无法采用有效历史的完整更新位置还会进入修复列表。随后两个独立阶段先对列表中体素收集 3×3×3 的 27 个邻居平均值，再把结果写回。边界坐标先夹在有效范围内。只修复列表中的位置，不是无条件模糊整份体积。先收集再写回，也避免某个体素读到同一次处理中刚被改写的邻居。

#### 一条视线里，同时累积两项散射与透射

积分按每个视锥 XY 位置从近到远遍历全部 128 层。令段长 $\Delta_j=d_j-d_{j-1}$，视线斜率长度因子为 $q=\sqrt{1+q_x^2+q_y^2}$，段中点的相机距离估计为

$$
r_j=q\left(d_j-\frac{\Delta_j}{2}\right),\qquad
f_j=\operatorname{saturate}(10-0.02r_j)
$$

距离不超过 450 时，$f_j=1$，450 到 500 之间逐渐淡出，之后为零。有效段长是 $\delta_j=\Delta_j f_j s$，当前缩放 $s=1$。实际程序只用 $q$ 参与中点距离和远处淡出，没有额外把整个 $\Delta_j$ 乘上 $q$，公式在这里保留这一区别。

把介质四个通道记为 $(k_0,k_1,g_0,g_1)$，两份局部光照记为 $I_0,I_1$，则

$$
t_0=2^{k_0\delta_j},\qquad
t_1=2^{k_1\operatorname{saturate}(r_jg_0+g_1)\delta_j}
$$
$$
L_{j}=L_{j-1}+T_{j-1}\left[(1-t_0)I_0+(1-t_1)I_1\right]
$$
$$
T_j=T_{j-1}t_0t_1
$$

初始 $L_0=0,T_0=1$。把前两个通道的系数设为非正值，使指数形成衰减。它们是编码后的计算系数，不直接当作未经换算的物理密度。两组颜色共同参加累积，第二项另受随距离变化的门控。

每走完一段，就写下该段末尾的 $(L_j/\pi,T_j)$。颜色除以 $\pi$ 来自当前参数 4 与程序中的 $1/(4\pi)$。不能脱离参数把这一倍率概括成所有设置都固定不变。当前积分遍历全部深度层，没有根据 $T$ 很小提前退出。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/fog-far-transmittance.png"><img src="/images/rendering-analysis/genshin/fog-far-transmittance.png" alt="最远层透射率，按 0—1 灰度显示，亮处保留更多背景。" loading="lazy" width="960" height="408"></a><figcaption>最远层透射率，按 0—1 灰度显示，亮处保留更多背景。</figcaption></figure>
</div>

近处的透射率接近 1，空气对背景颜色的衰减很小。即使同一深度上的透射率几乎一致，散射光也可能随照明方向和局部阴影变化，使不同位置的雾呈现不同颜色。

#### 表面按自己的深度接入雾

后续全屏空气合成先从场景深度恢复距离，计算距离／高度相关的空气项，再读取累积体积。若前者为 $(L_h,T_h)$，体积取样为 $(L_v,T_v)$，核心组合是

$$
L=L_v+T_vL_h,\qquad T=T_vT_h
$$

合成程序还读取较粗的附加光照及深度，以深度相关权重恢复该颜色输入，最后加入量化抖动。当前末尾可选颜色模式未开启。RGB 混合采用“源一、背景乘源 alpha”，其中输出 alpha 保存组合透射率

$$
C_{out}=L+T\,C_{scene}
$$

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/fog-composite-before.png"><img src="/images/rendering-analysis/genshin/fog-composite-before.png" alt="全屏空气合成之前，HDR 预览范围 0—1。" loading="lazy" width="1200" height="502"></a><figcaption>全屏空气合成之前，HDR 预览范围 0—1。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/fog-composite-after.png"><img src="/images/rendering-analysis/genshin/fog-composite-after.png" alt="全屏空气合成之后，相同预览范围。" loading="lazy" width="1200" height="502"></a><figcaption>全屏空气合成之后，相同预览范围。</figcaption></figure>
</div>

比较合成前后的远处建筑。距离和高度决定基础雾量，体积积分补充沿途的局部光照，再加上额外的空气颜色。远处物体透过的表面光较少，因而更接近雾的颜色。

雪风和云片还会在各自的深度读取这份体积。这样，即使它们在同一屏幕位置重叠，也能按各自到相机的距离混入不同的雾色。

<span id="weather-particles"></span>

### 天气、云片与晚期粒子层次

画面右侧街道的部分亮纹出现得很晚。把雪风、烟雾、云片、蒸汽和发光面片绘制前后的颜色放在一起，可以看出哪些细节是在主体照明之后加上的。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/weather-before.png"><img src="/images/rendering-analysis/genshin/weather-before.png" alt="晚期天气与粒子区间之前。" loading="lazy" width="1200" height="502"></a><figcaption>晚期天气与粒子区间之前。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/weather-after.png"><img src="/images/rendering-analysis/genshin/weather-after.png" alt="该区间之后，街道附近加入暖色亮部与细碎覆盖。" loading="lazy" width="1200" height="502"></a><figcaption>该区间之后，街道附近加入暖色亮部与细碎覆盖。</figcaption></figure>
</div>

两图都使用 0 到 1 的 HDR 预览范围。观察右侧街道，天气面片与粒子叠加后，街灯附近多了暖色亮部和细碎的雪点。

#### 形状、空间关系和颜色各有输入

当前雪风路径同时读取形状遮罩、风噪声、烟雾噪声、场景深度、曝光以及环境／雾相关结果。云片还读取多层云色、云片纹理和云影输入。其他粒子分别使用移动 UV、冰晶图案或溶解遮罩。纹理决定覆盖的细节，深度与空间输入把效果联系到已有场景，混合状态决定颜色怎样进入 HDR。

雪风、云片与暴风雪使用源 alpha／一减源 alpha 的 RGB 混合，并同时写颜色及附加效果目标。附加目标随后仍会被其他阶段使用，不能把所有目标都当成一张透明背景图。

#### 已有绘制不代表每种天气都很强

天气效果可以按尺度拆分。用空间网格限制大范围的遮挡，用朝向相机的面片表现云层和雪风，用 GPU 粒子表现近处独立移动的雪花。让粒子接近场景深度时逐渐淡出，可以减轻它与墙面的硬交界。

<span id="character-environment"></span><span id="角色与场景一致的环境受光"></span>

<span id="角色环境颜色与阴影分别取样分别更新"></span>

## 木偶的环境光和材质

### 环境反馈何时写入木偶的材质

木偶的顶点着色器从一行纹理中读取周围的颜色和阴影。等场景的材质和阴影绘制完成，再对一组世界坐标重新采样，把结果写回缓存，供后续绘制使用。

#### 70 列里存的是不同任务

采样表的大小为 70 × 5，前 10 列保存环境颜色样本，后 60 列保存阴影样本，每列各有五个空间取样位置。汇总结果为 70×1，保持相同分区。

| 区域 | 样本怎样取得 | 怎样判断有效 |
|---|---|---|
| 环境颜色 | 把世界位置投影到主视图，读取材质色和类别 | 排除特定材质类别及无效位置 |
| 阴影 | 选择阴影覆盖层，投影到光源视角做深度比较 | 使用采样点自身的控制量 |

一列对应一项采样任务。给角色实例分配对应的列号，顶点着色器就能从纹理中读出该实例的环境色和阴影。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/environment-samples.png"><img src="/images/rendering-analysis/genshin/environment-samples.png" alt="五个样本逐列排列的中间结果" loading="lazy" width="980" height="70"></a><figcaption>五个样本逐列排列的中间结果</figcaption></figure>
<figure class="rendering-strip"><a href="/images/rendering-analysis/genshin/environment-feedback.png"><img src="/images/rendering-analysis/genshin/environment-feedback.png" alt="压缩为一行的环境反馈" loading="lazy" width="980" height="14"></a><figcaption>70×1 的环境反馈，仅为看清各列而纵向放大，颜色未逐列归一化。</figcaption></figure>
</div>

这是两份小纹理的实际显示，颜色区和阴影区共用排列。阴影区域主要保存标量，因此直接显示为 RGB 时会呈红色或暗色。它不是周围环境的全景照片。

#### 颜色更新是有条件的指数平滑

有效颜色样本取均值 $C_s$，已有结果为 $C_o$，按下式更新

$$
C_{\text{new}}=0.9C_o+0.1C_s
$$

若没有有效样本，就保留旧结果。对固定的新输入，旧差异每次保留 90%，即经过 $n$ 次更新后残留 $0.9^n$。约 7 次更新消除一半旧差异，约 22 次消除九成。这是从实际系数推导的响应，不是额外测量的秒数。

类别筛选会排除若干角色表面，避免把这些像素纳入周围环境颜色的平均值。

#### 阴影反馈是另一种状态积分

颜色只要记住上次的均值。阴影还要记住变化趋势，特定开关还可以直接覆盖状态。即使新一轮采样回到中间值，上一轮留下的偏差也能让阴影继续变化。

<figure class="rendering-diagram"><a href="/images/rendering-analysis/genshin/environment-feedback-flow.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/genshin/environment-feedback-flow.svg" alt="角色环境反馈示意，颜色和阴影在小纹理中分区，先读取旧结果，再采样更新" loading="lazy" width="1000" height="1090"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*资源布局和依赖关系示意。每列对应一个任务槽，并未把槽数解释为角色数量，跨帧读取的连接用虚线表示。*

设五个候选中有效性大于 0.001 的阴影样本均值为 $\bar{o}$，最后一个有效样本的控制量为 $c$。输入样本保存的是 $1-\text{阴影通过率}$，因此先前的比较通过率和这里的遮挡量方向相反。驱动量为

$$
\delta=c(\bar{o}-0.5)
$$

已有状态的两分量记为 $(a,b)$，把第二分量还原为以零为中心的状态 $v=b-0.5$

$$
g(v)=(1.001-|v|)^{10}+0.01,\qquad
v'=v+\delta g(v)
$$
$$
a'=\operatorname{saturate}(a+v'),\qquad
b'=\operatorname{saturate}(v'+0.5)
$$

第一分量保存主要结果，第二分量保存会继续推动结果变化的偏差。假设 $a=0.5,b=0.5,\delta=0.1$，则 $v=0$、增益约为 1.020，得到 $v'\approx0.102$，两分量都约为 0.602。这是公式算例，用来说明驱动先改变偏差，再由偏差推进主结果。

若下一轮驱动量回到零，保留下来的偏差仍会推动主结果变化。

边界限制同样影响后续响应。第二分量保存时夹到零到一，下一次恢复的 $v$ 因而在 $[-0.5,0.5]$ 内。第一分量也独立夹取。控制量大于 999 时另走强制覆盖分支，两分量直接写驱动量的饱和值，绕过上述常规更新。这个大值在此处扮演模式控制，不能解释成一个普通的阴影强度。

#### 世界采样点怎样接到可见材质

环境颜色侧先把世界采样点乘以当前视图投影，再用齐次除法和屏幕映射得到材质图坐标。取得的值来自场景材质颜色与类别，尚未包含最后的色调映射、泛光与界面。它提供的是参与角色配色的环境输入，并非周围真实入射辐亮度的完整积分。

有效样本的 alpha 在这里用于判定是否纳入统计，通过筛选后按样本个数求均值。它不是把所有样本按 alpha 做普通透明混合。颜色区与阴影区又有不同的投影来源，前者去主相机材质图，后者去选定的阴影覆盖层。即使两个区域最终挤在同一张 70×5 纹理里，坐标和数值的含义都不能互换。

#### 谁读取旧结果，谁生成新结果

身体、脸、裙子与眼睛的相关顶点路径先读取已有环境结果。场景里的取样汇总随后执行。当前袜子代表顶点路径未读取该反馈，也不应该强行应用相同环境项。

角色先从缓存中读取环境色，然后再汇总新的空间采样。将读取和写入分开，可以让同一角色的不同部件共用一致的光照结果。

<span id="hair-shading"></span>

### 头发与腿部材质的高光、边缘色与闪点

在发束上移动的宽亮带和像针尖一样的小亮点来自两套计算。前者随光线、法线和视线的夹角变化。后者先在 UV 网格上生成点位，再按遮罩和相位挑出可见的点。这条绘制还覆盖了部分腿部衣料。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/hair-shading-geometry.png"><img src="/images/rendering-analysis/genshin/hair-shading-geometry.png" alt="发束和腿部衣料共用 Hair 材质。" loading="lazy" width="650" height="871"></a><figcaption>发束和腿部衣料共用 Hair 材质。</figcaption></figure>
</div>

黄色线框同时覆盖发束与腿部衣料。两处共用材质，着色器按区域读取不同的高光与边缘色参数。

#### 两条高光带有各自的宽度和强度

程序先给观察方向的竖直分量加偏移并归一化，再与主光方向相加、归一化，得到用于高光的半角方向 $H'$。当前观察方向偏移为 -0.06。记 $x=\max(N\cdot H',10^{-4})$，两条高光带分别按下式生成

$$
t=\operatorname{saturate}\left(\frac{\min(1,x^p)-0.5}{e-0.5}\right),\qquad
B=I\,t^2(3-2t)
$$

| 高光带 | 指数 $p$ | 过渡上界 $e$ | 强度 $I$ |
|---|---:|---:|---:|
| 第一条 | 6.4 | 0.844 | 0.099 |
| 第二条 | 5 | 0.773 | 0.399 |

两条带再分别乘对应颜色并参与材质组合。指数、阈值区间和颜色是独立控制，因此这条路径并非仅有一个宽度固定的 Blinn–Phong 高光。随后还有依赖 $N\cdot V$、材质区域与遮罩的边缘色处理。它改变表面颜色，与扩张几何得到的描边分别理解。

#### 闪点与高光来自不同输入

高光依赖表面方向、光向和视角，闪点先把材质 UV 切成格子，从整数格坐标构造两组随机值，再在格内生成圆斑并施加相位脉冲。当前基础闪点使用以下参数

| 参数 | 当前值与用途 |
|---|---|
| UV 网格倍率 | 100，决定材质空间中格子的密度 |
| 圆斑参数 | 0.03，进入与格内距离平方比较的量 |
| 时间倍率 | 0.25，进入闪点的正弦相位 |
| 相位选择参数 | 0.243，决定哪些随机点进入当前脉冲 |
| 强度倍率 | 1.5 |
| 相机相位距离 | 使用相机位置经 $(1.2,1.2,1)$ 缩放后的长度 |

第二组闪点还按法线纹理的 alpha 选择参数档。高值、中高值和中值档分别使用 500、350.1、120 的网格倍率，并有各自的时间倍率与颜色。更低档的附加强度初始化为零。这里描述的是程序中的选择规则，不代表每个被绘制的像素都落入同一档。

基础与附加闪点相加后，再乘法线纹理的蓝色遮罩。**法线纹理的 RG 负责方向，B 负责这条闪点遮罩，A 参与附加档位选择。** 将四个分量都当作普通法线数据，会漏掉真正控制闪点外观的部分。最后，闪点与区域漫反射、方向高光一起进入角色输出与后续分类照明。

<span id="face-effects"></span><span id="脸部明暗与表情"></span>

### 木偶脸上的阴影边界怎样移动

先观察刘海下面的眼白，再观察鼻梁两侧的明暗。前者取决于脸部几何有没有挡住眼睛，后者主要由脸部有符号距离场（SDF）贴图和局部光向决定。这两项可以分别验证。

<span id="face-vertex-visibility"></span>

<span id="脸部几何可见性标签在投影之前生效"></span>

#### UV 标签怎样改变脸部覆盖范围

投影之前，顶点着色器先检查附加 UV 中的标签。当前分支把 $UV_2.x>0.05$ 的顶点折叠到模型局部原点，再执行后续坐标变换。

2,520 个输入顶点中有 589 个满足条件。直接用原始位置预测裁剪坐标时，各分量的最大绝对误差约为 0.215。加入折叠规则后，误差降到约 $2.34\times10^{-7}$。

折叠会改变面片覆盖和深度。若漏掉这一步，即使虹膜颜色完全正确，也可能有额外的脸部面片遮住眼睛。

| 脸部材质选项 | 中性表情的设置 | 对几何和着色的影响 |
|---|---|---|
| UV 标签驱动的几何折叠 | 启用 | 改变部分眼区几何覆盖 |
| 风格化透视形变 | 关闭 | 使用相机投影确定五官比例 |
| 表情图集叠加 | 关闭 | 保留基础脸部图案 |
| 解析阴影平面 | 平面数设为零 | 跳过平面遮挡，按距离场计算面部明暗 |
| 主脸部 SDF | 执行 | 纹理阈值与局部光向共同形成明暗控制 |

<span id="face"></span>

<span id="木偶脸部从局部光方向到-sdf-明暗边界"></span>

#### 光向怎样决定 SDF 的比较阈值

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/face-base-colour.png"><img src="/images/rendering-analysis/genshin/face-base-colour.png" alt="脸部基础颜色" loading="lazy" width="768" height="768"></a><figcaption>脸部基础颜色</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/face-sdf-red.png"><img src="/images/rendering-analysis/genshin/face-sdf-red.png" alt="脸部 SDF 的红色通道" loading="lazy" width="768" height="768"></a><figcaption>脸部 SDF 的红色通道</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/face-sdf-alpha.png"><img src="/images/rendering-analysis/genshin/face-sdf-alpha.png" alt="同一 SDF 的 alpha 通道" loading="lazy" width="768" height="768"></a><figcaption>同一 SDF 的 alpha 通道</figcaption></figure>
</div>

左图是脸部底色，后两张灰度图分别给出明暗分界的阈值。光源移动时，比较用的方向项也跟着改变。

##### 先把光转到脸自己的坐标里

角色转头后，世界中的同一光方向相对脸部会改变。顶点处理先把光方向投影到模型局部轴，再分别在两个二维平面中归一化，得到传给像素阶段的方向项。

归一化分母保留 0.0001 的下限，避免光几乎垂直于某个平面时除以接近零的长度。这里的局部方向负责让明暗条件跟随脸部姿态，而不是直接用屏幕左右判断光从哪里来。

##### 红色与 alpha 接成两个阈值区间

读取 SDF 后，采样阈值 $s$ 为

$$
s=
\begin{cases}
(a+1)/2,&a>0.0001\\
r/2,&a\le0.0001
\end{cases}
$$

红色分量负责阈值的下半区，alpha 超过 0.0001 时改用上半区。

方向项 $l$ 则形成比较阈值

$$
q=\operatorname{clamp}(0.5-0.5l+\delta,q_{\min},q_{\max})
$$

取 $\delta=0$，比较阈值 $q$ 限制在 0.03 到 0.97 之间。

##### 阈值差怎样变成明暗权重

程序按边界陡度 $k$ 放大差值，再进行连续的 S 形转换

$$
d=(s-q)k,\qquad e=2^{-49.828922|d|}
$$
$$
w_{\text{lit}}=
\begin{cases}
1/(1+e),&d\ge0\\
e/(1+e),&d<0
\end{cases}
$$

边界陡度取 100，暗端与亮端分别是 0 和 1。这个变换在差值跨过零时由暗侧迅速进入亮侧，边界形状主要由阈值纹理设计，而不是完全由网格弧度决定。

对左右共用一张距离场的材质，可以根据光线来自哪一侧决定是否翻转横向 UV。木偶的主材质直接使用原始横向坐标。

##### 一次 SDF 查询的数值过程

<figure class="rendering-diagram"><a href="/images/rendering-analysis/genshin/face-sdf-flow.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/genshin/face-sdf-flow.svg" alt="脸部 SDF 示意，局部光方向生成比较阈值，纹理生成表面阈值，差值决定明暗" loading="lazy" width="1000" height="1050"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*曲线表示距离场值跨过阈值时，受光权重怎样从暗侧过渡到亮侧。*

固定脸上的一个采样点，假设 $r=0.6,a=0$，则 $s=0.3$。当 $l=0.4$ 时，$q=0.3$，两者相等，亮侧权重恰好是 0.5。把 $l$ 提高到 0.6，$q$ 就降到 0.2，这个点进入亮侧。整条边界的移动只需要改变比较阈值。

把 $s-q$ 记为 $\Delta$，亮侧权重由 10% 增加到 90% 所需的阈值宽度为

$$
\Delta_{10\%\rightarrow90\%}
=\frac{2\log_2 9}{49.828922\,k}
$$

当 $k=100$ 时，过渡宽度约为 0.00127。这个宽度以距离场阈值为单位。投影到屏幕上会占多少像素，还取决于距离场在表面上的梯度、纹理过滤、投影尺寸和抗锯齿方式。

##### 次级控制与最终颜色

当前另一个 SDF 分支使用其余分量，通过局部 UV 选择、缩放、偏移和周期映射形成额外控制。它不是把同一个阈值公式原样再执行一次。

最终脸部还结合阴影颜色、不同区域的高光参数与视角边缘项。因此上式得到的是明暗权重，不是完整脸部颜色。基础贴图、主分区、局部控制和后续照明一起解释了最终面部，而单张 SDF 灰图只展示其中一种输入。

<span id="expressions"></span>

<span id="表情图集与有序消隐"></span>

#### 表情叠加与可选消隐的实现

![木偶的表情图集，按区域存放眼睛和嘴部图案](/images/rendering-analysis/genshin/expression-atlas.png)

表情图集将眼睛、嘴部和脸颊图案分开存放。中性表情将叠加权重设为零，直接跳过图集计算。需要切换表情时，再按下面的方法选择图块。

##### 图集选择前仍有局部变换

在启用表情时，程序用表情索引和列数求出图集坐标，再把行序反转。单元格内的 UV 还可以做以下变换。

- 以纹理中心为基准平移、缩放或镜像。
- 根据左右区域选择不同局部参数。
- 用正弦和余弦构造二维旋转，角度可带时间变化。
- 限制局部 UV，再映射到图集单元。

可选的第二层表情样本按自身 alpha 与第一层混合，最终再以覆盖率进入脸部颜色。表情颜色如何接受阴影也由方向条件控制。因此恢复骨骼与形态变形之后，仍可能需要材质图集才能得到完整表情。

##### 消隐保留不透明深度行为

脸部程序还具有 4×4 有序抖动消隐。它根据屏幕像素位置从固定顺序表取阈值

~~~text
 1  13   4  16
 9   5  12   8
 3  15   2  14
11   7  10   6
~~~

当有效消隐量低于相应开启阈值时，程序根据消隐量与格内阈值的关系决定保留或丢弃像素。比例变化通过空间覆盖实现，仍遵循不透明材质的深度逻辑，而不是把整个人物颜色统一做透明混合。

<span id="eyes"></span><span id="眼睛的内部层次与高光"></span>

<span id="眼睛解析内部深度多层颜色与-matcap"></span>

### 木偶的齿轮、瞳孔和亮点为什么会错开

木偶的眼睛分成虹膜和前层高光。两组几何共用一套着色器，通过顶点颜色选择取色方式。转动镜头时，视线与虹膜平面的交点会变，前层亮点又沿另一套坐标取样，两者就会相对移动。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/figures/genshin-eye-before.png"><img src="/images/rendering-analysis/figures/genshin-eye-before.png" alt="眼睛材质写入之前" loading="lazy" width="520" height="460"></a><figcaption>脸部已写入，眼部绘制尚未开始</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/genshin-eye-after.png"><img src="/images/rendering-analysis/figures/genshin-eye-after.png" alt="写入之后，虹膜与眼内亮部" loading="lazy" width="520" height="460"></a><figcaption>虹膜与亮点写入后的材质颜色</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/genshin-face-final.png"><img src="/images/rendering-analysis/figures/genshin-face-final.png" alt="最终脸部外观" loading="lazy" width="520" height="460"></a><figcaption>显示转换与历史重建后的脸部</figcaption></figure>
</div>

第一张图显示脸部为眼睛留下的区域。第二张加入虹膜和亮点，第三张再叠加头发、照明和后处理。先让眼部几何通过深度测试，再计算图案的视差，才能让虹膜稳定地留在眼眶内。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/pupil-colour.png"><img src="/images/rendering-analysis/genshin/pupil-colour.png" alt="一层瞳孔颜色" loading="lazy" width="512" height="512"></a><figcaption>一层瞳孔颜色</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/pupil-matcap.png"><img src="/images/rendering-analysis/genshin/pupil-matcap.png" alt="视图法线查询的 MatCap 外观" loading="lazy" width="512" height="512"></a><figcaption>视图法线查询的 MatCap 外观</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/pupil-highlight.png"><img src="/images/rendering-analysis/genshin/pupil-highlight.png" alt="眼内亮点的独立输入" loading="lazy" width="512" height="512"></a><figcaption>眼内亮点的独立输入</figcaption></figure>
</div>

着色器先检查顶点色的红通道。大于 0.5 的部分走前层高光分支，其余部分计算虹膜。前层读取亮点遮罩的红通道，这组参数的阈值是 0.5。没有超过阈值就丢弃片元，露出后面的虹膜。若让这些空白区域写深度，即使贴图选对了，眼睛也会像被一层东西盖住。

#### 先求视线在虹膜里的落点

把视线 $V$ 投影到眼球表面的局部坐标系。法线 $N$ 与视线越接近垂直，穿过虹膜时的横向偏移越大。着色器据此决定搜索步数

$$
n=\left\lceil16-12|N\cdot V|\right\rceil
$$

正视时取 4 步，接近掠射角时最多取 16 步。

设 $p$ 为当前 UV，虹膜中心 $c=(0.5,0.5)$，半径 $R=0.5$。代入轮廓指数 2，内部高度可以写成

$$
h(p)=\min\left(1,\frac{\lVert p-c\rVert^2}{R^2}\right).
$$

从深度 1 开始沿视线前进，每步将深度减去 $1/n$，按视线斜率和视差幅度 0.3 更新 UV。检查当前深度与 $h(p)$ 的差值，第一次越过曲面时，用前后两步围住交点，再插值细化。这里的高度直接由半径算出，循环里无需逐步读取高度贴图。

#### 齿轮为何会动，却不会自己旋转

基础虹膜按交点取色。其上的三层图案各自根据视线斜率、覆盖率和视差系数偏移 UV，再按图案的 alpha 混入颜色。对这套木偶材质，齿轮层的旋转速度为零。镜头转动时，齿轮相对瞳孔滑动。只要观察方向不变，图案就会保持静止。

着色器还保留了其他混合模式。例如叠加模式包含以下颜色转换

$$
f(c)=((0.305306c+0.682171)c+0.012523)c
$$

本组参数使用普通混合。上式属于可选分支，不能套到每一层贴图上。

#### 眼球表面的亮部从哪里来

MatCap 是一张按观察空间方向查色的贴图。先把 UV 相对虹膜中心的位置换算成单位圆内的 $(x,y)$，再恢复球面的第三个分量

$$
z=\sqrt{\max(0,1-x^2-y^2)}
$$

把恢复出的方向与几何法线混合，当前混合强度为 0.3。变换到观察空间后，用横纵分量查询 MatCap。这一层随观察方向变亮的区域，和前层遮罩里的青色亮点可以独立变化。

<span id="eye-check"></span>

#### 眼部着色器怎样分配纹理槽

虹膜与高光共用八张专用贴图和一张白色占位图。按用途把采样分成底色、图案、渐变和遮罩四组，便于分别控制层间视差与颜色混合。

| 纹理槽 | 采样用途 |
|---|---|
| `t0`、`t4` | 亮点渐变和虹膜图案的混合渐变 |
| `t1`、`t2` | 虹膜底色、MatCap 与覆盖遮罩 |
| `t3` | 共用的 4 × 4 白图 |
| `t5` 至 `t7` | 齿轮等三层叠加图案 |
| `t8` | 前层亮点遮罩 |

[眼部贴图清单](#eye-textures)列出每张纹理的格式和用途。例如，MatCap 的 RGB 保存高光颜色，alpha 控制虹膜的覆盖范围。采样 sRGB 纹理时，硬件将 RGB 解码到线性空间，alpha 保持原值。把 alpha 也做同样的转换会改变虹膜边缘的混合权重。

#### 特写怎样保持五官比例

相机推近时，鼻尖比耳朵更靠近镜头，投影在画面上就会放大得更多。虹膜着色器还要用相机位置求视线，机位改变也会影响前层亮点与齿轮之间的相对位置。

要保持透视关系，可以固定相机位置，只缩小投影平面上的取景范围。设相机到眼部平面的距离为 $d$，垂直视野为 $\theta$，这一平面上可见的高度为

$$
H=2d\tan(\theta/2)
$$

网页「选角」使用 30° 的垂直视野，眼部深度约为 2.88 米，换算出的可见高度约为 1.54 米。面部特写把取景高度缩到三分之一，再把画面中心移到脸上。这样既能看清细节，也能让虹膜与高光继续使用原来的观察方向。

<span id="cloth-effects"></span>

### 衣料的明暗、双面外观与闪光

裙摆上的大块明暗跟着受光方向走，细小闪点的位置却先由衣料的 UV 决定。可以从同一张控制图的两个通道分开追踪它们。

<span id="cloth"></span>

<span id="裙装控制分区细节法线与明暗渐变"></span>

#### 衣料的分区、细节法线与明暗渐变

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/cloth-base-colour.png"><img src="/images/rendering-analysis/genshin/cloth-base-colour.png" alt="裙装路径的基础颜色" loading="lazy" width="768" height="768"></a><figcaption>裙装路径的基础颜色</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/cloth-control-alpha.png"><img src="/images/rendering-analysis/genshin/cloth-control-alpha.png" alt="材质控制图的 alpha 分区" loading="lazy" width="768" height="768"></a><figcaption>材质控制图的 alpha 分区</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/cloth-detail-normal.png"><img src="/images/rendering-analysis/genshin/cloth-detail-normal.png" alt="独立衣料细节输入" loading="lazy" width="512" height="512"></a><figcaption>独立衣料细节输入</figcaption></figure>
</div>

底色图定位衣片与装饰，控制图划分参数区，细节图提供局部法线。

![裙装不同材质区域在最终画面中的位置](/images/rendering-analysis/figures/genshin-cloth-final.png)

##### 一个网格可以对应多组材质参数

控制图 alpha 通过 0.2、0.4、0.6、0.8 等阈值分成多个区间，再选择对应参数组。这使同一衣片网格内的区域拥有不同阴影色、高光或细节强度，而不必仅靠最终颜色区分材质。

当前基础法线、细节法线、金属响应和明暗渐变共同参与。控制图分区决定“选哪一组”，法线与光向决定“当前如何受光”，两者不能混为同一个遮罩。

##### 用屏幕导数建立局部方向

裙装程序从位置和 UV 的屏幕导数建立局部切线关系。细节纹理的两个横向分量被映射到正负区间，纵向分量按平方根关系重建，再与基础法线组合。

某些细节路径受材质区域标记限制，所以不能把衣料微法线无条件施加到整个身体。这种处理允许局部织物保持自己的受光细节，同时沿用角色共用的几何与输出目标。

##### 明暗不是直接把点积当亮度

光照点积先经过重映射

$$
u_L=0.4975(N\cdot L)+0.5
$$

再与控制图和顶点数据结合，决定明暗分区与渐变查询。阴影渐变本身是实际的颜色资源

![裙装路径使用的阴影渐变纹理](/images/rendering-analysis/genshin/cloth-shadow-ramp.png)

横向位置对应受光程度，纵向各行保存不同区域的配色。先用材质分区选行，再用受光值决定横坐标，便能让不同衣料在相同光照下呈现不同的暗部颜色。

##### 控制图 G 怎样变成明暗分界

衣料控制图中的绿色分量 $g$ 先经过带符号平方重映射

$$
o=2(g-0.5)|g-0.5|+0.5
$$

开启顶点遮蔽时，再乘以顶点颜色的 R 通道。公式中的系数 2 来自两个相同平方项的和，省略它会改变整条过渡曲线。

例如 $g=0.25,0.5,0.75$ 分别得到 $o=0.375,0.5,0.625$。曲线把中间一段压向 0.5，同时保留两端。这份遮蔽控制来自衣料贴图。

令前文的半兰伯特值为 $h=0.4975N\cdot L+0.5$，组合量为

$$
c=(o+h)/2
$$

当 $o<0.05$ 时强制进入暗侧，$o>0.95$ 时强制进入亮侧。其余位置与阈值 $\tau$ 比较。暗侧的深度量为

$$
d_s=\frac{\tau-c}{\tau},\qquad
f_{lit}=1-\min\left(\frac{d_s}{w},1\right)
$$

亮侧直接取 $f_{lit}=1$。若开启顶点过渡控制，$w$ 还乘 $\max(2V_g,0.01)$。裙装材质的 ILM 与顶点遮蔽开关均开启，$\tau=0.5$、$w=0.5$，未用顶点 G 再调节过渡宽度。其中$d_s$ 描述跨入暗侧多深，$f_{lit}$ 描述渐变如何过渡。后面的金属分支还会使用前者，不能只保存最后的渐变坐标。

##### 双面裙装不只是翻转一个法线

当前第一组裙装的背面备用 UV 开关为一。正面读取主 UV，背面可读取另一组 UV，同时几何法线按正反面翻转。材质再用世界位置与所选 UV 的屏幕导数构造局部切线方向。

控制图 alpha 的区间还决定哪些区域能接入衣料微法线。细节区域为 $0.2\le\alpha<0.4$，并额外要求控制图 B 不大于约 0.95。细节图的 R、G 恢复横向法线，alpha 则独立提供细节遮罩。

满足条件时，程序将恢复并归一化的细节世界法线加到基础世界法线上，再归一化。其他区域保留基础法线。

背面还有独立的全暗侧选择。关闭背面受光时，明暗控制直接取暗侧的值。这样，同一片薄裙装的内外侧同时具有坐标、方向和受光上的差别。

##### 区域编码不是五等分后的顺序索引

当前这件裙装的 alpha 区间和参数组对应如下。每组另有开关，关闭时沿用之前的选择。

| 控制图 alpha | 可选参数组 |
|---|---|
| $[0,0.2)$ | 默认组 |
| $[0.2,0.4)$ | 第四组 |
| $[0.4,0.6)$ | 第三组 |
| $[0.6,0.8)$ | 第五组 |
| $[0.8,1]$ | 第二组 |

例如 alpha 为 0.3 时应尝试第四组。直接用区间序号当数组下标会选到另一套参数。

<span id="dress-sparkle"></span>

<span id="衣料闪光两个随机点簇相机相位与区域遮罩"></span>

#### 裙摆的随机闪点如何随相机变化

裙装的闪光有独立的程序化生成过程。它首先在材质 UV 上建立网格，每个格子生成两组稳定随机数，再按圆斑形状和时间相位决定哪些点发亮。最后才进入颜色与遮罩组合。

<figure class="rendering-diagram"><a href="/images/rendering-analysis/genshin/dress-sparkle-flow.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/genshin/dress-sparkle-flow.svg" alt="裙装闪光的数据流示意，格子随机位置、空间圆斑、相位脉冲与材质遮罩。" loading="lazy" width="1120" height="690"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

##### 格子坐标保持随机图案稳定

$$
u_g=k_g u,\qquad i=\lfloor u_g\rfloor,\qquad f=\operatorname{frac}(u_g)
$$

随机函数分别以重复排列的 $i$ 和 $i+0.5$ 为种子。种子先乘约 0.0973、0.103、0.1031 等不同系数取小数，再混合分量点积和乘法，生成四个零到一的数。前三个控制颜色和圆斑位置／尺度，第四个控制脉冲相位及开启条件。

随机数依赖整数格子坐标，同一格内部不会因为 UV 的细小变化而重新生成一套点位。局部坐标 $f$ 则负责在这个固定图案内移动采样。

##### 圆斑的半径参数作用于距离平方

随机中心为 $c$，第三个随机量为 $r_z$，尺度为 $k_r$

$$
\rho=k_r(r_z+0.5),\qquad
D=\operatorname{saturate}
\frac{\rho-\|f-c\|^2}{\rho+10^{-5}}
$$

第一组中心额外偏移 0.5，第二组不偏移。这里 $\rho$ 与距离平方比较，所以圆斑支撑半径约为 $\sqrt{\rho}$，而不是直接等于 $\rho$。把它作为普通线性半径使用，会明显改变亮点大小。

##### 相机与时间共同改变脉冲

设第四个随机量为 $r_w$，活动相位宽度为 $a$，经过缩放的相机位置长度为 $d_c$，帧相位为 $t$

$$
P=\max\left(0,\sin\left[2\pi\left(\frac{1-r_w}{a}+d_c\right)+t\,k_t\right]\right)
\;\mathbf1_{r_w\ge1-a}
$$

程序中的 $d_c$ 是对传入相机位置按 XY 尺度处理后取长度，不能直接改称“当前像素到相机的距离”。相机变化会调节闪烁相位，格子随机位置本身仍由 UV 决定。

两组贡献分别为随机 RGB 乘圆斑 $D$ 和脉冲 $P$，再相加，乘闪光色与强度。随后按亮度系数 $(0.2125,0.7154,0.0721)$ 形成另一种着色结果，与原随机颜色插值。最后可乘实际材质遮罩。裙装使用的遮罩是基础法线纹理的 B 通道，R、G 提供法线横向量，B 在这里另行控制闪光，不能当作已经存好的法线 Z。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/dress-sparkle-mask.png"><img src="/images/rendering-analysis/genshin/dress-sparkle-mask.png" alt="第一组裙装，基础法线纹理 B 通道中的闪光遮罩，亮处保留更多闪光贡献，暗处抑制。" loading="lazy" width="512" height="512"></a><figcaption>第一组裙装，基础法线纹理 B 通道中的闪光遮罩，亮处保留更多闪光贡献，暗处抑制。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/dress-secondary-sparkle-mask.png"><img src="/images/rendering-analysis/genshin/dress-secondary-sparkle-mask.png" alt="第二组裙装，同一职责的 B 通道遮罩，使用不同的展开范围与渐变。" loading="lazy" width="512" height="512"></a><figcaption>第二组裙装，同一职责的 B 通道遮罩，使用不同的展开范围与渐变。</figcaption></figure>
</div>

两图显示两组裙装的 B 通道。值越大，局部闪光越强。遮罩限定闪光区域，着色器再决定亮点的位置和闪烁节奏。

##### 两组裙装使用不同的实际参数

| 参数 | 第一组裙装 | 第二组裙装 |
|---|---:|---:|
| UV 网格倍率 $k_g$ | 100 | 107.69 |
| 圆斑尺度 $k_r$ | 0.015 | 0.05 |
| 帧相位倍率 $k_t$ | 0.5 | 0.87 |
| 活动相位宽度 $a$ | 0.2 | 0.4 |
| 强度 | 1.68 | 1.68 |
| 亮度着色插值量 | 1 | 0 |
| 闪光颜色 RGB | 约 (1.472, 1.211, 0.944) | 约 (1.052, 0.0068, 0.0497) |
| 相机 XY 尺度 | 2 | 3 |
| 材质遮罩 | 参与 | 参与 |

这些值来自两次绘制各自的常量，相机尺度差异还存在于程序本身。第一组偏向以亮度控制统一的暖色闪光，第二组保留更多随机分量并使用偏红的颜色。它们仍会经过区域遮罩、照明组合及后处理，不能把表里的 RGB 直接当成最终屏幕颜色。

按同一随机半径样本比较，第二组圆斑的 UV 支撑半径约为第一组的 $\sqrt{0.05/0.015}\times100/107.69\approx1.70$ 倍。这是由网格和形状公式得到的关系。最终可见点数与尺寸还受遮罩、相位和像素采样影响。

<span id="crystal-material"></span>

### 晶体饰件的高光、环境反射与方向图案

晶体饰件的亮边随视角变化。要区分环境反射和透过晶体看到的背景，可以先检查着色器实际拿计算出的方向读了哪张图。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/crystal-shading-geometry.png"><img src="/images/rendering-analysis/genshin/crystal-shading-geometry.png" alt="晶体材质覆盖中央装饰与悬垂饰件等区域。" loading="lazy" width="650" height="871"></a><figcaption>晶体材质覆盖中央装饰与悬垂饰件等区域。</figcaption></figure>
</div>

黄色线框标出晶体覆盖的部位。此时只写入了材质结果。

#### 晶体材质怎样组合各项高光

| 分项 | 当前状态 | 对颜色的作用 |
|---|---|---|
| 微表面高光 | 启用，粗糙度参数为 0.5 | 根据法线、主光和观察方向形成直接高光 |
| 环境立方体采样 | 启用，强度倍率为 10 | 按反射方向取得预先保存的环境颜色 |
| 方向图案 | 启用，投影倍率为 1.5 | 用表面方向在观察相关基底上的投影查询图案 |
| Fresnel 型调色 | 启用，指数 4.8、倍率 10 | 在掠射方向调整上述效果颜色 |
| 额外法线细节 | 关闭 | 沿用基础法线计算高光 |
| 折射方向 | 可选 | 只有将折射向量用于背景取样，才会产生背景扭曲 |

晶体材质分别读取立方体纹理和图案纹理。改变反射向量就能让明亮的图案在表面移动，无需采样身后的场景颜色。

#### 高光与环境反射怎样组合

微表面分项由法线分布和 Fresnel 型反射率形成，再乘主光受光量。当前法线分布项包含

$$
D=\min\left(12,\frac{r^4}{\pi[(N\cdot H)^2(r^4-1)+1]^2}\right)
$$

分母接近零时要单独处理，避免高光产生无穷值。这里的 $r$ 只控制这一项高光的形状。

环境颜色使用当前反射方向查询晶体立方体纹理。这里直接使用反射方向，省略球形位置修正。方向图案则将法线投影到观察相关的两根轴，形成二维坐标，再读取独立图案和覆盖量。三者先形成效果颜色 $C_e$，随后接受 Fresnel 型调色

$$
f=\operatorname{saturate}\left[10\max(1-|V\cdot N|,10^{-4})^{4.8}\right]
$$
$$
C'_e=(1-f)C_e+f(0.8258C_e)
$$

这是当前乘色模式的近似数值表达。最终混合使用法线纹理蓝色分量作为权重 $w$，并选择乘法模式

$$
C_{out}=(1-w)C_b+w(C_bC'_e)
$$

因此，独立的反射、方向图案和高光先在晶体效果内部组合，再以材质遮罩调制人物基础颜色。它与裙装的随机闪点、普通头发的双高光带是不同的效果链。

<span id="postprocessing"></span><span id="亮部扩散运动模糊与显示色彩"></span>

<span id="运动模糊泛光和显示颜色在历史之前完成"></span>

## 雪城先调色，再重建历史

运动模糊先整理位移，在较低分辨率写入颜色和控制量。泛光从场景中提取亮部，经降采样和过滤后参与显示转换。接下来先处理当前画面的边缘，再混入历史颜色。

<div class="rendering-figures rendering-stages">
<figure><a href="/images/rendering-analysis/genshin/stage-motion-blur.png"><img src="/images/rendering-analysis/genshin/stage-motion-blur.png" alt="运动模糊阶段输出的颜色预览" loading="lazy" width="1200" height="502"></a><figcaption>运动模糊阶段的颜色输出，仍位于显示转换之前。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/stage-tonemap.png"><img src="/images/rendering-analysis/genshin/stage-tonemap.png" alt="显示转换之后的颜色" loading="lazy" width="1200" height="502"></a><figcaption>后续亮部组合与显示转换后的颜色。</figcaption></figure>
</div>

先把边缘过滤结果写回当前颜色纹理，再将它与运动矢量、深度、材质标记和历史颜色一起送入时序重建。这样，历史采样面对的是已经平滑过的当前轮廓。

<span id="image-stability"></span><span id="抗锯齿与画面稳定"></span>

### 栏杆边缘该用哪一个像素的运动

栏杆轮廓同时挨着近处雪面和远处建筑。当前帧要判断边缘朝向，历史帧则要找到与栏杆对应的旧位置。两步需要的输入不同。

<span id="motion"></span>

<span id="法线结束使用后运动覆盖同一张图"></span>

#### 法线目标何时改存运动矢量

照明阶段结束后，相机与几何运动重新写入此前保存法线的纹理。运动表示同一表面在当前与旧画面之间的屏幕位移。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/motion-r.png"><img src="/images/rendering-analysis/genshin/motion-r.png" alt="水平运动编码，按 0 到 1 的固定范围显示。" loading="lazy" width="1200" height="502"></a><figcaption>水平运动编码，按 0 到 1 的固定范围显示。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/motion-g.png"><img src="/images/rendering-analysis/genshin/motion-g.png" alt="竖直运动编码，采用相同范围。" loading="lazy" width="1200" height="502"></a><figcaption>竖直运动编码，采用相同范围。</figcaption></figure>
</div>

两图分别显示 R、G 通道中的水平和垂直位移，保留相同的显示范围。中性灰表示接近零位移，蓝色通道另有用途。

当前解码为

$$
q=C_{\text{motion}}-\frac{127}{255},\qquad
v=\operatorname{sign}(q)(2q)^2
$$
$$
uv_h=uv_c-v
$$

零点为 $127/255$。相机运动可以从深度恢复表面位置后投影比较，动画几何还需要其当前与旧的变形后位置。只提供相机位移，无法正确描述角色转头或衣片摆动。

这张纹理的读写顺序如下

~~~text
材质写法线 → 照明和遮蔽读取法线
                         ↓ 最后一次方向读取完成
相机和几何写运动 → 运动模糊、历史融合读取运动
~~~

同一张纹理先存法线，再存运动矢量。若提前改写，照明会读到错误的法线。若在动态几何写完前重建历史，又会漏掉这部分运动。

<span id="spatial-aa"></span>

<span id="当前帧抗锯齿找边缘求权重混合邻居"></span>

#### 边缘检测、查表与邻域混合

![亮度边缘检测结果，显示被选中的横纵边缘](/images/rendering-analysis/genshin/edge-detection.png)

单帧边缘抗锯齿可分为四步。

| 步骤 | 输入 | 输出 |
|---|---|---|
| 亮度差检查 | 后处理颜色与材质类别 | 两方向边缘 |
| 形状搜索与查表 | 边缘图、面积表、搜索表 | 邻域混合权重 |
| 当前颜色混合 | 原颜色与方向权重 | 当前帧抗锯齿颜色 |
| 回写 | 混合结果 | 后续历史重建的当前输入 |

亮度按 $(0.2126,0.7152,0.0722)$ 加权，邻域差值与 0.1 比较。程序还检查类别，因此图中不是所有可见物体都用完全相同的边缘筛选规则。

面积与搜索查找表把边缘形状转为混合权重，形成 SMAA 型形态学抗锯齿。这一步只用当前颜色。下一步再读取同分辨率的历史颜色，稳定跨帧的边缘细节。

<span id="temporal"></span>

<span id="时序重建前景运动重建核与历史状态"></span>

#### 当前帧与历史帧使用不同的重建核

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/figures/genshin-temporal-before.png"><img src="/images/rendering-analysis/figures/genshin-temporal-before.png" alt="历史融合输入，细碎亮点与栏杆边缘" loading="lazy" width="480" height="509"></a><figcaption>历史重建前的栏杆和雪面</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/genshin-temporal-after.png"><img src="/images/rendering-analysis/figures/genshin-temporal-after.png" alt="历史融合输出，相同区域的变化" loading="lazy" width="480" height="509"></a><figcaption>重建后同一位置的轮廓与亮点</figcaption></figure>
</div>

左图是边缘过滤后的颜色，右图继续混入了历史。观察栏杆轮廓和雪面的细小亮点，可以看到边缘更平滑，窄小的高亮也会变软。

##### 沿前景表面重投影

程序比较中心及四个偏移为 $(\pm2,\pm2)$ 像素的位置，剔除越界点，并按当前反向深度约定选较靠前的表面，再读取其运动与附加标记。高位材质类别另外从当前像素位置读取。

细轮廓附近同时存在前景和背景。采用前景运动，可以减少把背景位移用于前景边界的情况。随后按平方关系解码位移，找到旧坐标，并单独取得历史状态与颜色控制。

##### 当前颜色由十六个样本重建

当前颜色不是一次双线性取样。程序显式读取 4×4 的十六个样本，滤波尺度又受状态和采样偏置上限表控制。

将样本到重建中心的尺度化偏移记为 $p$

$$
d^2=\min(p\cdot p,4)
$$
$$
w(d)=\left[1.5625(0.4d^2-1)^2-0.5625\right]
(0.25d^2-1)^2
$$

当前重建色为加权颜色和除以有效权重和，随后限制在十六个样本逐通道的最小、最大值之间。总权重过小时采用保护分母。

这个核含有负权重区间，不是普通平均。负瓣可以改变细节锐度，也可能把重建值推到邻域范围之外，因此最后的限幅有实际作用。

##### 历史颜色使用另一套重建

旧坐标通常落在像素之间。程序由小数位置构造三次权重，将采样位置合并，以五次颜色读取重建历史 RGB，并做归一化。越界时，旧颜色与状态都不再作为正常历史使用。

新旧颜色的采样核不同，当前侧利用更完整邻域重建，历史侧按重投影位置过滤。只保留一个简单的“当前与旧颜色插值”无法解释前面的取样过程。

##### 五次历史采样怎样近似一个二维重建核

<figure class="rendering-diagram"><a href="/images/rendering-analysis/genshin/temporal-sampling.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/genshin/temporal-sampling.svg" alt="原神时序采样示意，当前侧十六点，历史侧五次过滤采样，状态输出另行保存" loading="lazy" width="1000" height="1120"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*采样足迹与数据流示意。网格点是逻辑采样位置，历史侧的中心坐标会随小数位置移动，不是固定的整数十字。*

把旧坐标换算到像素中心坐标后，取整数基点 $i$ 与小数部分 $f$。每个坐标轴分别构造两个中间权重

$$
w_1(f)=1-2.5f^2+1.5f^3,\qquad
w_2(f)=0.5f+2f^2-1.5f^3
$$
$$
p_m=i+0.5+\frac{w_2}{w_1+w_2}
$$

$p_m$ 是合并中央两项后的过滤采样位置。另外两个位置位于 $p_l=i-0.5$ 和 $p_r=i+2.5$。沿横纵两轴分别计算，就能取得中心、左、右、上、下五个过滤样本 $H_0,H_l,H_r,H_u,H_d$。

外侧修正系数为

$$
s_x=0.45(f_x^2-f_x),\qquad
s_y=0.45(f_y^2-f_y)
$$
$$
H_x=(1-f_x)H_l+f_xH_r,\qquad
H_y=(1-f_y)H_u+f_yH_d
$$
$$
H_{\text{rgb}}=\frac{H_0+s_xH_x+s_yH_y}{1+s_x+s_y}
$$

当小数位置在零到一之间，$s_x,s_y$ 为非正值，说明外侧项是负瓣修正，不是五个样本简单平均。在 $f_x=f_y=0.5$ 的算例中，两项均为 $-0.1125$，分母为 0.775。当两项均为零时，重建退化为中心项。归一化让输入若处处是同一颜色，输出仍保持该颜色。

这个五次方案不包含四个角上的独立读取。它保留当前程序选择的十字修正结构，不应称为完整 4×4 三次重建的逐项等价展开。当前颜色侧的十六次读取也没有被这五次替代。

此外，RGB 重建完成后，程序仍在原始旧坐标单独采样历史状态，以及颜色图中的 alpha 控制量。高阶颜色重建与离散／状态信息有不同读取方式，不能把 RGB 的负瓣滤波直接施加给全部控制字段。

##### 十六点当前核的负瓣在哪里

前面的核可用 $u=d^2$ 表示

$$
w(u)=\bigl[1.5625(0.4u-1)^2-0.5625\bigr](0.25u-1)^2
$$

在取值范围 $0\leq u\leq4$ 内，它在 $u=1$ 和 $u=4$ 处为零，在 $1<u<4$ 之间为负。比如 $u=0$ 时权重为 1，$u=2$ 时约为 $-0.125$。近处正贡献和稍远处负贡献共同形成较锐的重建响应。

两道限制分别约束当前颜色和旧颜色。一是当前重建色夹到十六点的逐通道范围，抑制重建本身的过冲，二是后续按类别和历史状态限制旧颜色，处理旧内容与当前内容不一致。把两个限幅合并，会改变它们所约束的对象。

##### 类别决定何时限制历史

雪等材质保存的高位状态在这里被提取，参与分支选择。一类路径采用逐通道最大值保留规则。其他路径在状态到期后，用当前对角邻居构造颜色区间，将历史限制进去。区间还随运动与亮度差变化。

类别、历史保留状态和颜色约束共同工作。这也说明材质输出里的附加位不是只服务当下照明，它们会持续影响最终细节。

##### 混合比例来自权重和与累积状态

记当前有效权重和为 $W$，已受控制的历史累积量为 $H$

$$
w_c=\frac{W}{W+12H}
$$
$$
C_{\text{out}}=\operatorname{lerp}(C_{\text{history,limited}},
C_{\text{current}},w_c)
$$

下一次允许的累积量上限还受 UV 运动长度影响

$$
H_{\max}=12-10\operatorname{saturate}(6000\lVert v\rVert)
$$

静止时上限为 12，较快运动时降到 2。它是累积状态的上限，不是直接把颜色乘十二或乘二。完整状态更新还包含当前覆盖控制。

##### 两张历史结果分别保存什么

| 保存位置 | 含义 | 对下一次的作用 |
|---|---|---|
| 状态的第一分量 | 颜色约束的延迟／保留状态 | 决定何时使用更强的颜色限制 |
| 状态的第二分量 | 归一化历史积累量 | 参与后续混合权重 |
| 颜色的 RGB | 重建与融合结果 | 作为下次旧颜色 |
| 颜色的 alpha | 当前运动图附加标记的副本 | 比较前后控制状态 |

普通路径的保留状态当前每次递减约 $1/9$，特定高位类别会将其重新设为 1。颜色 alpha 是控制标记的继承，不是程序重新估计的连续置信度。

采样抖动以像素为单位。重投影前要按渲染分辨率把它换算为纹理坐标偏移，并统一新旧投影使用的坐标约定。忽略这个偏移，静止表面也可能产生虚假的运动。

##### 从雪材质到历史输出的一条完整数据路径

取一个覆雪栏杆像素，其数据可以按以下顺序追踪它

1. 材质阶段组合原表面与雪层，写当前颜色、法线、普通类别和高位历史控制。
2. 照明使用法线和阴影计算受光。法线读完后，同一张纹理改存运动矢量。
3. 显示处理与当前帧边缘混合生成时序输入颜色。此时 RGB 已处在当前的颜色映射之后。
4. 时序阶段在深度邻域里选前景运动，用它寻找旧坐标，高位类别则从当前输出像素自己的类别位置读取。
5. 旧坐标有效时，分别取得五点重建的历史 RGB、历史状态和单独的 alpha 控制，越界则把历史路径输入清空。
6. 当前十六点重建、类别约束和累积状态共同决定混合，最后分别写新状态和带当前控制标记的颜色。

这里最容易取错的是两个坐标。栏杆边缘可能借用邻近前景的运动矢量去寻找旧颜色，**材质类别仍然取当前像素自己的值**。把两者都改成前景坐标，会让旁边的背景错误地沿用雪面的保留规则。

<span id="conclusion"></span>

<span id="这份雪城实现的关键连接"></span>

## 让高频细节在运动中保持稳定

**木偶的眼睛需要两套坐标。** 先用切线空间视线计算虹膜内的图案，再用独立遮罩控制前层高光。改变机位时两层可以相对移动，单纯放大取景时则应保持原有关系。

**雪面需要保留材质标记。** 重投影时可以借用邻近前景的运动矢量，雪面标记却要从当前像素读取。若两者一起偏移，栏杆旁的背景也可能套用雪面的历史权重。

### 雪城和角色预览在不同阶段处理历史

雪城先完成显示颜色转换和边缘抗锯齿，随后才重建历史颜色。Peanut 的木偶预览在 HDR 中做时序处理，接着合成五级泛光并做 ACES 色调映射。两者在不同的颜色范围内混合历史，尤其容易在眼睛高光和发丝边缘看出区别。

Web 预览使用固定姿态和直接光，省略了场景的烘焙环境与间接光。移动相机或调整主光时会清空历史，静止后再累积 16 次采样。

<span id="resources"></span><span id="美术资源概况"></span><span id="美术资源详细统计"></span>

## 木偶与雪城的模型和材质

### 木偶的模型和贴图

#### 发束和腿部怎样共用一套材质

木偶的模型按材质划分几何。名为 Hair 的材质同时覆盖发束和腿部，控制图会进一步区分不同区域的受光方式。

| 代表路径 | 索引数 | 三角形数 | 屏幕覆盖说明 |
|---|---:|---:|---|
| 身体／袜子材质的一组几何 | 123369 | 41123 | 主要覆盖躯干、手臂与服装部件 |
| 名为 Hair 的材质 | 86766 | 28922 | 实际同时覆盖头部发束和腿部 |
| 脸部 | 10620 | 3540 | 面部独立范围 |
| 第一组裙装 | 18813 | 6271 | 胸前装饰及裙装部分 |
| 第二组裙装 | 29298 | 9766 | 另一组下身／裙装几何 |
| 眼睛 | 1608 | 536 | 眼部独立范围 |

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/body-geometry.png"><img src="/images/rendering-analysis/genshin/body-geometry.png" alt="身体材质对应的网格范围。" loading="lazy" width="640" height="1206"></a><figcaption>身体材质对应的网格范围。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/hair-geometry.png"><img src="/images/rendering-analysis/genshin/hair-geometry.png" alt="名为 Hair 的路径同时画入发束与腿部。" loading="lazy" width="640" height="1206"></a><figcaption>名为 Hair 的路径同时画入发束与腿部。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/dress-geometry.png"><img src="/images/rendering-analysis/genshin/dress-geometry.png" alt="第一组裙装的覆盖。" loading="lazy" width="640" height="1206"></a><figcaption>第一组裙装的覆盖。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/dress-secondary-geometry.png"><img src="/images/rendering-analysis/genshin/dress-secondary-geometry.png" alt="另一组裙装的覆盖。" loading="lazy" width="640" height="1206"></a><figcaption>另一组裙装的覆盖。</figcaption></figure>
</div>

Hair 材质同时覆盖发束和腿部。第二组裙装包含 9,766 个三角形，主要覆盖下身。线框下方显示的是光照计算前的材质颜色。

<span id="character-textures"></span><span id="木偶人物资源"></span>

#### 木偶使用的 32 份材质纹理

木偶的基础材质、描边、阴影和运动计算共用 32 份材质纹理。立方体的六个面合计一份，默认白图和灰图各算一份。运行时生成的环境反馈另列。

[第一套身体／裙装](#body-primary-textures) · [第二套裙装](#body-secondary-textures) · [头发与腿部](#hair-textures) · [脸与表情](#face-textures) · [眼睛](#eye-textures) · [晶体](#crystal-textures) · [共享输入](#shared-character-textures)

表中保留原始规格。预览显示 RGB，忽略 alpha 对网页透明度的影响，便于看完整张图集。窄条渐变沿纵向放大，常量图按最近邻放大。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/characters/character-final.png"><img src="/images/rendering-analysis/genshin/characters/character-final.png" alt="木偶在界面绘制前的局部。下表纹理属于这一角色。" loading="lazy" width="240" height="492"></a><figcaption>木偶在界面绘制前的局部。下表纹理属于这一角色。</figcaption></figure>
</div>

<span id="body-primary-textures"></span>

##### 第一套身体和裙装的三张图集

这套资源同时进入躯干、手臂与服饰的身体路径，以及第一组裙装路径。底色、法线和控制图共享展开布局，但程序按部件选择不同的受光与细节计算。

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 第一套身体底色 | 1024×1024，BC7 sRGB | 衣料、皮肤与饰件颜色，与上方身体和第一组裙装几何对应。 | <a href="/images/rendering-analysis/genshin/characters/body-primary-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/body-primary-colour.png" alt="第一套身体底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 第一套身体法线 | 1024×1024，BC7 | 方向与附加控制输入，按本材质的分量约定解码。 | <a href="/images/rendering-analysis/genshin/characters/body-primary-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/body-primary-normal.png" alt="第一套身体法线纹理预览" loading="lazy" width="600" height="600"></a> |
| 第一套身体控制 | 1024×1024，BC7 | 控制明暗、响应与材质区域，alpha 分段选择区域参数，见下方通道图。 | <a href="/images/rendering-analysis/genshin/characters/body-primary-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/body-primary-control.png" alt="第一套身体控制纹理预览" loading="lazy" width="600" height="600"></a> |

<span id="body-secondary-textures"></span>

##### 第二套裙装与晶体共用的图集

红色内衬、黑金衣片等来自另一套展开。第二组裙装和晶体路径均绑定这三张图，晶体还增加后表中的专用反射与图案输入。两套身体图集分辨率相同，内容和绑定对象各自独立。

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 第二套裙装底色 | 1024×1024，BC7 sRGB | 红色内衬与黑金区域。由第二组裙装及晶体材质读取。 | <a href="/images/rendering-analysis/genshin/characters/body-secondary-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/body-secondary-colour.png" alt="第二套裙装底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 第二套裙装法线 | 1024×1024，BC7 | 对应第二套 UV 的方向输入。 | <a href="/images/rendering-analysis/genshin/characters/body-secondary-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/body-secondary-normal.png" alt="第二套裙装法线纹理预览" loading="lazy" width="600" height="600"></a> |
| 第二套裙装控制 | 1024×1024，BC7 | 同组材质区域和受光控制，不可用第一套身体控制图替代。 | <a href="/images/rendering-analysis/genshin/characters/body-secondary-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/body-secondary-control.png" alt="第二套裙装控制纹理预览" loading="lazy" width="600" height="600"></a> |

<span id="hair-textures"></span>

##### 头发与腿部共用的图集

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 头发与腿部底色 | 1024×1024，BC7 sRGB | 发束与浅色腿部衣料共享图集，与上方 Hair 路径的几何范围一致。 | <a href="/images/rendering-analysis/genshin/characters/hair-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/hair-colour.png" alt="头发与腿部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发与腿部方向／闪点 | 1024×1024，BC7 | RG 保存方向相关分量，B 是闪点覆盖，alpha 参与附加闪点档位。 | <a href="/images/rendering-analysis/genshin/characters/hair-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/hair-normal.png" alt="头发与腿部方向／闪点纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发与腿部控制 | 1024×1024，BC7 | 区域划分及受光控制，与方向／闪点图分开绑定。 | <a href="/images/rendering-analysis/genshin/characters/hair-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/hair-control.png" alt="头发与腿部控制纹理预览" loading="lazy" width="600" height="600"></a> |

<span id="face-textures"></span>

##### 脸部底色、阈值与表情图案

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 脸部底色 | 1024×1024，BC7 sRGB | 肤色与面部图案，预览保留纹理展开的朝向。 | <a href="/images/rendering-analysis/genshin/characters/face-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/face-colour.png" alt="脸部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 脸部 SDF | 1024×1024，BC7 | 按光向查询明暗阈值，参与风格化阴影边界。 | <a href="/images/rendering-analysis/genshin/characters/face-sdf.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/face-sdf.png" alt="脸部 SDF纹理预览" loading="lazy" width="600" height="600"></a> |
| 脸部阴影控制 | 512×512，BC7 | 面部独立受光控制输入，与 SDF 配合，见脸部算法。 | <a href="/images/rendering-analysis/genshin/characters/face-shadow-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/face-shadow-control.png" alt="脸部阴影控制纹理预览" loading="lazy" width="512" height="512"></a> |
| 脸部显隐遮罩 | 128×128，BC7 | 脸部路径绑定的覆盖／显隐控制输入，是否影响输出由当前分支决定。 | <a href="/images/rendering-analysis/genshin/characters/face-appearance-mask.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/face-appearance-mask.png" alt="脸部显隐遮罩纹理预览" loading="lazy" width="192" height="192"></a> |
| 眼口表情图集 | 1024×1024，BC7 sRGB | 多格眼口图案供局部 UV 选取。中性表情可以跳过这一层。 | <a href="/images/rendering-analysis/genshin/characters/face-expression-atlas.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/face-expression-atlas.png" alt="眼口表情图集纹理预览" loading="lazy" width="600" height="600"></a> |

面部距离场提供明暗阈值。表情图集存放眼口图案，中性表情可将叠加权重设为零。

<span id="eye-textures"></span>

##### 眼睛的八张专用贴图

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 瞳孔基础层 | 256×256，BC7 sRGB | 蓝色层次图，经过视差得到的局部坐标查询。 | <a href="/images/rendering-analysis/genshin/characters/pupil-base.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/pupil-base.png" alt="瞳孔基础层纹理预览" loading="lazy" width="256" height="256"></a> |
| 瞳孔环形图案 | 256×256，BC7 sRGB | 白色环状／齿形图案层，独立于基础瞳孔图。 | <a href="/images/rendering-analysis/genshin/characters/pupil-symbol.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/pupil-symbol.png" alt="瞳孔环形图案纹理预览" loading="lazy" width="256" height="256"></a> |
| 瞳孔内部亮暗层 | 256×256，BC7 sRGB | 蓝色内部形状，参与多层瞳孔组合。 | <a href="/images/rendering-analysis/genshin/characters/pupil-inner.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/pupil-inner.png" alt="瞳孔内部亮暗层纹理预览" loading="lazy" width="256" height="256"></a> |
| 瞳孔小图案层 | 128×128，BC7 sRGB | 128×128 的局部亮形图案，单独绑定。 | <a href="/images/rendering-analysis/genshin/characters/pupil-small.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/pupil-small.png" alt="瞳孔小图案层纹理预览" loading="lazy" width="192" height="192"></a> |
| 眼睛 MatCap／遮罩 | 512×512，BC7 sRGB | 随观察相关方向查询的高光外观。 | <a href="/images/rendering-analysis/genshin/characters/eye-matcap.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/eye-matcap.png" alt="眼睛 MatCap／遮罩纹理预览" loading="lazy" width="512" height="512"></a> |
| 眼睛亮点控制 | 256×256，BC7 sRGB | 独立亮点图案，预览红色是输入数据，不等于最终亮点颜色。 | <a href="/images/rendering-analysis/genshin/characters/eye-highlight.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/eye-highlight.png" alt="眼睛亮点控制纹理预览" loading="lazy" width="256" height="256"></a> |
| 瞳孔打包渐变 | 256×8，RGBA8 sRGB | 不同行提供多层组合所用的权重曲线。 | <a href="/images/rendering-analysis/genshin/characters/pupil-packed-ramp.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/pupil-packed-ramp.png" alt="瞳孔打包渐变纹理预览" loading="lazy" width="256" height="80"></a> |
| 瞳孔混合渐变 | 256×8，RGBA8 sRGB | 为图案混合提供另一组多行查询输入。 | <a href="/images/rendering-analysis/genshin/characters/pupil-blend-ramp.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/pupil-blend-ramp.png" alt="瞳孔混合渐变纹理预览" loading="lazy" width="256" height="80"></a> |

眼部着色器还在 `t3` 使用一张 4×4 的共享白图。八张专用贴图与九个槽位的对应关系见[眼部采样](#eye-check)。

<span id="crystal-textures"></span>

##### 晶体的六面环境图和方向图案

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 晶体环境立方体 | 256×256×6 面，BC6 无符号浮点 RGB | 六面全部展示，按 +X、−X、+Y、−Y、+Z、−Z 排列，按反射方向查询环境颜色。 | <a href="/images/rendering-analysis/genshin/characters/crystal-cube.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/crystal-cube.png" alt="晶体环境立方体纹理预览" loading="lazy" width="804" height="596"></a> |
| 晶体方向图案 | 256×256，BC7 sRGB | 法线经观察相关投影后读取的独立图案。 | <a href="/images/rendering-analysis/genshin/characters/crystal-pattern.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/crystal-pattern.png" alt="晶体方向图案纹理预览" loading="lazy" width="256" height="256"></a> |
| 皮革反射图 | 256×256，BC7 sRGB | 晶体材质也使用这张球状高光图，随反射方向取色。 | <a href="/images/rendering-analysis/genshin/characters/leather-reflection.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/leather-reflection.png" alt="皮革反射图纹理预览" loading="lazy" width="256" height="256"></a> |

晶体还复用第二套裙装的三张图，以及金属响应、高光渐变、身体阴影渐变和默认白图。当前启用的高光、环境颜色与方向图案分支详见[晶体饰件](#crystal-material)。

<span id="shared-character-textures"></span>

##### 共享细节、渐变与默认输入

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 衣料细节方向 | 256×256，RGBA8 | 身体、裙装与头发路径共享。为选定区域提供更细的表面变化。 | <a href="/images/rendering-analysis/genshin/characters/fabric-detail.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/fabric-detail.png" alt="衣料细节方向纹理预览" loading="lazy" width="256" height="256"></a> |
| 金属响应图 | 256×256，BC7 sRGB | 身体、裙装、头发和晶体路径共享的视角／高光响应输入。 | <a href="/images/rendering-analysis/genshin/characters/metal-response.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/metal-response.png" alt="金属响应图纹理预览" loading="lazy" width="256" height="256"></a> |
| 高光渐变 | 256×2，RGBA8 sRGB | 两行窄条，供身体、裙装、头发及晶体的高光计算查询。 | <a href="/images/rendering-analysis/genshin/characters/specular-ramp.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/specular-ramp.png" alt="高光渐变纹理预览" loading="lazy" width="256" height="80"></a> |
| 身体阴影渐变 | 256×20，RGBA8 sRGB | 身体、两组裙装与晶体路径共用的多行明暗配色。 | <a href="/images/rendering-analysis/genshin/characters/body-shadow-ramp.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/body-shadow-ramp.png" alt="身体阴影渐变纹理预览" loading="lazy" width="256" height="80"></a> |
| 头发阴影渐变 | 256×20，RGBA8 sRGB | 头发与腿部路径使用的明暗配色，与身体渐变分开。 | <a href="/images/rendering-analysis/genshin/characters/hair-shadow-ramp.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/hair-shadow-ramp.png" alt="头发阴影渐变纹理预览" loading="lazy" width="256" height="80"></a> |
| 默认白纹理 | 4×4，RGBA8 sRGB | 常量白色输入，复用于多个颜色、描边和阴影路径。 | <a href="/images/rendering-analysis/genshin/characters/default-white.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/default-white.png" alt="默认白纹理纹理预览" loading="lazy" width="192" height="80"></a> |
| 默认灰纹理 | 4×4，RGBA8 sRGB | 身体、裙装与头发路径绑定的常量灰输入。 | <a href="/images/rendering-analysis/genshin/characters/default-grey.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/default-grey.png" alt="默认灰纹理纹理预览" loading="lazy" width="192" height="80"></a> |

一张衣料细节图沿用其他角色的资产名。木偶的多次绘制都实际读取了它，因此计入共享输入。

<span id="character-runtime-textures"></span>

##### 运行时的环境反馈

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 角色环境采样结果 | 70×1，RGBA16F | 顶点阶段读取当前环境颜色与阴影相关状态，后续人物材质继续使用。这是运行时结果，未计入上述 32 份材质纹理。 | <a href="/images/rendering-analysis/genshin/characters/ambient-sensor.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/genshin/characters/ambient-sensor.png" alt="角色环境采样结果纹理预览" loading="lazy" width="192" height="80"></a> |

图中把窄条纹理沿纵向放大。每个元素保存环境状态，按实例分配的列号读取，无需沿角色 UV 展开。具体更新过程见[角色环境受光](#character-environment)。

##### 法线和闪点共用一张图

头发底色图能同时看到发束和浅色腿部衣料。UV 决定采样位置，区域参数决定这两处怎样受光。

把同一张法线图拆成四个通道，就能看到[方向与闪点](#hair-shading)各用哪一部分。下图的 UV 朝向与底色图一致。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/hair-normal-r.png"><img src="/images/rendering-analysis/genshin/hair-normal-r.png" alt="R，方向相关分量。" loading="lazy" width="700" height="700"></a><figcaption>R，方向相关分量。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/hair-normal-g.png"><img src="/images/rendering-analysis/genshin/hair-normal-g.png" alt="G，另一方向分量，本图大部分接近中值。" loading="lazy" width="700" height="700"></a><figcaption>G，另一方向分量，本图大部分接近中值。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/hair-normal-b.png"><img src="/images/rendering-analysis/genshin/hair-normal-b.png" alt="B，闪点覆盖遮罩，不是法线 Z。" loading="lazy" width="700" height="700"></a><figcaption>B，闪点覆盖遮罩，不是法线 Z。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/hair-normal-a.png"><img src="/images/rendering-analysis/genshin/hair-normal-a.png" alt="Alpha，附加闪点档位所用的区域控制。" loading="lazy" width="700" height="700"></a><figcaption>Alpha，附加闪点档位所用的区域控制。</figcaption></figure>
</div>

下面四张图拆自第一套身体和裙装的控制图。第二组裙装有自己的 1K 图集，不能直接套用第一组的分区。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/cloth-control-r.png"><img src="/images/rendering-analysis/genshin/cloth-control-r.png" alt="同一身体控制图的 R。" loading="lazy" width="512" height="512"></a><figcaption>同一身体控制图的 R。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/cloth-control-g.png"><img src="/images/rendering-analysis/genshin/cloth-control-g.png" alt="同一身体控制图的 G。" loading="lazy" width="512" height="512"></a><figcaption>同一身体控制图的 G。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/cloth-control-b.png"><img src="/images/rendering-analysis/genshin/cloth-control-b.png" alt="同一身体控制图的 B。" loading="lazy" width="512" height="512"></a><figcaption>同一身体控制图的 B。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/cloth-control-a.png"><img src="/images/rendering-analysis/genshin/cloth-control-a.png" alt="同一身体控制图的 alpha。" loading="lazy" width="512" height="512"></a><figcaption>同一身体控制图的 alpha。</figcaption></figure>
</div>

观察 alpha 的灰度分段。着色器在 0.2、0.4、0.6、0.8 附近切换参数组，影响阴影色、细节法线和高光。各区间的对应关系见[衣料材质](#cloth)。

<span id="脸表情与眼睛"></span>

#### 有效顶点输入

第一组裙装的位置与法线分别占 12 字节，保存在同一顶点流的不同偏移处。顶点色占 4 字节，按归一化 RGBA 读取。多组 UV 使用双通道半精度。着色器没有读取布局中的切线槽。

像素着色器用屏幕导数构造细节法线的方向基。两组 UV 语义可以读取同一段顶点数据，计算顶点带宽时应按实际存储的属性计数。

### 地表资源

#### 分块地形与材质混合

地形网格每个实例包含 512 个三角形。材质读取地形法线、混合权重以及雪面和石面的多组颜色与法线，用同一组权重控制颜色和凹凸的过渡。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/terrain-geometry.png"><img src="/images/rendering-analysis/genshin/terrain-geometry.png" alt="这一组地形实例在画面中的几何范围。场景仍处于材质建立阶段。" loading="lazy" width="1280" height="536"></a><figcaption>这一组地形实例在画面中的几何范围。场景仍处于材质建立阶段。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/terrain-splat.png"><img src="/images/rendering-analysis/genshin/terrain-splat.png" alt="1024×1024 地表混合权重纹理，各通道保存不同分布。" loading="lazy" width="768" height="768"></a><figcaption>1024×1024 地表混合权重纹理，各通道保存不同分布。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/terrain-stone.png"><img src="/images/rendering-analysis/genshin/terrain-stone.png" alt="1024×1024 的一张石面颜色输入。" loading="lazy" width="768" height="768"></a><figcaption>1024×1024 的一张石面颜色输入。</figcaption></figure>
</div>

| 地形输入 | 尺寸与格式 | 为什么需要它 |
|---|---|---|
| 地形总体法线 | 512×512，RGBA8 | 描述地形较大尺度的朝向 |
| 混合权重 | 1024×1024，BC3 | 指定不同地表材料在区域内的分布 |
| 平整雪面颜色／遮罩 | 512×512，BC3 sRGB | 雪面的一组颜色和控制输入 |
| 风吹雪与石面颜色 | 多张 1024×1024，BC3 sRGB | 提供不同地貌的表面细节 |
| 对应材质法线 | 主要为 1024×1024，BC7 | 细节朝向与总体地形方向组合 |
| 世界雪法线、闪光与尘雪控制 | 512×512 | 跨地形与其他雪材质共用的细节输入 |

地形顶点着色器读取平面位置、附加坐标和实例索引。大范围起伏的朝向由纹理补充，近处的石面和雪层各用细节法线。权重图的彩色只表示图层配比。

### 岩石与场景道具

#### 岩石同时使用大尺度法线和多组表面层

岩石网格包含 2,994 个三角形。材质使用 2048×2048 的大尺度法线和多组 2K 石面颜色与法线，另有共享的雪细节与环境输入。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/rock-geometry.png"><img src="/images/rendering-analysis/genshin/rock-geometry.png" alt="岩石实例的实际范围，分布在街道两侧和背景。" loading="lazy" width="1280" height="536"></a><figcaption>岩石实例的实际范围，分布在街道两侧和背景。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/rock-colour.png"><img src="/images/rendering-analysis/genshin/rock-colour.png" alt="一组 2K 石面颜色。" loading="lazy" width="768" height="768"></a><figcaption>一组 2K 石面颜色。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/rock-large-normal.png"><img src="/images/rendering-analysis/genshin/rock-large-normal.png" alt="同次绘制读取的大尺度岩石法线。" loading="lazy" width="768" height="768"></a><figcaption>同次绘制读取的大尺度岩石法线。</figcaption></figure>
</div>

岩石轮廓由几何决定。大尺度法线控制受光起伏，石质和斑纹纹理提供局部变化，雪层再按方向与遮罩覆盖朝上的部分。

#### 建筑覆盖层有自己的颜色与方向输入

[建筑积雪](#snow-material)使用下面两张覆盖层纹理，再配合下一组的 2K 建筑底色、2K 法线和 1K 控制图。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/snow-layer-colour.png"><img src="/images/rendering-analysis/genshin/snow-layer-colour.png" alt="建筑材质的雪层颜色／遮罩输入，512×512。" loading="lazy" width="512" height="512"></a><figcaption>建筑材质的雪层颜色／遮罩输入，512×512。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/snow-layer-normal.png"><img src="/images/rendering-analysis/genshin/snow-layer-normal.png" alt="同次建筑绘制读取的雪层方向输入，1024×1024。" loading="lazy" width="700" height="700"></a><figcaption>同次建筑绘制读取的雪层方向输入，1024×1024。</figcaption></figure>
</div>

### 建筑资源

#### 通用建筑图集与窗体资源分开

| 建筑部件 | 每实例三角形数 |
|---|---:|
| 通用建筑 | 2,506 |
| 窗体 | 592 |

| 一组远处建筑部件 | 338 | 1 | 338 |

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/architecture-geometry.png"><img src="/images/rendering-analysis/genshin/architecture-geometry.png" alt="通用建筑这一组实例的屏幕范围。" loading="lazy" width="1280" height="536"></a><figcaption>通用建筑这一组实例的屏幕范围。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/architecture-colour.png"><img src="/images/rendering-analysis/genshin/architecture-colour.png" alt="2048×2048 的通用建筑底色图集。" loading="lazy" width="768" height="768"></a><figcaption>2048×2048 的通用建筑底色图集。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/window-colour.png"><img src="/images/rendering-analysis/genshin/window-colour.png" alt="另一组 2048×2048 窗体颜色输入。" loading="lazy" width="768" height="768"></a><figcaption>另一组 2048×2048 窗体颜色输入。</figcaption></figure>
</div>

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/window-located.png"><img src="/images/rendering-analysis/genshin/window-located.png" alt="窗体绘制的线框范围，固定同一局部视角。" loading="lazy" width="700" height="651"></a><figcaption>窗体绘制的线框范围，固定同一局部视角。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/window-final.png"><img src="/images/rendering-analysis/genshin/window-final.png" alt="同一区域的最终画面，便于对应塔楼上的窗体。" loading="lazy" width="700" height="651"></a><figcaption>同一区域的最终画面，便于对应塔楼上的窗体。</figcaption></figure>
</div>

通用建筑和窗体各自配有 2K 法线与 1K 材质控制图。通用建筑还读取上面的两张雪层纹理。

立面纹样、边框和连续条带集中在同一张底色图集里。将不同构件的 UV 分配到不同区域，就可以共用材质并重复摆放。

#### 简化的远处建筑输入

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/distant-building-atlas.png"><img src="/images/rendering-analysis/genshin/distant-building-atlas.png" alt="远处建筑使用的 2048×2048 颜色图集，多个表面拼在一起。" loading="lazy" width="768" height="768"></a><figcaption>远处建筑使用的 2048×2048 颜色图集，多个表面拼在一起。</figcaption></figure>
</div>

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/distant-location.png"><img src="/images/rendering-analysis/genshin/distant-location.png" alt="远处建筑部件位于画面中上方，黄色标出网格轮廓。" loading="lazy" width="1200" height="502"></a><figcaption>远处建筑部件位于画面中上方，黄色标出网格轮廓。</figcaption></figure>
</div>

远处建筑用 338 个三角形搭出轮廓，把砖石、墙面、窗体和饰边画进同一张颜色图，减少远景材质的采样次数。

### 植被资源

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/genshin/vegetation-geometry.png"><img src="/images/rendering-analysis/genshin/vegetation-geometry.png" alt="黄色线框标出承载植物图案的面片。" loading="lazy" width="1280" height="536"></a><figcaption>黄色线框标出承载植物图案的面片。</figcaption></figure>
<figure><a href="/images/rendering-analysis/genshin/grass-packed.png"><img src="/images/rendering-analysis/genshin/grass-packed.png" alt="植物数值图的 RGB 合并预览，蓝绿色不是叶片底色。" loading="lazy" width="768" height="768"></a><figcaption>植物数值图的 RGB 合并预览，蓝绿色不是叶片底色。</figcaption></figure>
</div>

阶梯两侧的植物共用一组 1,312 个三角形的网格。材质使用 BC3 格式的植物打包图、默认颜色和共享雪闪光控制。B 通道控制裁剪，R、G、A 参与配色和受光。

黄色线框标出承载叶片的面片。先用 B 通道裁掉叶片外的背景，颜色阶段再用相等深度测试保留叶缘。

### 天空与环境资源

天空在主体延迟照明之后绘制。天空材质使用 256 × 256 的单通道噪声、16 × 1 的颜色表和 1024 × 2 的渐变表。方向决定取色位置，噪声给天空增加局部变化。

[木偶的环境反馈](#character-environment)另用一张 70 × 5 的采样表，汇总成 70 × 1 的状态表。

[返回文章索引](#effects) · [查看三篇的对照](/2026/09/27/rendering-analysis-overview/)

<small>初稿由 astra 生成。</small>

</div>
