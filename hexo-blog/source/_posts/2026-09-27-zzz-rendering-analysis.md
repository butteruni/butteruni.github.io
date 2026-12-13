---
title: "《绝区零》渲染分析｜大厅的光和蕾米的刘海"
date: "2026-09-27T18:44:00+08:00"
updated: "2026-12-13T18:27:02+08:00"
permalink: 2026/09/27/zzz-rendering-analysis/
categories:
  - 图形学
tags:
  - astra
  - 渲染分析
  - 绝区零
mathjax: true
---

蕾米的刘海有两种画法。额头上的发片要遮住皮肤，眉眼上方的发片则要透出虹膜和眼线。先把眉眼区域写进模板缓冲，再让同一组发片分两次着色。这样，透明度只控制眉眼处透出多少细节，其他地方仍能保持完整的头发轮廓。

<!-- more -->

<link rel="stylesheet" href="/css/rendering-articles.css?v=20261213">

<div class="rendering-article">

先看[刘海与眉眼的绘制顺序](#character-layer-composition)，再看[大厅里烘焙光和局部光各自的作用](#light-isolation)。

{% peanut zzz %}

<span id="frame"></span><span id="美术资源与渲染概况"></span>

## 大厅和角色如何共享一套渲染目标

大厅采用延迟照明，角色则在绘制材质时就算出一部分光照。两者共用颜色和深度缓冲，后续处理根据材质标记决定哪些像素需要继续受光，哪些可以直接参与合成。

![大厅场景，HIA 墙面、吧台、蕾米与右侧座椅](/images/rendering-analysis/figures/zzz-hall.png)

<span id="effects"></span><span id="渲染分析"></span><span id="渲染分析概况"></span>

| 查找对象 | 文章索引 |
|---|---|
| 大厅 | [表面材质](#scene-material) · [墙面贴花](#decals) · [照明分项](#lights) · [阴影与遮蔽](#shadows) · [反射](#reflections) · [设备屏幕](#device-display) · [雾](#atmosphere) · [光束](#light-shafts) |
| 蕾米 | [形变与细分](#character-shape) · [翼部花纹](#wing-shading) · [头发](#character-material-routing) · [脸部阴影](#face) · [眼睛](#eyes) · [描边](#outline-geometry) · [刘海与透明衣料](#character-layer-composition) |
| 输出 | [运动矢量](#motion) · [时序抗锯齿](#temporal) · [两套泛光](#bloom-details) · [运动模糊与调色](#motion-blur-details) |
| 资料 | [整帧流程](#pipeline) · [模型与材质](#resources) · [角色纹理](#character-textures) · [系列对照](/2026/09/27/rendering-analysis-overview/) |

### 墙面、脸和发片分别需要什么信息

墙面用两套纹理坐标。[第一套](#scene-material)跟着模型走，读取表面颜色和凹凸。第二套对应墙面在大厅里的位置，读取烘焙光。局部灯光再根据距离、法线和粗糙度补充漫反射与高光。

蕾米的[脸部材质](#face)分别计算环境对光线的遮挡和角色自身的投影。前者来自大厅的阴影缓存，后者来自角色投影图。单独预览角色时缺少墙壁、柜台等遮挡物，因此只启用角色投影也无法产生这些环境阴影。

画完脸部后，[眼睛](#eyes)用预乘颜色补上虹膜和高光。[刘海](#character-layer-composition)再按模板区分实色与混合区域，避免把眉眼完全盖住。

<span id="pipeline"></span><span id="整帧流程与表面数据"></span>

<span id="整帧流程"></span>

## 大厅的整帧流程

主视图的同一个颜色目标里，大厅与人物的像素含义不同。墙面还要等待后续照明，部分角色像素已经写进材质专用的颜色。追踪任一目标时，都要同时看写入它的绘制和对应的材质分类。

<details class="frame-index">
<summary>展开大厅的 12 个阶段，选择阶段名可跳转到对应分析</summary>
<ol class="rendering-frame-flow" aria-label="绝区零整帧执行流程">
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">准备</span><a href="#character-geometry">角色形态与早期几何准备</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>累加角色形态增量，同步更新位置与方向，准备早期视图会使用的几何。</dd>
<dt>输出</dt><dd>更新后的角色顶点 → 镜像与主视图绘制。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">离屏视图</span><a href="#reflections">镜像视图独立渲染</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>从镜像视点重新处理可见几何、深度、照明、透明和颜色，形成这一路视图的画面。</dd>
<dt>输出</dt><dd>镜像方向的场景颜色 → 主视图中对应的反射使用。</dd>
</dl>
<p class="rendering-flow-note"><strong>视图顺序</strong>镜像先使用基础网格。主视图再根据观察距离细分翼部，避免让镜像依赖主相机的细分结果。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">准备</span><a href="#wing-subdivision">主视图阴影、翼部细分与颜色准备</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>镜像结束后继续绘制场景阴影代理，再生成翼部细分几何，完成后续阴影、深度及颜色查找表准备。</dd>
<dt>输出</dt><dd>主视图所需几何、光源深度与颜色表 → 材质及照明。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">表面</span><a href="#surfaces">主视图材质与贴花</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>建立可见表面。人物分部位写入颜色和控制，大厅按独立 UV 解码烘焙光，分别保存表面色与已有照明。</dd>
<dt>输出</dt><dd>深度、颜色、法线、材质参数及分类 → 后续屏幕处理与照明。</dd>
</dl>
<p class="rendering-flow-note"><strong>输入区别</strong>烘焙光图集是已有资源。此处完成采样和解码。人物部分写出的则已经包含专用着色。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">筛选</span><a href="#lights">分级深度与屏幕候选列表</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>建立分级深度，并按屏幕区域和深度层筛选候选，局部光与反射探针分别写入自己的列表分区。</dd>
<dt>输出</dt><dd>深度层级、格子表头和索引 → 屏幕空间查询、局部光照与探针反射。</dd>
</dl>

</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">照明输入</span><a href="#shadows">阴影、雾与局部遮蔽准备</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>由相机深度恢复表面，查询光源深度并解析遮挡，结合角色分类、屏幕遮蔽及胶囊遮蔽，准备表面受光限制。局部雾另以盒体步进和面片淡出生成颜色，并完成自身历史过滤。</dd>
<dt>输出</dt><dd>当前表面的受光限制与环境辅助结果 → 后续照明和合成。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">照明</span><a href="#baked-and-listed-lighting">延迟照明与环境反射</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>把烘焙值接入漫反射照明。主光与列表中的局部光计算直接漫反射和高光，探针采样另行生成环境镜面反射。</dd>
<dt>输出</dt><dd>主体照明后的 HDR 颜色 → 后续几何和透明合成。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">合成</span><a href="#character-layer-composition">后续几何、透明与光束合成</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>绘制<a href="#device-display">设备外壳和显示内容</a>、透明衣料与局部特效。合成场景泛光并调色，再把过滤后的<a href="#atmosphere">局部雾</a>与屏幕光束叠到 HDR 颜色上。</dd>
<dt>输出</dt><dd>当前 HDR 颜色、运动及身份信息 → 整帧历史融合。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-history">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">历史</span><a href="#temporal">HDR 历史融合</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>利用运动找到旧表面，以身份和邻域条件判断历史是否可用，限制旧颜色后，与当前颜色融合。</dd>
<dt>输出</dt><dd>稳定后的 HDR 颜色 → 泛光。更新的颜色与身份 → 后续帧。</dd>
</dl>
<p class="rendering-flow-note"><strong>跨帧输入</strong>读取旧颜色和旧身份。完成这些读取后，才能保存新的历史。此处还没有得到最终显示图。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">后处理</span><a href="#output">主视图泛光</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>对高亮颜色进行提取和多尺度处理，准备亮部向周围扩散的贡献。</dd>
<dt>输出</dt><dd>泛光及相关颜色结果 → 后续运动模糊与末段合成。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">后处理</span><a href="#output">运动模糊</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>沿运动矢量采样并累积邻近颜色，让移动物体沿运动方向产生拖影。</dd>
<dt>输出</dt><dd>运动模糊后的颜色 → 最终显示处理。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">显示</span><a href="#output">最终颜色与界面输出</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>完成末段颜色合成与显示转换，再叠加界面等最终内容。</dd>
<dt>输出</dt><dd>最终显示画面，与前面用于时序的 HDR 历史分开理解。</dd>
</dl>
</div>
</li>
</ol>
</details>

### 人物和大厅何时开始同框

<div class="rendering-figures rendering-stages">
<figure><a href="/images/rendering-analysis/zzz/stage-characters.png"><img src="/images/rendering-analysis/zzz/stage-characters.png" alt="主材质早段，人物颜色已经出现，大厅尚未填入。" loading="lazy" width="1200" height="503"></a><figcaption>主材质早段，人物颜色已经出现，大厅尚未填入。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/stage-material.png"><img src="/images/rendering-analysis/zzz/stage-material.png" alt="主材质完成，大厅已写下烘焙照明，人物带有专用着色结果。" loading="lazy" width="1200" height="503"></a><figcaption>主材质完成，大厅已写下烘焙照明，人物带有专用着色结果。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/stage-lighting.png"><img src="/images/rendering-analysis/zzz/stage-lighting.png" alt="延迟照明之后，场景已有主照明，仍未完成全部后续效果。" loading="lazy" width="1200" height="503"></a><figcaption>延迟照明之后，场景已有主照明，仍未完成全部后续效果。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/stage-transparent.png"><img src="/images/rendering-analysis/zzz/stage-transparent.png" alt="后续几何、透明与局部效果之后。" loading="lazy" width="1200" height="503"></a><figcaption>后续几何、透明与局部效果之后。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/stage-temporal.png"><img src="/images/rendering-analysis/zzz/stage-temporal.png" alt="HDR 历史处理的输出。后面仍会继续泛光与显示转换。" loading="lazy" width="1200" height="503"></a><figcaption>HDR 历史处理的输出。后面仍会继续泛光与显示转换。</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/zzz-hall.png"><img src="/images/rendering-analysis/figures/zzz-hall.png" alt="完成显示转换后的大厅，界面在最后叠加。" loading="lazy" width="3440" height="1440"></a><figcaption>完成显示转换后的大厅，界面在最后叠加。</figcaption></figure>
</div>

前五张图在相同的 0 到 1 线性 HDR 范围内预览，最后一张显示完成颜色转换后的结果。留意人物和墙面分别在哪一步变亮，就能理解为什么照明阶段需要区分材质类别。

<span id="surfaces"></span>

<span id="主材质不是一套全图统一的颜色定义"></span>

#### 效果共用的表面颜色、方向与分类

主视图并行写入四张尺寸相同的纹理。读取时先用材质标记区分大厅与角色，同一通道在两种材质里可以承担不同的职责。

| 数据 | 场景材质写入什么 | 脸部路径写入什么 |
|---|---|---|
| HDR 颜色 | 烘焙光等已有光照量 | 已经过阴影与调色的脸部颜色 |
| 表面色／控制图 | 处理后的表面颜色 | 一个材质控制量的重复分量 |
| 材质扩展图 | 表面响应及分支控制 | 压缩屏幕运动及附加标记 |
| 法线图 | 表面朝向及分类信息 | 表面朝向及不同的附加分类 |
| 深度与模板 | 当前可见表面和材质类别 | 角色表面和角色类别 |

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/surface-colour.png"><img src="/images/rendering-analysis/zzz/surface-colour.png" alt="主视图的表面颜色" loading="lazy" width="1000" height="420"></a><figcaption>主视图的表面颜色</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/surface-normal.png"><img src="/images/rendering-analysis/zzz/surface-normal.png" alt="主视图的法线编码" loading="lazy" width="1000" height="420"></a><figcaption>主视图的法线编码</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/surface-lighting.png"><img src="/images/rendering-analysis/zzz/surface-lighting.png" alt="同阶段已保存的光照贡献" loading="lazy" width="1000" height="420"></a><figcaption>同阶段已保存的光照贡献</figcaption></figure>
</div>

颜色、法线与已有光照在此时分别保存。人物在不同目标中的外观并不一致，正是材质分支采用不同输出语义的表现，法线图中的彩色不表示实际涂色。

法线表示表面朝向。当前直接编码的方向满足

$$
C_N=0.5N+0.5,\qquad N=\operatorname{normalize}(2C_N-1)
$$

把带正负号的方向映射到零到一后，才能放入无符号归一化通道。显示成彩色的法线图并非物体底色，读取它的程序会先恢复方向。

在解释纹理通道前先读取材质分类。例如大厅像素可能保存烘焙光，角色像素保存已着色的颜色。若一律按底色解码，就会给角色重复施加照明。材质扩展图同样需要分类解码，避免把脸部的运动信息误读成粗糙度。

<span id="scene-material"></span>

<span id="大厅材质从底色和法线得到压缩烘焙光"></span>

### 大厅表面的配色、凹凸与湿润

看通风口的板缝。近处的凹凸细节跟着模型表面走，明暗的大轮廓还取决于它装在大厅的什么位置。两者使用不同的纹理坐标。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/vent-base-colour.png"><img src="/images/rendering-analysis/zzz/vent-base-colour.png" alt="通风口的基础颜色" loading="lazy" width="768" height="384"></a><figcaption>通风口的基础颜色</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/vent-normal.png"><img src="/images/rendering-analysis/zzz/vent-normal.png" alt="同一材质的法线输入" loading="lazy" width="768" height="384"></a><figcaption>同一材质的法线输入</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/vent-material-mask.png"><img src="/images/rendering-analysis/zzz/vent-material-mask.png" alt="同一材质的控制输入" loading="lazy" width="768" height="384"></a><figcaption>同一材质的控制输入</figcaption></figure>
</div>

底色图中的板缝、标识与法线中的方向变化相互对应，但控制图保存的是数值分区。下面的解码说明它们如何变成表面色、朝向和响应参数。

#### 两套 UV 让材质贴图与烘焙光独立布置

以大厅通风口的材质为例，它读取底色、法线、材质遮罩和一张压缩光照／天空遮蔽贴图。底色使用 sRGB 颜色解释，法线与控制量按线性数值读取，光照贴图为 4096×4096 的压缩纹理。

模型提供两套 UV。第一套定位底色和细节，第二套定位预先计算的光照。每个实例还可以对第二套 UV 做缩放和平移，因此不同摆放实例能够使用自己的光照区域，而不必改变同一份材质底图。

当前实例数据中，位置变换、法线变换、切线方向与负缩放符号、光照 UV 变换分别存在。法线不能简单套用任意位置变换，位置包含平移，方向不应受平移影响，负缩放也会改变切线坐标系的朝向。材质最终收到的是一致的世界空间位置与方向。

#### 法线贴图怎样恢复真实的表面朝向

当前程序并非简单地取贴图 RGB 乘二减一。记法线贴图分量为 $r,g,a$，强度为 $s$

$$
x=(2ra-1)s,\qquad y=(2g-1)s
$$
$$
z=\sqrt{1-\min(x^2+y^2,1)}
$$

随后用世界切线 $T$、几何法线 $N_g$ 和切线符号 $h$ 构造副切线

$$
B=\operatorname{cross}(N_g,T)h
$$
$$
N_s=\operatorname{normalize}(xT+yB+zN_g)
$$

$N_s$ 是供着色使用的细节法线。当前强度为 1，横向分量使用 $r\times a$，因此不能因为纹理采用某种压缩格式就忽略 alpha。平方根中的限制则保证重建量不会因为横向长度略大于一而落入负数。

材质遮罩的 G 通道取反后限制到 0.99，R 通道则乘独立强度。下面的湿润分支还会调整这两个值。按常见的遮蔽、粗糙度、金属度顺序直接套用 RGB 会读错。

#### 湿润从世界环境进入材质

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/wetness-noise.png"><img src="/images/rendering-analysis/zzz/wetness-noise.png" alt="湿润噪声输入" loading="lazy" width="512" height="512"></a><figcaption>湿润噪声输入</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/environment-height.png"><img src="/images/rendering-analysis/zzz/environment-height.png" alt="场景高度输入的单通道预览" loading="lazy" width="512" height="515"></a><figcaption>场景高度输入的单通道预览</figcaption></figure>
</div>

噪声打破大片均匀的湿痕，高度限制积水能影响的表面。两者组合后得到局部湿润权重。

湿润量的来源包括世界水平位置上的噪声、环境高度图的比较结果、当前位置高度和表面朝上程度。它不只存在于物体自己的 UV 贴图中，所以两处使用同一材质的表面也可能收到不同影响。

当前程序用这份影响改变颜色与表面响应，强度较大时，还把切线空间法线拉向 $(0,0,1)$，削弱细节起伏。可以把它理解为同时改变“表面是什么色”和“微小凹凸怎样受光”。

湿润权重越高，法线贴图中的微小起伏就越弱。即使底色不变，表面反射出的灯带也会变得更连续。

<span id="decals"></span>

### 墙面标识与贴花

大厅右侧的标语覆盖在已经绘好的墙面上。贴花绘制先从相机深度恢复墙面的位置，再把这个位置投影到贴花的局部空间里，补入颜色、材质控制和法线。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/decal-before-detail.png"><img src="/images/rendering-analysis/zzz/decal-before-detail.png" alt="贴花写入前，右侧墙面的材质颜色。" loading="lazy" width="700" height="529"></a><figcaption>贴花写入前，右侧墙面的材质颜色。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/decal-after-detail.png"><img src="/images/rendering-analysis/zzz/decal-after-detail.png" alt="贴花写入后，“坚毅勇敢”标语进入材质颜色。" loading="lazy" width="700" height="529"></a><figcaption>贴花写入后，“坚毅勇敢”标语进入材质颜色。</figcaption></figure>
</div>

标语“坚毅勇敢”由贴花写入墙面的材质颜色。对比左右两图，可以看到贴花沿墙面投影，保留了墙体的轮廓。场景照明随后统一处理两者。

#### 从深度找到接收表面，再限制投影范围

程序由屏幕坐标和深度恢复空间位置，先排除朝向条件不符合的表面，再使用贴花实例变换得到局部坐标。只有三个坐标分量都落在零到一内部，像素才继续执行。随后选择投影平面，应用旋转、缩放、平移及纹理坐标变换，查询标语颜色与法线。

#### 颜色和方向各自使用覆盖权重

这条路径向材质颜色、材质扩展和法线输出写入数据。颜色与法线输出都已乘各自覆盖量，后续采用源因子一、目标因子一减源 alpha 的混合

$$
C_{new}=\alpha C_{decal}+(1-\alpha)C_{old}
$$

这里写的是预乘输出与混合状态合起来的结果。法线目标使用自己的方向覆盖量，不能假定它与颜色 alpha 完全相同。已有 HDR 照明也没有被这条像素程序当作新的颜色输出。贴花首先修改待照明的表面，后面的光照着色器再读取这些数据。

<span id="lights"></span><span id="大厅照明烘焙漫反射与实时受光"></span>

<span id="灯光列表先筛屏幕区域再筛深度体积"></span>

## 大厅的照明、反射与雾

### 大厅里哪些光是烘焙的

在墙面和柜台上，漫反射有两类来源。烘焙图提供随摆放位置变化的底光，主方向光和局部光还会实时计算漫反射。若想先看差异，可以直接跳到[逐项关闭的四张对照图](#light-isolation)。

<span id="baked-and-listed-lighting"></span>

#### 把漫反射和镜面分开看

下面以大厅的普通 PBR 表面为例。追踪光照时，把漫反射和镜面分开，再沿各自的输入去找纹理、灯光和阴影。人物的[脸部受光](#face)另有专用计算。

| 照明分项 | 主要来源 | 运行时怎样形成该项 |
|---|---|---|
| 预计算漫反射照明 | 大厅烘焙光图集 | 解码、做法线修正，再与漫反射颜色及环境反射能量分配组合 |
| 空间环境漫反射补充 | 当前绑定的空间照明数据与环境参数 | 按位置、方向和分支求值，接入环境漫反射照明量 |
| 运行时直接漫反射 | 主方向光、列表中的局部光 | 按当前表面位置与法线求受光，乘光色、距离／方向衰减及相应阴影 |
| 运行时直接镜面高光 | 主方向光、列表中的局部光 | 用法线、观察方向、光向、粗糙度和反射率计算镜面响应，再乘该光的可见性与强度 |
| 环境镜面反射 | 局部反射探针 | 按反射方向和粗糙度采样环境颜色，再乘环境 BRDF 权重 |

按这些职责，可以把进入后续遮蔽、雾和显示处理之前的表面颜色概括为

$$
C=C_{\mathrm{diff,pre}}+C_{\mathrm{diff,spatial}}
 +C_{\mathrm{diff,direct}}+C_{\mathrm{spec,direct}}
 +C_{\mathrm{spec,env}}+C_{\mathrm{emission}}
$$

这组公式把光源的贡献拆开。单个像素还要根据所属材质，选择实际参与合成的分项。

##### 烘焙值最终乘的是漫反射颜色

场景材质先把烘焙 RGB 解码，保存在已有照明目标。大厅的后续照明程序读取这份结果，接入相应空间环境补充与调节后，才乘表面材质响应。

记基础色为 $C_b$、当前路径的金属度为 $m$，漫反射颜色与基础镜面反射率分别为

$$
C_d=(1-m)C_b,\qquad F_0=(1-m)\,0.04+mC_b
$$

程序根据法线 $N$ 与观察方向 $V$ 的夹角，以及材质粗糙度查询二维 BRDF 表。当前路径先由平滑度求 $p=\operatorname{clamp}(1-\mathrm{smoothness},0.045,1)$，再以 $\sqrt{\max(N\cdot V,10^{-4})}$ 和 $p$ 定位表中的数据。若查得两个分量为 $A,B$，用于环境反射的 RGB 权重为

$$
F_{env}=A+(B-A)F_0
$$

对当前普通表面路径，经过空间环境查询及运行时调节的照明量记为 $\widetilde E$，其漫反射贡献采用

$$
C_{\mathrm{diff,environment}}
=\widetilde E\,C_d\,(1-F_{env})
$$

烘焙值进入 $\widetilde E$，与漫反射颜色相乘，其中还要扣除分配给环境镜面的权重。金属度趋近 1 时，$C_d$ 趋近零，烘焙漫反射随之减弱，金属外观主要由镜面反射决定。

从读取端能确定的是图集提供预计算的漫反射照明。图集没有保留光线反弹次数，也没有标明每盏灯的贡献，因此无法再把烘焙值拆成直接光和间接光。

##### 局部光的直接漫反射和高光有各自的权重

局部光循环里先计算镜面响应，再加上独立的漫反射项，随后共同乘光色、衰减、受光方向和阴影。将各自参数记为漫反射权重 $d_i$、镜面权重 $s_i$，可整理为

$$
C_{local}=\sum_i I_i\,K_i
\left[d_i C_d+s_i f_{spec}(N,V,\ell_i,\alpha,F_0)\right]
$$

这里 $I_i$ 是光色，$\ell_i$ 是表面指向该光的单位方向，$\alpha=p^2$ 是镜面计算使用的粗糙度参数，$K_i$ 汇总该光的距离、方向、阴影及经过控制的法线受光项。这个整理式突出两条材质响应的组合位置，具体衰减和可见性仍由当前光源参数控制。

这份镜面计算包含法线分布、遮蔽可见性、Fresnel 型反射率以及相应补偿，漫反射颜色独立加到镜面结果上。两项可以分别调节，光源位置固定也仍然可以在运行时求值。

进入屏幕候选列表的 22 条局部光记录有以下权重。

| 参数 | 局部光参数示例 |
|---|---|
| 漫反射权重 | 22 项全部为 1 |
| 镜面权重 | 18 项为 1，1 项为 0.5，3 项为 0 |

例如那三盏镜面权重为零的灯，漫反射权重仍然是 1。一个表面即使看不到它们的高光，也可能被它们照亮。实际还要通过空间筛选和阴影测试。

主方向光另有自己的着色与阴影路径，也会形成直接漫反射和镜面响应。它不需要通过这个局部候选列表查找。

#### 烘焙光为什么不能作为普通颜色直接使用

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/figures/zzz-material-lighting.png"><img src="/images/rendering-analysis/figures/zzz-material-lighting.png" alt="材质阶段，已有光照量" loading="lazy" width="640" height="520"></a><figcaption>材质阶段已写入的光照</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/zzz-material-colour.png"><img src="/images/rendering-analysis/figures/zzz-material-colour.png" alt="同一阶段，表面颜色" loading="lazy" width="640" height="520"></a><figcaption>同一画面中的表面颜色</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/zzz-scene-final.png"><img src="/images/rendering-analysis/figures/zzz-scene-final.png" alt="后续处理完成后的大厅局部" loading="lazy" width="640" height="519"></a><figcaption>显示转换后的大厅局部</figcaption></figure>
</div>

观察 HIA 浮雕、墙板凹处与吧台面。前两张是同阶段的不同输出，一张已有明暗，一张保留配色分区。第三张包含后续照明与显示处理，用于定位大厅的最终外观。这组三图对应的是场景局部。本节烘焙解码公式来自前一节的代表通风口材质，不能将该公式无条件推广到图中每一种墙板和设备。

![大厅的压缩烘焙光图集预览](/images/rendering-analysis/zzz/baked-light-atlas.png)

图中能看到许多按模型表面展开的区域，部分区域已经包含明暗。它是空间表面的图集，没有主相机透视。每个实例通过自己的第二套 UV 选择其中区域。预览显示的是压缩存储值，着色前还需要下面的解码。

压缩贴图的某个颜色分量记为 $u$。先限制上界，再恢复 HDR 光照

$$
u'=\min(u,0.9961),\qquad L_b=\frac{0.5u'}{1-u'}
$$

| 存储值 | 解码后的光照 | 说明 |
|---:|---:|---|
| 0.2 | 0.125 | 较暗的光照 |
| 0.5 | 0.5 | 中间范围 |
| 0.9 | 4.5 | 接近存储上端可表达很亮的光照 |

这个例子中，纹理存下的 0.9 解码后对应 4.5。若把原样本当普通底色显示，亮部的差异会小很多。

程序还按细节法线与几何法线的一致程度修正烘焙结果

$$
k_N=0.3+0.7\operatorname{saturate}
\bigl(N_s\cdot\operatorname{normalize}(N_g)\bigr)
$$
$$
L_{\text{out}}=k_N(L_b+aL_{\text{sky}})I
$$

其中 $a$ 是同一贴图的附加分量，$L_{\text{sky}}$ 是天空附加颜色，$I$ 是光照强度。当前 $I=1$，天空附加颜色为零，但贴图的附加数据仍参与其他输出。

当细节方向与几何方向一致时，修正接近 1，夹角很大时，修正最低保留 0.3。它把贴图带来的局部朝向变化接入已有照明，但不是重新求一套完整动态间接光。

#### 局部光与探针怎样分到空间格子里

主视图先把屏幕分块，再沿深度切层。每个像素只遍历所在格子的局部光和反射探针。

##### 同一个空间格子有两份索引

同一个格子分别保存局部光和反射探针的索引。着色器取出索引后，访问两种布局不同的参数表。

- **局部光**每条记录占 360 字节。着色器按距离、光向和材质参数求出漫反射和镜面项，逐灯累加。
- **反射探针**每条记录占 52 字节。着色器取出位置、范围、朝向和采样索引，再按反射方向查询立方体纹理数组。

构建列表时另用每项 156 字节的候选描述，负责把可能相交的记录分到格子里。

一个光源或探针的包围体可能横跨多个格子。把它的索引写入所有相交的格子，像素着色时就只需遍历所在格子的短列表。

##### 屏幕分区与非均匀深度层

主视图的宽和高分别除以 64 像素，向上取整得到 $54\times23$ 个屏幕块。每块再分 64 层，恰好是 $54\times23\times64=79{,}488$ 个格子。

这些层不是等距切分。近端 $n=0.03$、远端 $f=5000$、比例 $r=1.1$，层边界可整理为

$$
z_k=n+(f-n)\frac{r^k-1}{r^{64}-1}
$$

反过来，由深度求层号

$$
k(z)=\operatorname{clamp}\left(
\left\lfloor\log_r
\left[1+\frac{\max(z-n,0)}{f-n}(r^{64}-1)\right]\right\rfloor,
0,63\right)
$$

近处层薄，远处层厚。在固定层数下，可以给近处可见细节更密的空间划分。这里的距离是引擎世界单位，未换算为米。

##### 候选压紧、排序与精筛

每个工作组有 64 个线程。它们分担输入候选的检查，以工作组宽度为步幅继续遍历后续光源。完整步骤是

1. 用候选的屏幕包围范围与当前分区做粗筛。
2. 将通过的候选压紧到组内候选数组，容量上限为 128。
3. 补齐排序所需范围，使用双调排序网络按索引整理候选。
4. 把候选起止深度映射到层范围。
5. 对每层继续检查候选体积与格子几何是否相交。
6. 写出分类后的索引列表和每格的数量、起始位置。

按索引排序服务于后面的类型与寻址组织，不表示按亮度挑选最重要灯光。候选数组的容量和最终每类每格的计数容量也不同，后者采用 5 位数量，写入计数限制为 31。

每种列表的表头占 32 位。高 5 位表示数量，低 27 位表示起点。

##### 同一组线程如何分两次工作

<figure class="rendering-diagram"><a href="/images/rendering-analysis/zzz/cluster-dataflow.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/zzz/cluster-dataflow.svg" alt="灯光列表的数据流示意，屏幕候选、深度范围、体积精筛与压缩表头" loading="lazy" width="1000" height="1080"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*屏幕分区、深度层与索引表之间的寻址关系。图中演示如何从一个格子找到局部光和探针。*

工作组开始时，线程各自检查不同候选。通过屏幕包围范围检查的候选，通过组内原子加取得互不重复的槽位。同步后才能排序，如果某些线程还在写候选，其他线程已经开始交换元素，排序读到的就不是完整集合。

排序长度向上补到二的幂，空槽写入最大的无符号数。交换时使用无符号比较，这些空槽会被放到末端。双调网络让线程按异或关系找到交换伙伴。每轮交换后的同步，是下一轮能读取上轮结果的前提。这里排序的对象是光源索引，程序没有计算“亮度优先级”。

之后，同一个组里的线程改变职责，每个有效线程负责一个深度层。它先只检查各候选的起止层，统计可能需要的索引数量，再向全局索引池申请空间。**申请数量发生在精筛之前**，因此它是容量预留，最终有效数量可以更少。不能用全局计数器的增长量直接表示真正影响格子的光源数。

一个候选的起始层和结束层各占 8 位。把两个候选打包进一个 32 位整数，解码时按字段移位，再与 `0xff` 做按位与。采用 64 个深度层时，合法层号为 0 到 63。

##### 体积精筛为什么只适合称为保守剔除

程序分批为候选体积建立六个平面。每批处理四个候选，共享暂存区因此容纳 24 个平面。对某个深度格子，由屏幕分区四角的射线和该层前后深度构成八个角点。

对于平面 $p$，把角点 $X_j$ 代入

$$
d_{p,j}=n_p\cdot X_j+b_p,\qquad j=0,\ldots,7
$$

如果八个点全部处于这个平面标记的外侧，整个格子可以排除。只要某个平面做到这一点，就不把该候选写入列表。若六个平面均未排除，候选通过。这里不把外侧固定写成世界坐标的正方向，平面法线在构建时已经按体积朝向调整。

这种检查能证明一部分“不相交”，没有额外检查所有可能的分离轴，因此通过检查不等于证明格子内每个像素都受光。后续着色仍要用当前位置计算距离、方向以及光照衰减或探针混合权重。区域列表的职责是减少遍历量，逐像素照明的职责是算贡献。

##### 列表头、类型基址和三种容量不是同一件事

记压缩表头为 $H$，读取列表时按下式寻址

$$
n=H\mathbin{\gg}27,\qquad
b=H\mathbin{\&}(2^{27}-1)
$$
$$
\text{record}(i)=\text{records}_{type}[\text{indexPool}[b+i]],
\quad 0\leq i<n
$$

写入前先减去各自的类型基址，得到局部索引。灯光和探针各用一个表头，探针列表紧接在灯光列表末尾。读取时按表头选择对应的参数表。

举个例子。若表头的起点为 100、数量为 3，就去索引池读第 100 至 102 项。若读到 $[2,5,9]$，接下来查对应参数表的第 2、5、9 项。

| 限制位置 | 当前规则 | 影响 |
|---|---|---|
| 屏幕候选暂存 | 最多保存 128 项 | 超出槽位的候选不进入后续排序 |
| 全局索引空间申请 | 依据深度范围命中的候选数量 | 为精筛结果预留容量，可能留有空余 |
| 每类表头数量 | 最多编码 31 项 | 着色器只遍历表头记录的数量 |

表头的计数字段最多能表示 31 项。写入前还要限制候选列表的长度，避免临时缓冲越界。按索引排序能让访问顺序稳定，但索引本身不表示亮度。

##### 世界网格是另一套组织

世界空间还存在一条独立列表路径。它按空间格子组织灯光，用组内前缀和为各线程计算输出位置，再由一个线程一次性申请整组的全局区间。

屏幕分区适合从一个可见像素查灯，世界网格则适合从任意空间位置查询附近的光源。两者的坐标和索引基址要分别维护。

<span id="light-isolation"></span>

#### 逐项关掉烘焙光、局部漫反射和局部高光

将烘焙光、局部漫反射和局部镜面分开累加，可以单独控制每一项。图中固定相机和其余光照，观察不同分项对墙板、吧台和地面的影响。

<div class="rendering-figures rendering-stages">
<figure><a href="/images/rendering-analysis/zzz/lighting-components-reference.png"><img src="/images/rendering-analysis/zzz/lighting-components-reference.png" alt="同时启用烘焙光、局部漫反射和局部镜面。" loading="lazy" width="1200" height="503"></a><figcaption>同时启用烘焙光、局部漫反射和局部镜面。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/lighting-no-baked-diffuse.png"><img src="/images/rendering-analysis/zzz/lighting-no-baked-diffuse.png" alt="关闭本路径烘焙 RGB 输入，大厅墙面等区域明显变暗，中央地面仍保留局部光受光。" loading="lazy" width="1200" height="503"></a><figcaption>关闭本路径烘焙 RGB 输入，大厅墙面等区域明显变暗，中央地面仍保留局部光受光。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/lighting-no-local-diffuse.png"><img src="/images/rendering-analysis/zzz/lighting-no-local-diffuse.png" alt="关闭局部光漫反射，中央木色地面和座椅周围变暗，烘焙照明与镜面分项仍保留。" loading="lazy" width="1200" height="503"></a><figcaption>关闭局部光漫反射，中央木色地面和座椅周围变暗，烘焙照明与镜面分项仍保留。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/lighting-no-local-specular.png"><img src="/images/rendering-analysis/zzz/lighting-no-local-specular.png" alt="关闭局部光镜面，地面等表面的局部高光减弱，主光高光与探针环境反射仍保留。" loading="lazy" width="1200" height="503"></a><figcaption>关闭局部光镜面，地面等表面的局部高光减弱，主光高光与探针环境反射仍保留。</figcaption></figure>
</div>

四张图都显示主体照明合成后的颜色，使用相同的 0 到 1 HDR 预览范围。观察 HIA 墙板和吧台时，可以分别辨认底光、局部光覆盖和镜面反射。角色沿用独立的着色流程。

关掉烘焙输入，大片墙面的底光随之改变。只关掉局部漫反射，变化就集中在灯光覆盖的区域。只关掉局部镜面，仍会看到主光高光和探针反射。要解释这部分余亮，还要继续查[环境反射](#reflections)。

<span id="shadows"></span>

<span id="阴影屏幕遮蔽与胶囊遮蔽怎样分工"></span>

### 投影阴影与接触遮蔽

先看墙面的接缝，再看角色脚边。两处都偏暗，却分别能在屏幕空间遮蔽和胶囊遮蔽中找到对应形状。判断是哪一项造成变化，需要看遮蔽结果在照明阶段乘到了哪一部分。

阴影深度从光源方向记录首先遇到的表面。屏幕解析则由相机深度恢复当前可见位置，把该位置投影到光源视角，比较它是否被更近的物体挡住，再把结果转换为当前像素的受光比例。

局部光阴影按子区块放在图集中，主视图相关阴影使用数组等形式。阴影代理可以采用不同于最终可见材质的几何。它负责遮挡关系，不必重复完整材质着色。

角色相关处理还会先写分类，再解析对象级遮挡。分类准备只决定后面的步骤允许影响哪些像素，不等于已经算出阴影强度。

#### 相机深度把屏幕位置重新联系到空间

![当前视图深度预览](/images/rendering-analysis/zzz/screen-depth.png)

深度图保留投影后的编码。这里把 0 到 0.02 映射到黑白两端，方便分辨人物、墙面和道具的前后关系。计算实际距离前要先用投影参数恢复视图空间深度。

屏幕解析使用深度和逆投影关系恢复可见位置，再去光源视图查询。相机深度负责“主相机看到了哪块表面”，阴影深度负责“光源能否看到这块表面”，两者需要经过空间变换才能联系起来。

#### 两种局部遮蔽输入

| 路径 | 主要输入 | 能表达的遮挡信息 |
|---|---|---|
| 屏幕环境遮蔽 | 相机深度、法线、分级深度与历史 | 当前视图中邻近表面形成的局部遮挡 |
| 胶囊遮蔽 | 深度恢复的位置、法线及胶囊线段和半径 | 遮挡物的简化空间形状 |

![胶囊遮蔽结果的单通道预览](/images/rendering-analysis/zzz/capsule-occlusion.png)

结果主要在角色附近形成局部遮挡，其余区域接近未遮蔽值。它不是角色真实阴影的完整最终图，后面还会与其他遮挡和照明一起使用。

胶囊可以理解为线段与半径形成的近似体积。计算当前表面与这些体积的关系，可以补充仅凭可见深度难以表达的近似遮挡。它不是把角色轮廓在屏幕上简单模糊一下。

胶囊遮蔽用简化几何近似角色体积。屏幕遮蔽从深度和法线估计邻近表面的遮挡，在半分辨率下积分，再单独过滤和累积历史。

<span id="screen-ao-details"></span>

#### 屏幕遮蔽的方向搜索与历史过滤

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/screen-ao.png"><img src="/images/rendering-analysis/zzz/screen-ao.png" alt="屏幕遮蔽输出，零到一标尺，暗色表示较强遮蔽。" loading="lazy" width="1200" height="503"></a><figcaption>屏幕遮蔽输出，零到一标尺，暗色表示较强遮蔽。</figcaption></figure>
</div>

全分辨率屏幕遮蔽图按 0 到 1 显示。可以在墙板接缝、台面与座椅附近看到较暗的细边。

屏幕遮蔽分四步完成

| 步骤 | 做什么 | 交给下一步的数据 |
|---|---|---|
| 搜索遮挡边界 | 从深度恢复相邻位置，沿四个方向的正负两侧搜索。当前程序展开了 40 次分级深度采样 | 每方向两侧的角度边界，以半精度成对打包 |
| 结合表面方向积分 | 解包角度，与当前法线一起积分，从邻近样本按相对深度差加权 | 半分辨率遮蔽标量 |
| 稳定遮蔽历史 | 由当前深度及前后变换重投影旧遮蔽，再限制到当前邻域范围 | 新的半分辨率遮蔽历史 |
| 恢复主视图尺寸 | 联合主视图深度、半分辨率深度与法线读取结果 | 3432×1440 的遮蔽输入 |

搜索方向包含像素位置与帧状态引入的扰动。搜索半径也先由空间参数和深度换算到屏幕尺度，该路径将其限制在 5 到 512 的采样像素范围。第一步保存的是遮挡角度，随后才结合表面法线得到遮蔽，不能把打包目标直接作为普通灰度 AO 使用。

这份历史处理有独立于整帧抗锯齿的规则。令当前中心遮蔽为 $A_c$，中心及四个对角样本的最小、最大值为 $A_{min},A_{max}$，重投影旧值为 $A_h$

$$
A'_h=\operatorname{clamp}(A_h,A_{min}-0.05,A_{max}+0.05)
$$
$$
A_{new}=0.4A_c+0.6A'_h
$$

将旧值夹在当前邻域的上下界之间，再以 0.6 的权重混入。这样可以先稳定遮蔽量，让后面的 HDR 时序抗锯齿处理合成后的亮度变化。

#### 阴影和 AO 调节哪些部分

主光和局部光的阴影在各自直接光路径中限制对应光源的贡献。后面的合成还会将已有照明与环境镜面反射组合，应用屏幕及胶囊遮蔽的调节，再处理雾。

程序先从已有颜色中取出自发光，对其余照明与反射施加遮蔽，再加回自发光。主光的遮挡状态也会调节遮蔽强度。直接给整幅图乘一次 AO 会连灯带一起压暗。

<span id="reflections"></span><span id="大厅反射镜像与环境高光"></span>

### 镜像视图和探针各画出了什么

大厅里有两种反射输入。一种从镜像相机重新画场景，另一种沿反射方向查询立方体贴图。检查某块地面的倒影时，还要看它的材质最终选了哪一种。

<span id="反射与调色具有独立的数据来源"></span>

#### 镜像视点重新绘制可见场景

镜像视点重新执行几何、深度、照明、透明与调色。从这个视点能看见的表面可能被主相机遮住，所以翻转主画面无法得到相同结果。

#### 局部探针与镜像输入的区别

镜像视图记录从另一个相机看见的场景，立方体探针则按方向保存周围的颜色。[局部光与探针列表](#lights)确定当前像素附近有哪些探针可用。两路输入之间的取舍还要查各自的材质。

#### 探针接入的是环境镜面分项

着色器先用当前法线和观察方向构造反射方向，根据材质粗糙度选择采样层级，再按空间覆盖权重混合局部立方体纹理。当前结果先保存到半分辨率环境反射颜色中，后续全分辨率合成再乘上[照明分项中定义的](#baked-and-listed-lighting)环境 BRDF 权重

$$
C_{\mathrm{spec,env}}=L_{probe}\,F_{env}
$$

因此，即使局部光的镜面权重为零，表面仍可能通过探针呈现环境反射，关闭局部光高光也不等于把所有镜面贡献都关掉。探针颜色可以来自预先准备的数据，运行时进行的是当前位置、反射方向、采样层级和材质权重的求值。

<span id="device-display"></span>

### 设备外壳与显示画面

中央设备的外壳和显示屏共享一处轮廓，颜色来源却不同。外壳按材质和光线计算，屏幕内容可以定位到图集中的一个 150 × 94 像素矩形。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/device-colour-geometry.png"><img src="/images/rendering-analysis/zzz/device-colour-geometry.png" alt="后续颜色阶段的线框定位，分析对象仍为中央圆形设备。" loading="lazy" width="1200" height="503"></a><figcaption>后续颜色阶段的线框定位，分析对象仍为中央圆形设备。</figcaption></figure>
</div>

#### 早期建立表面，后续补齐颜色

设备的表面准备和颜色绘制复用同一套顶点与索引。第一遍采样法线，写入编码后的世界方向，并初始化颜色与控制通道。第二遍沿用这套几何，分别处理外壳受光和屏幕图案。

| 阶段 | 读取与计算 | 实际写入 |
|---|---|---|
| 表面准备 | 用网格区域标记选择法线输入，转换为世界方向 | 材质相关目标与法线。这里尚无完整设备颜色 |
| 后续颜色 | 底色、材质控制、法线、烘焙光、局部光、反射探针及显示内容 | 当前 HDR 颜色 |

#### 外壳的贴图通道怎样参加受光

颜色阶段绑定了两组材质输入，一组底色、法线与控制图均为 2048×2048。另一组底色为 32×32、控制图为 128×128，并使用默认法线。由几何传入的区域标记在两组之间选择，不能把小尺寸输入当成大图的某一级缩略图。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/device-base.png"><img src="/images/rendering-analysis/zzz/device-base.png" alt="设备的 2K 底色图集。图案位置对应模型 UV，不是屏幕最终画面。" loading="lazy" width="768" height="768"></a><figcaption>设备的 2K 底色图集。图案位置对应模型 UV，不是屏幕最终画面。</figcaption></figure>
</div>

控制图 R 调节金属度 $m$，底色 $C$ 随之参与构造法向入射反射率

$$
F_0=(1-m)\,0.04+mC
$$

G 经材质缩放后控制感知粗糙度，$r=1-(1-G)s_r$，先限制下限为 0.01，进入镜面计算前再限制到 0.045—1。当前两组缩放 $s_r$ 都为一，因此进入该计算的是 $\operatorname{clamp}(G,0.045,1)$。后面还会使用它的平方与四次方。法线输入使用 R、G、A，先由 $x=2RA-1$、$y=2G-1$ 恢复两个分量，再令 $z=\sqrt{1-\min(1,x^2+y^2)}$，最后通过网格方向基转换并归一化。

在另一材质区域，控制图 B 还可以调节随底色生成的自发光。当前该开关开启，发光色乘数为白色，因此这一路为 $E=B_{control}C$。它与后面的显示图集分支分开。法线图 B 与控制图 B 是不同输入，也不能因通道字母相同而混用。

这组材质仍接入烘焙漫反射、运行时局部光与探针镜面反射。显示内容是另一路颜色贡献，不能用屏幕的亮暗替代外壳的金属、粗糙度和受光计算。两类照明的职责见[烘焙光与运行时求值](#baked-and-listed-lighting)。

#### 显示内容来自图集内的一个矩形

把多幅显示内容排进一张 1024×1024 的图集。每幅画面只需记录起点和宽高，像素着色器就能把设备屏幕的局部 UV 映射到指定区域。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/device-sequence-atlas.png"><img src="/images/rendering-analysis/zzz/device-sequence-atlas.png" alt="实际显示序列图集，原尺寸 1024×1024。" loading="lazy" width="768" height="768"></a><figcaption>实际显示序列图集，原尺寸 1024×1024。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/device-sequence-patch.png"><img src="/images/rendering-analysis/zzz/device-sequence-patch.png" alt="显示区域对应的 150×94 图块。" loading="lazy" width="600" height="376"></a><figcaption>显示区域对应的 150×94 图块。</figcaption></figure>
</div>

以一个 150×94 的图块为例，局部 UV 到图集 UV 的映射为

$$
uv_{display}=uv\odot(0.146484375,0.091796875)
 +(0.5859375,0.08203125)
$$

把上式乘以 1024，矩形起点约为 $(600,84)$，宽 150、高 94。这里沿用着色器的 UV 方向，预览图显示时调整过纵向朝向。

取样后先乘显示颜色，再按图块 alpha 组织覆盖。当前颜色乘数为白色，色相／饱和度／明度的额外偏移均为零，对比度缩放为一。第二显示层绑定黑色默认输入，不提供额外 RGB。程序支持更多图层混合和颜色调整，但当前参数并未启用那些变化。

切换画面时，更新图块的缩放与偏移即可。若使用双线性过滤，在图块边缘留出保护像素能减少相邻内容串色。

#### 显示贡献与目标 alpha 的含义

材质参数可以控制显示贡献在局部颜色变换之前或之后加入。当前选择后加，整条颜色输出的 alpha 固定为零。此绘制的 RGB 混合因子为“源一、背景乘源 alpha”，因此在通过深度测试的像素上

$$
C_{new}=C_{device}+0\,C_{old}=C_{device}
$$

此处输出 alpha 为零，背景系数也为零，屏幕仍能显示源 RGB 中的发光、材质受光和空气效果。

<span id="atmosphere"></span>

### 大厅雾与空气合成

沿大厅里的一小片雾往回查，能找到两种来源。盒体内的雾沿视线积分，另外几片柔和亮色直接画在面片上。它们先写到 1920 × 805 的浮点目标，单独做历史过滤，最后才加到场景 HDR 上。

<figure class="rendering-diagram"><a href="/images/rendering-analysis/zzz/local-fog-flow.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/zzz/local-fog-flow.svg" alt="大厅局部雾，两种生成方式，共用颜色历史" loading="lazy" width="1120" height="694"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

#### 盒体限定空气范围，深度限定可见长度

体积路径用盒体几何限定屏幕覆盖。像素程序把相机和视线变换到局部空间，求与盒子的交点，再读取场景深度，将积分终点限制在可见表面之前。深度查询包含四组 Gather，共 16 个深度值，从中取得约束，避免粗分辨率雾直接穿过前景物体。

没有有效视线区间就返回零。存在区间时，步长为

$$
h=\max(0.01,0.25s)+\frac{\max(0,\ell)}{64}
$$

其中 $\ell$ 是截断后的视线区间长度，$s$ 为局部体积的步长参数。例如，两个局部体积的 $s$ 分别为 5 和 0.5，对应固定步长部分 1.25 和 0.125，长区间再增加 $\ell/64$。实际步数可以变化，程序另将遍历区间限制在至多 100 个步长，并允许提前结束。

起点加入随屏幕位置和帧状态变化的抖动，使相邻像素不总在同一组平面取样。后面的历史融合负责稳定这些取样差异。

#### 空气受光使用方向权重和阴影比较

局部体积雾用主光颜色、局部体积颜色和以下方向项形成散射颜色 $I$

$$
I=C_{light}\odot C_{volume}
\left[1+g\max(\hat v\cdot\hat l,0)^2\right]
$$

$\hat v$ 是视线方向，$\hat l$ 是光线方向。调节 $g$ 可以改变顺光与逆光方向上的散射强度。两种局部雾分别取 0.1 和 1.1。

沿线样本根据覆盖范围选择阴影层，再作深度比较，得到受光比例 $S$。单步衰减系数和状态更新为

$$
q=2^{-0.144269511\rho h}=e^{-0.1\rho h}
$$
$$
L_{next}=L+T\,S\,I(1-q),\qquad T_{next}=Tq
$$

初始 $L=0,T=1$。两种雾的密度参数 $\rho$ 分别为 0.125 和 0.0875。**只在 $S>0.01$ 时更新状态。** 深阴影中同时跳过颜色和透射率更新，可以减少计算，但也会略去被遮挡区间的消光。$T<0.05$ 时剩余贡献较小，可以提前退出。

体积输出 alpha 为 $\max(T,a_{min})$，两组下限分别为 0.1 和 0.35。当前 RGB 混合为“源 alpha、背景一”。于是加入局部雾颜色目标的是 $\max(T,a_{min})L$。这个目标采用 R11G11B10 浮点格式，只保存 RGB，未把 $T$ 作为第四通道留给最后合成。

#### 面片路径用径向衰减补充局部颜色

使用面片生成局部雾时，可以按下面的方式计算覆盖权重

$$
w=0.15\,[\operatorname{saturate}(1-ar^2)]^2
\operatorname{saturate}(z_{scene}-z_{plane})
\min\left[\left(\frac{d_{camera}}4\right)^2,1\right]
$$

$r$ 来自面片的局部径向坐标，深度差在恢复后的深度空间比较，当前交界偏移为零。两组 $a$ 为 0.16 和约 0.08163，对应局部径向支持范围 2.5 和 3.5。最后一项让靠近相机的面片平缓消失。

这条路径输出 $(wC,w)$，以“源一、背景一减源 alpha”混合，故 $F_{new}=wC+(1-w)F_{old}$。它没有执行前面的盒内多步积分。把两条路径一并叫作体积光，会掩盖它们在空间覆盖、深度交界和颜色组合上的差别。

#### 独立历史只稳定雾颜色

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/fog-current-detail.png"><img src="/images/rendering-analysis/zzz/fog-current-detail.png" alt="局部盒体与面片绘制后的雾颜色，HDR 预览范围 0—0.03。" loading="lazy" width="1200" height="503"></a><figcaption>局部盒体与面片绘制后的雾颜色，HDR 预览范围 0—0.03。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/fog-resolved-detail.png"><img src="/images/rendering-analysis/zzz/fog-resolved-detail.png" alt="重投影与三点范围约束后的雾颜色，相同预览范围。" loading="lazy" width="1200" height="503"></a><figcaption>重投影与三点范围约束后的雾颜色，相同预览范围。</figcaption></figure>
</div>

两图分别为局部绘制后的雾和历史过滤结果，均使用零到 0.03 的 HDR 预览范围，使较弱的冷色斜向分布可读，高于范围的部分会截亮。黑色表示该颜色目标中贡献较小，图里的明暗不表示几何深度。

过滤阶段使用深度重建位置，投影到旧视图后读取历史雾 $H$。当前邻域由中心及偏移 $(-1,-1)$、$(1,1)$ 的两个样本组成，按通道求最小／最大值，将历史夹在其中

$$
F_{new}=0.2F_{current}+0.8\operatorname{clamp}(H,F_{min},F_{max})
$$

这一步用三个当前样本限定历史雾色。整帧颜色稍后还会做自己的时序处理。

#### 最后合成的是加色雾

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/fog-composite-before.png"><img src="/images/rendering-analysis/zzz/fog-composite-before.png" alt="局部雾全屏合成之前，HDR 预览范围 0—1。" loading="lazy" width="1200" height="503"></a><figcaption>局部雾全屏合成之前，HDR 预览范围 0—1。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/fog-composite-after.png"><img src="/images/rendering-analysis/zzz/fog-composite-after.png" alt="局部雾全屏加色之后，相同预览范围。" loading="lazy" width="1200" height="503"></a><figcaption>局部雾全屏加色之后，相同预览范围。</figcaption></figure>
</div>

将过滤后的雾色加到已有的场景颜色上。观察右侧空气和灯带附近，雾让局部亮度和色调发生变化，墙面的受光分区仍然清晰。

该次全屏绘制的 RGB 混合为“源一、背景一”，因此

$$
C_{out}=C_{scene}+F_{filtered}
$$

$T$ 已在体积循环里影响每一段的散射贡献。全屏合成时只把雾色加到背景上，不再给背景乘一次 $T$。材质内部的距离雾和高度雾另算。

<span id="light-shafts"></span>

### 用径向采样模拟屏幕光束

大厅流程包含一条屏幕光束链。它先从场景颜色附近取四个样本，结合相机深度与阈值生成二值遮挡图，再沿屏幕中的光源中心到当前像素的连线采样，形成径向扩散结果。

当前阈值为 0.5，径向采样数量为 128，程序上限同样是 128。采样位置可概括为

$$
u_k=c+(u-c)\left(1-\frac{k}{n-1}+0.025\xi\right)
$$

$c$ 为光源的屏幕位置，$u$ 为当前像素，$\xi$ 为由像素坐标生成的扰动。结果还经过长宽比修正的径向衰减、屏幕边界淡出、光束颜色和强度调节。它以屏幕遮挡图为输入，与前面查询空气介质的雾路径分别理解。

当遮挡图上的采样值全部为零时，沿整条射线累加的结果也为零。把光束和泛光分开合成，能让灯带保留光晕，同时避免在遮挡区域产生额外的放射条纹。

<span id="character-shape"></span><span id="人物形变与翼部轮廓"></span>

## 蕾米的形变、受光与分层

### 翼片轮廓怎样随观察距离变化

先看两侧垂下来的翼片。一处轮廓变化可能来自移动已有顶点，也可能来自在边上插入新顶点。前者读取形态增量，后者会改写连接这些点的索引。

<span id="character-geometry"></span>

<span id="蕾米几何稀疏形态增量与方向数据一起更新"></span>

#### 形态混合同时更新位置和方向

形态混合的输入只保存受到影响的顶点。每条记录包含目标位置以及位置、法线、切线三组增量。一条记录为 40 字节。这个布局使工作量由受影响顶点数决定，而不需要为每个目标重新遍历整张网格。

用一个形态目标表示，更新为

$$
P'=P+w\Delta P,\quad N'=N+w\Delta N,\quad T'=T+w\Delta T
$$

$w$ 为当前权重，三组增量分别对应形状与方向。改变位置后同步改变方向，是为了让后续着色能够跟随变形，而不是在新轮廓上继续使用旧受光方向。

~~~text
为受影响顶点分配工作
    → 读取目标顶点的已有值
    → 按形态权重累加位置、法线与切线增量
    → 将更新后的顶点交给后续几何处理
~~~

这段计算本身没有在累加后归一化方向，也没有原子浮点累加。因此，输出必须先拥有基础值，可能同时改同一顶点的任务必须由数据组织或执行顺序避免写入冲突。不能把顺序形态调用任意并成一个同时写的任务。

可见绘制、阴影和镜像都需要与当前形状一致。不同视图不一定使用完全相同的材质，但不能随意混用不同时间点的角色几何。

<span id="wing-subdivision"></span>

<span id="翼部细分屏幕尺度边规则与新三角形"></span>

#### 翼部怎样按观察尺度细分

翼部计算实际生成新顶点与连接关系，职责分为细分强度、边位置和索引生成。输入顶点与输出顶点的布局不同，前者为 40 字节，后者为 48 字节，后续读取必须使用新的布局。

##### 由距离和投影尺度决定细分强度

把顶点到参考位置的距离记为 $d$，几何尺度为 $g$，投影比例为 $p$

$$
s_{\text{screen}}=\frac{g}{d}p
$$
$$
w_d=\operatorname{saturate}\bigl((s_{\text{screen}}-s_0)k\bigr)
$$
$$
w_{\text{split}}=\min\left(\frac{q}{63},\,w_d b\right)
$$

$q$ 为预存的 6 位强度，$b$ 是分支倍率。代表调用中 $p$ 约为 1978.18，起始阈值 $s_0$ 约为 0.7，过渡斜率 $k$ 约为 5，分支倍率可取 1 或 3。

距离增大，屏幕尺度下降，细分强度便可能减小，预存强度又为每条边保留上限。这个控制直接联系当前观察尺度，区别于把网格始终保留成固定高密度。

##### 中点、平滑候选与方向约束

对一条边，端点记为 $A,B$，两侧相邻三角形的对面点记为 $C,D$。中点和平滑候选为

$$
M=\frac{A+B}{2},\qquad
Q=\frac38(A+B)+\frac18(C+D)
$$

完整邻接条件下，第二式与 Loop 边规则一致。程序根据边强度在 $M$ 与 $Q$ 之间插值。缺少邻接或条件不同的边，不应机械套用同一平滑规则。

一条受控制标记影响的分支还把 $Q-M$ 投影到指定方向，再加回中点。它约束新点允许移动的方向，因此“标准 Loop 细分”不足以描述整个过程。

##### 新三角形怎样分配输出空间

原三角形根据需要拆分的边数，生成一到四个三角形。额外索引数等于拆边数乘三。

每组 64 个线程先汇总组内额外索引数，由一个线程向全局计数器申请整组连续区间，再由各线程按组内偏移写入。这样避免每个线程都单独申请全局空间。同步点保证计数与写入顺序一致。

##### 索引生成的两级分配与同步

<figure class="rendering-diagram"><a href="/images/rendering-analysis/zzz/subdivision-allocation.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/zzz/subdivision-allocation.svg" alt="翼部细分示意，边拆分改变三角形数量，组内申请与全局申请分别分配索引区间" loading="lazy" width="1000" height="880"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*拓扑与内存分配示意。上半图显示典型连接关系，下半图使用假设计数，不表示当前帧每个三角形的实际拆分次数。*

是否拆边并非只看浮点值是否非零，索引生成程序用 $w_{\text{split}}>0.001$ 判断三条边。记通过的边数为 $k$，生成三角形数为 $1+k$。原三角形对应的三个索引槽继续用于第一个输出三角形，其他三角形才进入追加区域

$$
N_{\text{tri}}=1+k,\qquad
N_{\text{append}}=3k,\qquad k\in\{0,1,2,3\}
$$

因此，不拆边时无需申请追加空间，三条边都拆分时，原三个槽位外再申请九个索引。新点的位置已经由边处理阶段写好，这一阶段主要读取新点索引并组合连接关系，不能把“产生顶点”和“产生索引”合并成一次无依赖的写入。

分配索引的伪代码如下

~~~text
组内计数清零 → 全组同步
有效线程：localOffset = 原子增加组内计数(3 × 拆边数)
全组同步
一个线程：groupBase = 原子增加全局计数(组内总数)
全组同步
有效线程：写原有三个槽；追加部分从 groupBase + localOffset 开始
~~~

这里的组内偏移来自原子加的返回值，并非按三角形编号固定排序的前缀和。假设四个任务依次取得 $[0,3,9,6]$ 个追加索引，可以得到总数 18，以及互不重叠的四段空间，并行到达顺序不同，各段在缓冲中的排列也可以不同，只要每段和对应三角形的写入一致即可。

最后一个工作组可能不足 64 个有效任务。无效线程仍要经过组内同步点再退出，否则其他线程可能无法完成同步。

细分先写边权重，再生成新顶点，最后写出三角形索引。镜像在主视图细分之前就已完成，因此使用较早准备的几何。主视图随后使用新的顶点和索引绘制翼片。

<span id="wing-shading"></span>

### 翼部花纹与背向受光

细分决定翼片的轮廓。背光时翼片内部的花纹还会改变明暗，这部分要看像素着色器怎样使用花纹的三个通道。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/wing-material-geometry.png"><img src="/images/rendering-analysis/zzz/wing-material-geometry.png" alt="黄色线框标出翼部网格的覆盖范围。" loading="lazy" width="650" height="850"></a><figcaption>黄色线框标出翼部网格的覆盖范围。</figcaption></figure>
</div>

黄色线框标出两侧垂落的翼片。翼片使用独立网格，能沿自己的 UV 展开花纹并控制背向受光。

#### 花纹控制的是受光形状与指数颜色调制

把花纹三个分量记为 $T_R,T_G,T_B$，材质此前算出的表面色记为 $C$，背向受光项记为 $q$。当前程序中的两组关键关系为

$$
q=\operatorname{saturate}(-L\cdot N_t),\qquad
g=10T_G q^{30T_B}
$$
$$
a=\exp[-10T_R(1-C)]
$$

$L$ 与 $N_t$ 是当前程序用于这一分支的光向和调整后的表面方向。蓝色分量改变背向响应的集中程度，绿色控制其强度，红色控制按颜色分量计算的指数调制。程序再结合已有阴影权重，以形如 $1+g\,a\,k_{shadow}$ 的倍率调节先前照明，之后继续角色明暗、边缘色和最终调色。

背光改变花纹参与混合的权重，让薄翼透出明亮的纹理。只需采样翼片自身的图案与受光控制图，就能得到这种颜色变化，无需沿折射方向读取背景。

<span id="character-material-routing"></span>

<span id="头发材质区域表细节法线与实体光照怎样汇合"></span>

### 头发的分区明暗与高光

观察发束时，先把控制图的红通道与法线图的蓝通道分开看。前者决定采用哪组参数，后者还参与塑造高光。

D、N、M、A 沿用[头发贴图表](#hair-textures)的命名。

#### M 图的红色通道选择五套区域参数

程序读取 M 图后，将分量重排为 B、R、G。随后拿原始 R 与 0.2、0.4、0.6、0.8 比较，按区间选择漫反射颜色、阴影权重、高光颜色、边缘光颜色及若干响应参数。

| 原始 M.R 范围 | 选择的区域 | 随区域切换的内容 |
|---|---|---|
| 小于 0.2 | 最低区间 | 一组颜色、阴影与高光参数 |
| 0.2 到 0.4 | 第二个区间 | 另一组完整参数 |
| 0.4 到 0.6 | 中间区间 | 可使用不同的高光宽度与分支 |
| 0.6 到 0.8 | 第四个区间 | 独立的漫反射、高光和边缘色 |
| 不小于 0.8 | 最高区间 | 默认高区间参数 |

头发 M 图的 R 通道大多落在最高区间。着色器能选五组参数，但这张头发纹理主要用到其中一组。彩色预览里显眼的蓝色变化属于另一个分量。

另一个选择量可以写为

$$
r=\max\bigl(0,4-\lfloor5M_r\rfloor\bigr)
$$

着色器根据区域码从实体参数中选择附加光照。同一块网格里可以有多个受光区域，改变区域码就能在材质内部切换光照参数。

M.G 乘材质强度后参与表面颜色与照明控制，M.B 参与高光。另一张 A 图中的 B、G 分量还控制边缘光和高光。

#### 法线重建保留双面与编码偏移

头发法线图的 XY 先按下式恢复

$$
n_{xy}=s\bigl(2\operatorname{saturate}(N_{tex,xy})-1.004\bigr),
\qquad
n_z=\sqrt{1-\min(n_x^2+n_y^2,1)}
$$

取 $s=1$ 时保留原始法线强度。将 Z 分量乘以正反面符号，再用切线、副切线和几何法线构建世界方向并归一化。解码中的 1.004 用于修正偏移，若改为 1，接近平坦的法线会略微偏转。

贴图存储的第三个分量没有直接用作上述重建 Z，而是保留给后面的高光分支。一处区域控制会先计算 $\operatorname{saturate}(1.5(2N_{tex,z}-1)-0.5)$，再与半角方向和 M 图的控制量共同形成高光形状。这解释了为什么“把 RGB 全部当作标准切线法线”会丢失材质功能。

#### 正反面可以选不同 UV

底色与方向纹理的坐标选择由正反面、备用坐标和材质开关共同决定。当前头发的备用 UV 开关为零，使用主坐标。另一组身体材质的背面备用 UV 开关为一。两组身体绘制还关闭了面剔除，因此背面确实是需要处理的输入情形。

关闭面剔除允许背面进入像素阶段，背面该从哪里取色仍由着色器选用的 UV 决定。

#### 实体光照先按距离混合，再参与区域材质

头发路径从实体表选出光源位置、作用范围、颜色和混合控制。表面到该位置的距离为 $d$，范围为 $R$，一项距离控制为

$$
f=\max(0,1-d^2/R^2),\qquad
C_e=\operatorname{lerp}(C_{fallback},C_{entity},f)
$$

它让实体颜色在范围内逐步接入，而不是在边界处突然开关。后面还读取实体的环境与直接贡献，并根据区域选择使用哪一组。实体记录是角色受光的输入，不能简单等同于场景里所有灯光的逐像素列表。

照明亮度还有独立的压缩。若亮度 $Y$ 超过区间起点 $a$，当前曲线可整理为

$$
Y'=b-\frac{(b-a)^2}{Y+b-2a};\qquad Y<a\text{ 时保持 }Y
$$

它在起点附近连接原亮度，较大亮度逐渐接近 $b$。程序再由 $Y'/(Y+10^{-4})$ 得到缩放。颜色、区域高光与边缘光随后继续组合。因此控制纹理、高光分区、实体光和亮度压缩是在不同环节发挥作用的。

<span id="face"></span><span id="脸部的受光与阴影颜色"></span>

<span id="脸部专用颜色阴影与分类共同决定结果"></span>

### 脸上的暗部来自哪张阴影图

脸部的明暗边界受两种遮挡影响。大厅环境阴影缓存描述建筑与道具挡住的光，角色专用阴影图描述角色各部件之间的遮挡。两个查询使用不同的坐标变换和深度偏移。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/face-base-colour.png"><img src="/images/rendering-analysis/zzz/face-base-colour.png" alt="蕾米脸部与眼部的颜色图案" loading="lazy" width="768" height="768"></a><figcaption>蕾米脸部与眼部的颜色图案</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/face-light-control.png"><img src="/images/rendering-analysis/zzz/face-light-control.png" alt="脸部光照控制输入的 RGB 预览" loading="lazy" width="512" height="512"></a><figcaption>脸部光照控制输入的 RGB 预览</figcaption></figure>
</div>

脸部图案在 UV 展开中保存皮肤、眼睛等区域，光照控制图则编码另一组数值。其绿色和黄色是通道显示，不能当作脸上实际光源的颜色。

脸部写出的 HDR RGB 已经包括阴影、实体照明与材质调色。它同时写出控制量、法线与运动，供后续整帧处理继续使用。

#### 怎样合并环境阴影与角色投影

先求出当前表面在光源空间里的位置。环境阴影按覆盖范围选择级联，角色投影则把位置映射到角色占用的阴影子区域。两条路径各自返回一个受光比例，再交给材质的明暗控制。

当发梢没有遮住脸颊时，角色投影的比较结果为全亮。此时环境阴影仍可以压暗脸颊。要在独立角色预览里保留这种效果，需要给环境阴影提供相应的场景遮挡物。

#### 九点阴影比较具体怎样取样

脸部读取附加阴影深度以及主视图相关的级联阴影。附加路径先沿法线偏移表面，变换到光源空间，再映射到阴影子区域，进行九次比较采样。

以一个纹素为单位，采样位置包括中心、四个对角和四个轴向点

$$
(0,0),\quad(\pm1,\pm1),\quad
(\pm\sqrt2,0),\quad(0,\pm\sqrt2)
$$

当前附加深度图为 2048×2048，基础纹理偏移是 $1/2048$。通过率约为九个比较结果之和乘 0.1111。每次比较返回的是“该位置是否受遮挡”的过滤结果，不是直接把深度值当作阴影灰度。

沿法线偏移改变实际比较的位置，多点采样使边界形成过渡。通过率之后还会与材质遮蔽、强度和开关组合，不能把这条阴影无条件乘到所有脸部颜色上。

环境缓存按表面到参考中心的距离选择覆盖层。采样坐标落在有效区域内时，比较多处深度并合成受光比例，避免让单个阴影纹素决定整条边界。

#### 脸部阴影怎样改变色相和明度

脸部还包含 HSV 型变换，由颜色最大和最小分量得到明度、饱和度相关量，再调整阴影用色并重建 RGB。这使阴影里的色相与饱和度能够受材质控制，不能只用“底色乘统一阴影色”概括。

若材质还需要腮红或表情图案，可以在叠加分支采样额外贴图。关闭该分支时直接沿用脸部底色与光照控制图。

#### 分类写入和脸部颜色写入分开

脸部主着色会更新可见深度与角色分类。另一条阴影分类路径只检查已有角色位，再写一个附加状态位，保留颜色和其他分类。眼睛又使用不同的写入方式。

| 路径 | 深度职责 | 颜色与分类职责 |
|---|---|---|
| 脸部主着色 | 测试并更新当前表面 | 写专用颜色、法线和材质数据，建立角色类别 |
| 阴影分类准备 | 测试已有表面，不更新深度 | 只附加局部分类状态 |
| 眼睛绘制 | 测试已有表面，不更新深度 | 合成眼部颜色，按目标分别保留或覆盖数据 |

<span id="eyes"></span><span id="眼睛的颜色层次与合成"></span>

<span id="眼睛预乘合成与角色颜色查找表"></span>

### 蕾米的眼睛怎样叠到脸上

先画出脸部底色，再用独立的眼部几何覆盖虹膜、瞳孔和高光。眼白边缘带有部分透明像素，源颜色是否已经乘过透明度，会直接影响这圈边缘的亮度。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/figures/zzz-eye-before.png"><img src="/images/rendering-analysis/figures/zzz-eye-before.png" alt="眼睛颜色合成之前" loading="lazy" width="520" height="468"></a><figcaption>眼睛绘制前的脸部</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/zzz-eye-after.png"><img src="/images/rendering-analysis/figures/zzz-eye-after.png" alt="合成之后，紫色虹膜、瞳孔与亮点" loading="lazy" width="520" height="468"></a><figcaption>虹膜、瞳孔和亮点已写入</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/zzz-face-final.png"><img src="/images/rendering-analysis/figures/zzz-face-final.png" alt="完成后续处理的脸部" loading="lazy" width="520" height="466"></a><figcaption>叠入刘海并完成全局调色</figcaption></figure>
</div>

前两图展示眼部合成的输入与输出。最后一图还经过刘海混合和全局调色，因此眼线的对比度与前两图不同。

#### 预乘规则为什么必须与输出一致

设眼睛计算出的颜色为 $E$，覆盖率为 $\alpha$，已有脸部颜色为 $B$。程序输出已经乘过覆盖率的 $P=\alpha E$，随后采用

$$
C=P+(1-\alpha)B
$$

以覆盖率 0.5 的边缘为例。源 RGB 里已有 $0.5E$，正确结果是 $0.5E+0.5B$。如果再给源颜色乘一遍覆盖率，就只剩 $0.25E+0.5B$，眼白边缘会出现不该有的暗线。

眼部绘制保留底层法线和一张材质扩展图，只更新颜色及另一张材质控制图。这样就能补上眼睛的图案，同时沿用脸部曲面的受光方向。

#### 三维颜色表怎样放进二维纹理

![角色颜色查找表的二维条带](/images/rendering-analysis/zzz/character-colour-lut.png)

这张 1024 × 32 的颜色查找表（LUT）把 $32^3$ 个颜色格展开成横向排列的 32 张切片。蓝色分量决定相邻的两张切片，红、绿分量定位切片内的坐标。各做一次双线性采样，再沿蓝色轴插值。

进入查找表之前，曝光缩放后的颜色 $C_e$ 还会压缩为

$$
u=\operatorname{saturate}
\left[
0.0735\log_2(5.555556C_e+0.047996)+0.386036
\right]
$$

眼部着色和角色光照合成都可以读取角色调色表。全局调色另用一张 LUT，放在时序抗锯齿之后，作用范围包括角色和背景。

<span id="outline-geometry"></span>

<span id="描边平滑方向距离宽度与前后帧轮廓"></span>

### 人物描边与轮廓宽度

想判断轮廓是一圈扩大的网格还是从深度图中检出的边，最直接的办法是看绘制时使用的顶点和剔除状态。

角色描边使用扩张几何并剔除正面的方式生成外壳。它与人物主材质共享部分模型输入，但顶点位置、颜色求值和运动都另有计算。

#### 扩张方向来自专门保存的平滑方向

输入的一组双通道数据为 $q=(x,y)$，先恢复

$$
z=\sqrt{1-\min(x^2+y^2,1)},\qquad
N_{smooth}=xT+yB+zN
$$

$T$、$B$、$N$ 是模型的切线基。这个辅助方向允许描边采用比着色法线更连续的方向，减少硬边处分开的外壳。它在局部切线基中定义平滑方向，Z 由非负平方根恢复。

方向变换到观察空间后，只取 XY，并在归一化时补入很小的 Z 分量。随后沿屏幕平面扩张。这样轮廓宽度主要由投影方向控制，不是简单沿世界法线移动一个固定距离。

#### 宽度同时受顶点、距离和分辨率影响

令 $d=-z_v/P_y$，其中 $z_v$ 是观察空间深度、$P_y$ 是投影纵向尺度。距离过渡量为

$$
t_0=\operatorname{saturate}(10d),\quad
t_1=\operatorname{saturate}(d-0.1),\quad
t_2=\operatorname{saturate}(0.5d-1.05)
$$
$$
w_0=0.00105t_0,\quad
w_1=\operatorname{lerp}(w_0,0.005,t_1),\quad
w_2=\operatorname{lerp}(w_1,0.0035,t_2)
$$

之后还可以混向与分辨率控制有关的宽度。主宽度乘顶点颜色 R 和材质宽度参数。另一组深度控制决定是否继续缩放。顶点颜色 G 减去约 0.502 后，又控制沿视线方向的额外位移。

这些系数处于观察空间位置的计算中，不能直接称为固定的“若干像素宽”。距离分段、投影、顶点控制和分辨率共同决定最终轮廓。

#### 旧轮廓必须按旧状态再扩张一次

顶点程序对当前位置计算一遍描边，对旧位置、旧物体变换与旧观察矩阵再计算一遍，然后分别输出当前和旧的投影位置。旧位置可以来自备用的变形后位置流。

描边像素使用的是扩张外壳的运动。如果直接拿未扩张主体的位移覆盖描边，转身或距离变化时，边缘历史的对应位置可能与实际轮廓不一致。

描边像素本身还读取底色、材质区域和实体光照，通过颜色与明暗变换形成轮廓色，并写入运动和必要的分类。因此这条描边也不等同于最终画面上的固定黑线。

<span id="character-layer-composition"></span><span id="头发与透明衣料的前后层次"></span>

<span id="头发眼睛与透明衣料使用不同的分层规则"></span>

### 为什么刘海遮住了脸，却还能看见眉眼

同一组发片要在额头保持实色，在眼睛上方混入发色。先把脸部区域写入模板，再用读取掩码选出要比较的位。下表按绘制顺序列出各阶段，模板值使用十六进制。

<figure class="rendering-diagram"><a href="/images/rendering-analysis/zzz/character-layer-flow.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/zzz/character-layer-flow.svg" alt="蕾米分层示意，可见性、颜色合成、描边与运动分别承担任务。" loading="lazy" width="1120" height="690"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

| 绘制阶段 | 深度和模板 | 主颜色目标的 RGB |
|---|---|---|
| 脸部与眉眼 | 写深度，脸部写入 `0x80`，眉眼细节写入 `0x90` | 建立脸部底色和局部细节 |
| 不透明发片 | 掩码 `0x90` 下不等于 `0x90` 才通过，写深度 | 直接写入发色 |
| 眼睛 | 测深度，不写深度 | 源已预乘，背景乘一减源 alpha |
| 发片深度 | 检查 `0x10` 位，写深度，保留模板 | 源因子为零，背景因子为一 |
| 发片颜色 | 掩码 `0x90` 下等于 `0x90` 才通过，写深度 | 源乘源 alpha，背景乘一减源 alpha |
| 发片描边 | 剔除正面，写深度 | 直接写入描边色 |
| 衣料前置层 | 写深度和模板 | 保留背景 |
| 衣料颜色 | 测深度，不写深度 | 源因子为一，背景因子为源 alpha |
| 衣料描边 | 剔除正面，写深度 | 沿用衣料颜色的混合方式 |

以模板值为 `0x90` 的眉眼像素为例。不透明发片跳过这个位置，眼睛先写入颜色。随后发片更新深度，同时把源色 $S$ 和背景色 $B$ 按 $0S+1B=B$ 混合，保留眼睛的颜色。颜色阶段通过深度和模板测试后，再将发色混到眉眼上。额头上的发片仍保持不透明。

#### 同名 alpha 在三个路径里含义不同

记已有颜色为 $B$，当前输出 RGB 为 $S$、输出 alpha 为 $a$，三条实际 RGB 混合分别是

$$
C_{hair}=aS+(1-a)B
$$
$$
C_{eye}=S+(1-a)B
$$
$$
C_{transparent}=S+aB
$$

透明衣料中的 $a$ 在这个接口上是背景保留系数。程序一条输出分支写入 $a=1+\alpha(k-1)$，其中 $\alpha$ 为内部材质覆盖、$k$ 为材质控制。另一模式可以直接输出内部 alpha。RGB 在输出前已经过覆盖与材质调制。不能把这条路径换成眼睛的因子，或再额外给源 RGB 乘一次 alpha。

目标 alpha 自己还有独立混合方程。上式只说明 RGB，不意味着目标中保存的 alpha 同时变成普通透明度。

#### 消隐和透明混合如何分工

程序支持三类剔除，屏幕位置索引 4×4 阈值表的有序消隐、两份纹理 R 通道相乘后的阈值剔除，以及几何传入的平面距离剔除。第二种虽然服务覆盖测试，读取的实际分量仍是 R，不能仅凭用途把它写成采样贴图 alpha。

要让眉眼处的透色只受模板和混合控制，可以关闭径向消隐与纹理阈值剔除，把纵向覆盖的两端设为 1。有序消隐的输入同样取 1，高于约 0.9412 的阈值，发片就不会因消隐产生额外空洞。

<span id="image-stability"></span><span id="抗锯齿与画面稳定"></span>

## 从时序抗锯齿到显示输出

### 人物移动后，旧颜色还能留下多少

一根刘海从眼前移开，上一帧的同一屏幕坐标可能还是头发。先用运动矢量找到旧位置，再检查表面标记，最后限制旧颜色的范围。任何一步出错，都可能让发色残留在眼睛上。

<span id="motion"></span>

<span id="角色运动怎样交给整帧历史处理"></span>

#### 从前后两帧的位置求运动矢量

脸部比较当前和旧的投影位置。先除以齐次坐标的 $w$，得到归一化设备坐标，再乘 $(0.5,-0.5)$ 转成纹理坐标差。负号已经处理了屏幕纵向约定，后续不能再无条件翻转一次。

小位移通过有符号平方根编码，整帧时序读取时，执行对应解码

$$
q=C_{\text{motion}}-\frac{127}{255},\qquad
v=\operatorname{sign}(q)(2q)^2
$$
$$
uv_{\text{history}}=uv_{\text{current}}-v
$$

零运动编码在 $127/255\approx0.498039$。若把中心改成 0.5，即便相机静止也会给历史查找引入偏移。

这里记录的是同一表面在前后两帧之间的屏幕位移。人物变形、相机运动与遮挡显露都会影响这种对应关系。后续把角色和场景的相关数据整理到统一运动／身份输入后，才能开始整帧融合。

<span id="temporal"></span>

<span id="历史融合先判定表面再约束颜色"></span>

#### 先比较表面标记，再限制旧颜色

当前 HDR 颜色、运动与身份是三类不同输入。旧颜色使用独立颜色历史保存，旧身份另存为单通道数据。身份用于判断重投影后的表面是否仍适合复用，并未被证明等同于游戏逻辑中的对象标识。

##### 从靠前表面取得运动

程序比较中心及四个对角的深度，选取适合的近处表面，再使用其运动找旧坐标。轮廓附近一个像素周围可能同时包含人物和背景，直接使用任意邻居的位移，会把两种表面的历史混在一起。

中心覆盖标记及其屏幕变化还影响当前采样偏移和是否旁路历史。深度择近、采样偏移与覆盖条件共同决定当前计算真正使用的位置。

##### 身份不匹配时立即使用当前结果

![当前运动输入中的身份通道预览](/images/rendering-analysis/zzz/temporal-identity.png)

这里单独显示供匹配使用的标记，可辨认角色与其他区域采用不同值。明暗只表示标记数据的显示，不能理解为受光强度，该通道的作用要由接下来的比较说明。

重投影到旧坐标后，先用点采样读取表面标记。新旧标记的绝对差大于 0.1 时，直接输出当前颜色和当前标记。

这一判断解决人物移开后露出墙面之类的问题，屏幕坐标可以找到，但旧位置的内容已经不适合当前表面。颜色相似也不能替代身份判断。

##### 身份通过以后，仍需限制旧颜色

旧 HDR 颜色采用过滤采样。当前颜色使用中心与四个半纹素对角样本，并应用当前参数为 0.6 的锐化。程序随后根据最大颜色分量把 HDR 压到较小计算范围，在该范围里建立可容许区间。

区间由当前对角邻居的最小值、最大值和亮度差扩张得到。旧颜色沿区间中心方向被裁剪到允许范围，再参与混合。其作用是防止旧颜色虽然属于允许的表面，却已经落后于新的照明或局部颜色变化。

因此，第一关排除的是不同表面，第二关限制的是同一表面上已经过时的颜色。

##### 把锐化、亮度扩张和方向裁剪写成完整计算

<figure class="rendering-diagram"><a href="/images/rendering-analysis/zzz/temporal-resolve.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/zzz/temporal-resolve.svg" alt="绝区零时序融合数据流示意，深度择近、身份拒绝、颜色裁剪以及颜色与身份双输出" loading="lazy" width="1000" height="1060"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*先检查表面标记，避免把头发的历史颜色带进眼睛。颜色融合后仍可根据覆盖标记退回当前颜色。*

设当前采样中心为 $C$，四个半纹素对角样本为 $D_1,\ldots,D_4$。其中 $D_1,D_2$ 是对角线上的一对。当前锐化结果为

$$
S=\operatorname{clamp}
\left[C+0.6\left(C-\frac14\sum_{i=1}^{4}D_i\right),
0,65472\right]
$$

程序还构造一份用于亮度比较的参考值

$$
Q=\frac{4(D_1+D_2)-2C+S}{7}
$$

这解释了为什么不能用“当前邻域平均值”概括所有中间量，$S$ 负责保留当前细节，$Q$ 参与判断局部亮度差，构造边界时又只使用其中一对对角样本。它们各自使用不同权重。

颜色压缩函数与对应的恢复关系为

$$
F(X)=\frac{X}{1+\max(X_r,X_g,X_b)},\qquad
F^{-1}(x)=\frac{x}{1-\max(x_r,x_g,x_b)}
$$

在非负 HDR 颜色范围内，$F$ 把较大的数值压入有限区间。算例中 $X=(8,2,1)$ 会变为 $(8/9,2/9,1/9)$。这种压缩只用于融合，融合后还要恢复 HDR，后面的泛光仍需要亮度大于一的值。

压缩域亮度取

$$
Y(x)=0.212673x_r+0.715152x_g+0.072175x_b
$$
$$
\delta=|Y(F(S))-Y(F(Q))|,\qquad
g=4-3.75\min(80\lVert v\rVert,1)
$$
$$
L=\min(F(D_1),F(D_2))-g\delta,\qquad
U=\max(F(D_1),F(D_2))+g\delta
$$

最小值和最大值按通道计算，标量 $g\delta$ 扩张三个通道。运动越大，扩张倍率由 4 减到 0.25。这一倍率用的是 $80\lVert v\rVert$，后面的历史权重用的是 $5000\lVert v\rVert$，二者有不同响应尺度，不能共用一个已经饱和的运动因子。

取区间中心 $M=(L+U)/2$、半宽 $E=(U-L)/2$，压缩后的历史为 $h$，则方向裁剪是

$$
D=h-M,\qquad
t=\min\left(1,\min_{c\in\{r,g,b\}}
\frac{|E_c|}{\max(|D_c|,10^{-4})}\right)
$$
$$
h_{\text{clip}}=M+tD
$$

所有分量共用一个 $t$，历史点沿着“区间中心到历史点”的直线退回盒内。它与每个通道分别夹取不同。举一个二维例子，中心为零、半宽为 $(0.2,0.1)$、历史偏差为 $(0.4,0.15)$，方向裁剪得到 $(0.2,0.075)$，逐通道夹取则得到 $(0.2,0.1)$。前者保持这条偏差向量的方向。这里不把它扩大解释成严格保持感知色相。

在压缩后的 RGB 空间中裁剪历史颜色。对角邻居给出初始上下界，亮度差决定边界能向外扩张多少。

##### 运动量控制剩余历史的比例

当前路径的基础历史权重为

$$
w_h=0.95-0.25\operatorname{saturate}(5000\lVert v\rVert)
$$

| UV 位移长度的假设值 | 由公式得到的基础历史权重 |
|---:|---:|
| 0 | 0.95 |
| 0.0001 | 0.825 |
| 0.0002 及以上 | 0.70 |

这是权重响应算例，只适用于已经通过前面检查的路径。中心标记还可能进一步要求偏向当前颜色。若身份不匹配，则根本不会进入这条保留历史的混合。

最后，程序将混合颜色恢复到相应颜色域，并同时写出新颜色与当前身份。下一次查找必须读取这对对应结果。只更新颜色而保留旧身份，会破坏匹配关系。

##### 最后输出还受到覆盖标记控制

设已经通过身份检查的历史权重为 $w_h$，先得到

$$
R=F^{-1}\bigl[(1-w_h)F(S)+w_hh_{\text{clip}}\bigr]
$$

恢复后的 $R$ 被限制到非负且不超过 65472，再与未经上述历史融合的当前样本 $C$ 混合

$$
C_{\text{out}}=(1-m)R+mC
$$

$m$ 来自当前中心的覆盖／分类标记。程序还检查标记的屏幕变化，两个方向导数的绝对值之和超过 0.5 时，会强制相应控制量为一。这个分支同时影响采样偏移和最终当前帧回退，所以它不能被理解为普通透明度，或者作为历史权重里的另一个随意乘数。

颜色与身份的更新可用下面的状态表检查

| 条件 | 新颜色 | 新身份 |
|---|---|---|
| 当前与重投影身份不匹配 | 当前样本，提前返回 | 当前身份 |
| 身份匹配，标记允许融合 | 经压缩、裁剪、融合后恢复的颜色 | 当前身份 |
| 身份匹配，但标记要求回退 | 按标记偏向当前样本，取一时完全使用当前 | 当前身份 |

深度负责在当前邻域中选出较近的表面，表面标记检查重投影前后是否对应，颜色范围则限制允许保留的历史。三项判断各自解决不同的拖影来源。

<span id="output"></span><span id="亮部扩散运动模糊与显示色彩"></span>

### 两次泛光分别处理什么

大厅在时序抗锯齿前后各处理一次亮部。前一次为场景单独合成泛光并调色，后一次从稳定后的 HDR 颜色中提取亮部，供最终显示使用。

<span id="从历史结果到最终显示"></span>

<span id="bloom-details"></span>

#### 泛光的输入和合成位置

| 路径 | 当前输入与处理 | 合成位置 |
|---|---|---|
| 较早的场景亮部链 | 读取场景 HDR、材质色与法线／分类，经过泛光和过滤支路 | 将亮部结果与场景颜色相加，再通过场景专用颜色表 |
| 末段亮部链 | 同时读取颜色、材质 alpha、法线分类及反射输入，筛选亮部后进行多级过滤 | 生成半分辨率泛光，交给最终显示程序 |

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/local-bloom-before.png"><img src="/images/rendering-analysis/zzz/local-bloom-before.png" alt="较早亮部处理与场景调色之前。" loading="lazy" width="1200" height="503"></a><figcaption>较早亮部处理与场景调色之前。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/local-bloom-after.png"><img src="/images/rendering-analysis/zzz/local-bloom-after.png" alt="亮部组合与场景颜色查表之后，不代表单独关闭泛光的对照。" loading="lazy" width="1200" height="503"></a><figcaption>亮部组合与场景颜色查表之后，不代表单独关闭泛光的对照。</figcaption></figure>
</div>

两图使用相同的 0 到 1 HDR 范围。先把过滤后的亮部加回场景颜色，再将合成结果送进场景调色表。光晕改变亮部周围的颜色，查表还会改变画面的整体色调。

末段亮部提取的当前阈值为 0.45、缩放为 1。主颜色分支先作四样本平均，再对各颜色分量取 $\max(\overline C-0.45,0)$。反射分支则先检查材质分类，并乘材质与颜色 alpha 的相关权重，再与主分支组合。这不是只按最终屏幕亮度统一选取所有像素。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/main-bloom-detail.png"><img src="/images/rendering-analysis/zzz/main-bloom-detail.png" alt="末段泛光输出，HDR 预览范围为零到 0.03。" loading="lazy" width="1200" height="503"></a><figcaption>末段泛光输出，HDR 预览范围为零到 0.03。</figcaption></figure>
</div>

为了看清较弱的泛光，图中将 HDR 预览范围固定为 0 到 0.03，便于观察角色附近的蓝色亮部扩散。

<span id="motion-blur-details"></span>

#### 沿运动方向累积颜色

当前运动模糊由五次全屏处理组成。前段从编码运动恢复位移，结合周围样本整理模糊所需输入。随后在半分辨率生成沿运动方向积累的颜色和单独权重，最后回到主视图尺寸合成。

方向积累先检查当前有效量，低于阈值时直接保留输入。需要模糊的像素沿限制长度后的运动方向读取颜色，以样本的有效量参与累加并归一化，权重因此与模糊颜色分开保存。最终一步为

$$
C_{out}=(1-w)C_{history}+wC_{blur}
$$

这里的 $C_{history}$ 是时序抗锯齿输出的 HDR 颜色，$w$ 来自模糊链生成的单通道结果，最终 alpha 保留该颜色输入的值。

当物体和相机都保持静止时，运动矢量接近零，沿运动方向采到的颜色也接近中心值。移动速度增大后，采样范围才会沿运动方向展开。

#### 局部颜色查找与整帧颜色处理

角色调色先调整材质颜色，随后在 HDR 空间累积历史，最后对整幅画面做全局调色。若把两次查表都放在最后，参与历史裁剪的亮度和颜色就会改变。

<span id="conclusion"></span>

## 组合各层时怎样保持颜色一致

眼睛提供预乘颜色，发片按模板区域混合，衣料则用自己的透明度约定。把它们写进同一张 HDR 纹理前，需要分别设置混合因子。最容易看出差异的是眼白边缘和薄纱轮廓。

### 大厅和角色各有调色步骤

全局调色表返回线性 RGB。游戏把结果写入 `R8G8B8A8_UNORM_SRGB` 视图，由硬件完成 sRGB 编码。例如，线性亮度为 0.18 的灰色，编码后在 8 位图像中约为 118。直接乘以 255 只能得到 46，头发和皮肤的中间调就会明显偏暗。

Peanut 和 Web 预览在全局调色后显式编码为 sRGB。角色调色和时序抗锯齿之间仍保留线性值。大厅里的两套泛光依赖场景输入和像素分类，预览没有把大厅泛光直接加到角色上。

Web 预览使用固定姿态和直接光，省略了场景的烘焙环境与间接光。移动相机或调整主光时会清空历史，静止后再累积 16 次采样。

<span id="resources"></span><span id="美术资源概况"></span><span id="美术资源详细统计"></span>

## 大厅与蕾米的模型和材质

### 蕾米的模型和贴图

#### 同一部件会出现在哪些绘制里

头发、身体和脸先分别写入表面属性，眼睛稍后单独合成。翼部在可见绘制前还有一次计算细分。

| 代表部件 | 索引数 | 三角形数 |
|---|---:|---: |
| 一组头发 | 24279 | 8093 |
| 主身体与服饰 | 63582 | 21194 |
| 脸部 | 7458 | 2486 |
| 眼睛 | 1260 | 420 |

刘海另有一组 5,278 个三角形的发片。实色、深度和透明颜色阶段复用同一组几何，通过模板测试选择覆盖区域。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/hair-geometry.png"><img src="/images/rendering-analysis/zzz/hair-geometry.png" alt="发束网格与发饰的覆盖范围。" loading="lazy" width="640" height="1309"></a><figcaption>发束网格与发饰的覆盖范围。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/body-geometry.png"><img src="/images/rendering-analysis/zzz/body-geometry.png" alt="主身体与服饰的绘制范围，黄色覆盖上身与配饰。" loading="lazy" width="640" height="1309"></a><figcaption>主身体与服饰的绘制范围，黄色覆盖上身与配饰。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/face-geometry.png"><img src="/images/rendering-analysis/zzz/face-geometry.png" alt="脸部单独绘制，范围与身体、头发不同。" loading="lazy" width="640" height="1309"></a><figcaption>脸部单独绘制，范围与身体、头发不同。</figcaption></figure>
</div>

黄色线框标出部件的几何边界，黑色区域留给背景和其他部件。

<span id="character-textures"></span><span id="蕾米人物资源"></span>

#### 蕾米使用的 23 份材质纹理

两套身体各有四张纹理，头发四张，翼部五张，脸和眼睛三张，另有三份共享输入。多个阶段共用同一张图时只列一次，八层纹理数组按一份资源列出。

[第一套身体](#body-primary-textures) · [第二套身体](#body-secondary-textures) · [头发](#hair-textures) · [翼部](#wing-textures) · [脸与眼睛](#face-eye-textures) · [共享输入](#shared-character-textures) · [运行时输入](#character-runtime-textures)

预览按 RGB 显示整张图集，避免 alpha 隐去部分内容。浮点纹理可能超出预览使用的 0 到 1 范围。窄条查色表沿纵向放大，原始尺寸见表中标注。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/characters/character-final.png"><img src="/images/rendering-analysis/zzz/characters/character-final.png" alt="蕾米在界面绘制前的局部，左右垂落翼片也属于下表资源范围。" loading="lazy" width="225" height="460"></a><figcaption>蕾米在界面绘制前的局部，左右垂落翼片也属于下表资源范围。</figcaption></figure>
</div>

<span id="body-primary-textures"></span>

##### 第一套身体、衣料与饰件

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 第一套身体底色 D | 2048×2048，BC7 sRGB | 主身体与服饰路径的颜色图集。对应上方主身体几何。 | <a href="/images/rendering-analysis/zzz/characters/body-primary-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/body-primary-colour.png" alt="第一套身体底色 D纹理预览" loading="lazy" width="600" height="600"></a> |
| 第一套身体方向 N | 1024×1024，RGBA8 | 同组局部方向与附加控制，实际尺寸为底色的一半。 | <a href="/images/rendering-analysis/zzz/characters/body-primary-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/body-primary-normal.png" alt="第一套身体方向 N纹理预览" loading="lazy" width="600" height="600"></a> |
| 第一套身体控制 M | 2048×2048，BC6 无符号浮点 RGB | 同一 UV 图集内划分材质响应与控制区域。 | <a href="/images/rendering-analysis/zzz/characters/body-primary-control-m.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/body-primary-control-m.png" alt="第一套身体控制 M纹理预览" loading="lazy" width="600" height="600"></a> |
| 第一套身体辅助控制 A | 2048×2048，BC6 无符号浮点 RGB | 与 M 同时绑定的独立辅助控制，BC6 只有 RGB，不含 alpha 通道。 | <a href="/images/rendering-analysis/zzz/characters/body-primary-control-a.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/body-primary-control-a.png" alt="第一套身体辅助控制 A纹理预览" loading="lazy" width="600" height="600"></a> |

<span id="body-secondary-textures"></span>

##### 第二套身体覆盖颈部、腿部和部分服装

这条独立身体绘制覆盖颈部、腿部和部分衣装，具有自己的 D、N、M、A 四张图。下面用几何定位它与主身体、翼部之间的区别。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/characters/body-secondary-geometry.png"><img src="/images/rendering-analysis/zzz/characters/body-secondary-geometry.png" alt="第二套身体网格，黄色线框覆盖颈部、腿部及部分服饰。" loading="lazy" width="155" height="335"></a><figcaption>第二套身体网格，黄色线框覆盖颈部、腿部及部分服饰。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/characters/wing-geometry.png"><img src="/images/rendering-analysis/zzz/characters/wing-geometry.png" alt="独立的翼部网格覆盖两侧垂落的翼片。" loading="lazy" width="155" height="335"></a><figcaption>独立的翼部网格覆盖两侧垂落的翼片。</figcaption></figure>
</div>

黄色线框分别标出身体与翼片的几何边界，方便把下面的纹理对应到模型部位。

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 第二套身体底色 D | 2048×2048，BC7 sRGB | 与颈部、腿部及另一组服装区域对应的独立颜色图集。 | <a href="/images/rendering-analysis/zzz/characters/body-secondary-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/body-secondary-colour.png" alt="第二套身体底色 D纹理预览" loading="lazy" width="600" height="600"></a> |
| 第二套身体方向 N | 1024×1024，RGBA8 | 第二套 UV 展开上的方向输入。 | <a href="/images/rendering-analysis/zzz/characters/body-secondary-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/body-secondary-normal.png" alt="第二套身体方向 N纹理预览" loading="lazy" width="600" height="600"></a> |
| 第二套身体控制 M | 2048×2048，BC6 无符号浮点 RGB | 与第二套底色配对的多区域控制。 | <a href="/images/rendering-analysis/zzz/characters/body-secondary-control-m.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/body-secondary-control-m.png" alt="第二套身体控制 M纹理预览" loading="lazy" width="600" height="600"></a> |
| 第二套身体辅助控制 A | 2048×2048，BC6 无符号浮点 RGB | 本组独立辅助控制，与第一套 A 图不可互换。 | <a href="/images/rendering-analysis/zzz/characters/body-secondary-control-a.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/body-secondary-control-a.png" alt="第二套身体辅助控制 A纹理预览" loading="lazy" width="600" height="600"></a> |

<span id="hair-textures"></span>

##### 两组发片共用的贴图

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 头发底色 D | 2048×2048，BC7 sRGB | 粉色发束图集，后续分层路径继续复用。 | <a href="/images/rendering-analysis/zzz/characters/hair-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/hair-colour.png" alt="头发底色 D纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发方向 N | 1024×1024，RGBA8 | XY 恢复细节法线，另一控制分量继续参与高光形状。 | <a href="/images/rendering-analysis/zzz/characters/hair-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/hair-normal.png" alt="头发方向 N纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发控制 M | 2048×2048，BC6 无符号浮点 RGB | R 分段选择区域参数，其他分量参与表面颜色与高光响应。 | <a href="/images/rendering-analysis/zzz/characters/hair-control-m.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/hair-control-m.png" alt="头发控制 M纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发辅助控制 A | 2048×2048，BC6 无符号浮点 RGB | B、G 等分量参与边缘光及高光，按当前变体解释。 | <a href="/images/rendering-analysis/zzz/characters/hair-control-a.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/hair-control-a.png" alt="头发辅助控制 A纹理预览" loading="lazy" width="600" height="600"></a> |

M、A 沿用材质的命名。头发的 M 图怎样控制五组参数，见[发束的分区与高光](#character-material-routing)。

<span id="wing-textures"></span>

##### 翼部的花纹与背光贴图

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 翼部底色 D | 2048×2048，BC7 sRGB | 翼片颜色与展开形状，覆盖由几何和材质计算共同决定。 | <a href="/images/rendering-analysis/zzz/characters/wing-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/wing-colour.png" alt="翼部底色 D纹理预览" loading="lazy" width="600" height="600"></a> |
| 翼部方向 N | 1024×1024，RGBA8 | 翼片局部方向细节，与底色使用对应展开。 | <a href="/images/rendering-analysis/zzz/characters/wing-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/wing-normal.png" alt="翼部方向 N纹理预览" loading="lazy" width="600" height="600"></a> |
| 翼部控制 M | 32×32，BC6 无符号浮点 RGB | 32×32 的材质控制，纹理预览接近常量红色。 | <a href="/images/rendering-analysis/zzz/characters/wing-control-m.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/wing-control-m.png" alt="翼部控制 M纹理预览" loading="lazy" width="192" height="80"></a> |
| 翼部辅助控制 A | 32×32，BC6 无符号浮点 RGB | 32×32 的辅助控制，纹理预览接近常量橙色。 | <a href="/images/rendering-analysis/zzz/characters/wing-control-a.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/wing-control-a.png" alt="翼部辅助控制 A纹理预览" loading="lazy" width="192" height="80"></a> |
| 翼部花纹 T | 2048×2048，BC7 sRGB | R 控制指数颜色调制，G 控制背向响应强度，B 控制其集中程度。 | <a href="/images/rendering-analysis/zzz/characters/wing-pattern.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/wing-pattern.png" alt="翼部花纹 T纹理预览" loading="lazy" width="600" height="600"></a> |

翼部 M、A 只有 32×32，不能套用身体的 2K 规格。T 是参与[翼部受光公式](#wing-shading)的三通道输入，橙色预览不表示最终翼片也是橙色。

<span id="face-eye-textures"></span>

##### 脸和眼睛共用的底色与各自的控制图

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 脸与眼睛底色 | 2048×2048，BC7 sRGB | 面部与紫色眼部图案放在同一张图集，脸和晚期眼睛绘制均读取它。 | <a href="/images/rendering-analysis/zzz/characters/face-eye-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/face-eye-colour.png" alt="脸与眼睛底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 脸部光照控制 | 256×256，RGBA16F | 独立浮点面部控制输入，脸和眼睛路径共享。 | <a href="/images/rendering-analysis/zzz/characters/face-lighting-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/face-lighting-control.png" alt="脸部光照控制纹理预览" loading="lazy" width="256" height="256"></a> |
| 眼部顶点控制 | 16×16，RGBA8 | 16×16，小型纹理在眼部顶点阶段读取，不是另一张虹膜底色。 | <a href="/images/rendering-analysis/zzz/characters/eye-vertex-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/eye-vertex-control.png" alt="眼部顶点控制纹理预览" loading="lazy" width="192" height="80"></a> |

晚期眼睛另外读取角色颜色查找表，并以预乘方式合成。脸与眼睛共享纹理并不代表共享全部着色步骤，见[脸部受光](#face)与[眼睛层次](#eyes)。

<span id="shared-character-textures"></span>

##### 共享数组、叠加图与默认输入

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 身体颜色纹理数组 | 256×256×8 层，BC7 sRGB | 两套身体路径绑定，预览按层序展示全部八层，层号只表示数组位置。 | <a href="/images/rendering-analysis/zzz/characters/body-colour-array.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/body-colour-array.png" alt="身体颜色纹理数组纹理预览" loading="lazy" width="1072" height="596"></a> |
| 角色叠加输入 | 256×256，BC1 | 多个身体、翼部、脸与眼部路径共享。当前 RGB 接近灰色，贡献还受分支参数控制。 | <a href="/images/rendering-analysis/zzz/characters/character-overlay.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/character-overlay.png" alt="角色叠加输入纹理预览" loading="lazy" width="256" height="256"></a> |
| 默认白纹理 | 4×4，RGBA8 sRGB | 部分镜像及重复身体路径绑定的常量输入。 | <a href="/images/rendering-analysis/zzz/characters/default-white.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/default-white.png" alt="默认白纹理纹理预览" loading="lazy" width="192" height="80"></a> |

数组中的八张图案共享一份数组资源，通过层选择定位。它们没有各自独立的八份资源计数。后续透明层复用的头发和脸部纹理也不重复列入清单。

<span id="character-runtime-textures"></span>

##### 调色和阴影另用的四份输入

下面按用途列出角色调色与阴影输入。深度按 0 到 1 的灰度显示，黑色表示较低的数值。

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 角色颜色查找表 | 1024×32，RGBA16F | 运行时生成的角色颜色映射，脸、眼睛及相关路径按颜色坐标查询。 | <a href="/images/rendering-analysis/zzz/characters/character-colour-lut.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/character-colour-lut.png" alt="角色颜色查找表纹理预览" loading="lazy" width="1024" height="80"></a> |
| 四层阴影缓存 | 2048×2048×4 层，R16 UNORM | 人物路径绑定的光源空间深度数组，四层全部展示。 | <a href="/images/rendering-analysis/zzz/characters/shadow-cache.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/shadow-cache.png" alt="四层阴影缓存纹理预览" loading="lazy" width="536" height="596"></a> |
| 人物阴影深度 | 2048×2048，R16 UNORM | 主视图人物着色读取的另一张光源深度。当前有效几何仅占局部。 | <a href="/images/rendering-analysis/zzz/characters/character-shadow-depth.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/character-shadow-depth.png" alt="人物阴影深度纹理预览" loading="lazy" width="600" height="600"></a> |
| 默认阴影输入 | 2×2，R16 UNORM | 2×2 的默认深度，用黑色常量填充未启用的阴影输入。 | <a href="/images/rendering-analysis/zzz/characters/shadow-default.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/zzz/characters/shadow-default.png" alt="默认阴影输入纹理预览" loading="lazy" width="192" height="192"></a> |

上表的四份输入单独统计。实体参数、叠加记录和形变数据保存在缓冲区里，均不计入 23 份材质纹理。

##### 第一套身体控制图的三个分量

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/body-control-r.png"><img src="/images/rendering-analysis/zzz/body-control-r.png" alt="身体 M 图的 R 通道。" loading="lazy" width="512" height="512"></a><figcaption>身体 M 图的 R 通道。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/body-control-g.png"><img src="/images/rendering-analysis/zzz/body-control-g.png" alt="身体 M 图的 G 通道。" loading="lazy" width="512" height="512"></a><figcaption>身体 M 图的 G 通道。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/body-control-b.png"><img src="/images/rendering-analysis/zzz/body-control-b.png" alt="身体 M 图的 B 通道。" loading="lazy" width="512" height="512"></a><figcaption>身体 M 图的 B 通道。</figcaption></figure>
</div>

这份 BC6 纹理只有 RGB 三个通道。预览软件补出的常量 alpha 没有材质数据。衣料、皮肤和饰件的分区可以从图中辨认，具体计算要看各自的着色器。

#### 顶点输入与形变结果的关系

主身体绘制读取以下顶点数据。表中尺寸指每个顶点在输入流中的存储，不等同于程序使用的分量数。

| 数据 | 当前存储 | 在本路径中的作用 |
|---|---|---|
| 位置、法线、切线 | 分别占一个 16 字节浮点向量 | 提供当前形状与局部方向，位置和法线使用前三个分量 |
| 顶点颜色 | 4 字节归一化 RGBA | 本变体实际使用其中的控制分量 |
| 多组纹理坐标 | 每组两个 32 位浮点数 | 为不同材质计算提供坐标输入 |
| 额外位置类输入 | 独立流中的 16 字节浮点向量 | 与前后状态有关的几何输入，见[运动矢量](#motion) |

读取顶点时，按着色器实际使用的存储偏移计算数据量。头发的两组纹理坐标指向相同偏移，可以共用一套 UV。

对应同一组顶点，形态记录每项占 40 字节，翼部细分结果每项占 48 字节。中间经过重新排列，读取可见绘制的顶点流时要按新布局解释。

#### 脸与眼睛使用专门输入

脸部读取 2048×2048 的 BC7 sRGB 底色、256×256 的 RGBA16F 光照控制，以及 2048×2048 的阴影深度输入。它会直接生成部分已着色颜色。眼睛则在独立绘制中使用预乘合成，并读取 1024×32 的角色颜色查找表。

脸部先建立深度和分类，眼睛再改变局部颜色。具体混合因子见[眼睛的预乘合成](#eyes)。

### 大厅建筑与地表资源

#### 柜台图集与摆放后的烘焙照明

柜台和通风口各自使用一组材质贴图，通过第二套 UV 共用大厅光照图集。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/counter-located.png"><img src="/images/rendering-analysis/zzz/counter-located.png" alt="圆形柜台的网格范围。" loading="lazy" width="700" height="518"></a><figcaption>圆形柜台的网格范围。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/counter-final.png"><img src="/images/rendering-analysis/zzz/counter-final.png" alt="相同位置的最终柜台与大厅环境。" loading="lazy" width="700" height="517"></a><figcaption>相同位置的最终柜台与大厅环境。</figcaption></figure>
</div>

黄色线框只覆盖柜台本体。人物、座椅、终端和背景使用各自的网格，最后经照明、空气散射和显示转换形成右图。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/counter-colour.png"><img src="/images/rendering-analysis/zzz/counter-colour.png" alt="柜台底色，2048×1024。" loading="lazy" width="900" height="450"></a><figcaption>柜台底色，2048×1024。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/counter-normal.png"><img src="/images/rendering-analysis/zzz/counter-normal.png" alt="柜台的法线编码图。" loading="lazy" width="900" height="450"></a><figcaption>柜台的法线编码图。</figcaption></figure>
<figure><a href="/images/rendering-analysis/zzz/counter-control.png"><img src="/images/rendering-analysis/zzz/counter-control.png" alt="柜台的材质控制图。" loading="lazy" width="900" height="450"></a><figcaption>柜台的材质控制图。</figcaption></figure>
</div>

三张纹理共用一套 UV。先把底色转到线性空间，再解码法线，用控制图的各个分量调节表面的受光响应。

柜台的底色图集负责表面细节，烘焙光使用另一套坐标对应它在大厅里的摆放。多种物件可以共享光照图集，但不会因此共用同一张底色或同一套材质参数。

| 场景部件 | 三角形数 | 材质输入 |
|---|---:|---|
| 圆形柜台 | 2,266 | 2048×1024 底色、法线和控制图 |
| 小型通风口 | 228 | 512×256 材质，见[大厅材质](#scene-material) |
| 中央圆形设备 | 4,896 | 外壳材质与屏幕显示图集 |

| 同一通风口绘制的输入 | 尺寸与格式 | 在材质中的职责 |
|---|---|---|
| 底色 | 512×256，BC1 sRGB | 表面色与条纹 |
| 法线 | 512×256，BC7 | 切线空间方向 |
| 材质控制 | 512×256，BC1 | 调整响应与分支 |
| 烘焙光／天空遮蔽 | 4096×4096，BC7 | 经专用解码后参与已有照明 |
| 湿润噪声 | 512×512 | 按空间位置提供变化 |
| 环境高度 | 509×512，R16 | 将表面位置联系到环境高度条件 |

[湿润与烘焙光解码](#scene-material)以通风口为例。前面的柜台图用来定位另一组资源，不能直接沿用通风口的参数。

#### 显示设备有单独的材质路径

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/zzz/device-geometry.png"><img src="/images/rendering-analysis/zzz/device-geometry.png" alt="黄色线框标出中央圆形设备的几何边界，底图显示基础材质颜色。" loading="lazy" width="1280" height="537"></a><figcaption>黄色线框标出中央圆形设备的几何边界，底图显示基础材质颜色。</figcaption></figure>
</div>

线框定位中央设备的几何。这里展示的是较早的表面准备，读取 2048×2048 法线和默认方向，写入表面方向等数据，颜色输出本身尚未给出完整设备外观。后续颜色阶段再次使用这套网格，才读取底色、控制图、显示序列及照明输入。两阶段的职责和实际显示内容见[设备外壳与显示画面](#device-display)。

### 镜像、环境与共享照明资源

先从镜像视点绘制大厅，完成该视图的照明与调色，把颜色保存在离屏纹理中。主视图绘制反射表面时再采样这张纹理。

主视图先采样烘焙光和环境高度，再在照明时读取阴影、屏幕遮蔽、胶囊遮蔽与反射结果。

天空材质还使用一张 4096 × 512 的低云图。低云与室内物体分别着色，最终可见范围由场景遮挡决定。

[返回文章索引](#effects) · [查看三篇的对照](/2026/09/27/rendering-analysis-overview/)

<small>初稿由 astra 生成。</small>

</div>
