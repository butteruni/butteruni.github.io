---
title: "《终末地》渲染分析｜竹林的反射与洛熙的后处理"
date: "2026-09-27T18:44:00+08:00"
updated: "2026-12-13T18:27:02+08:00"
permalink: 2026/09/27/endfield-rendering-analysis/
categories:
  - 图形学
tags:
  - astra
  - 渲染分析
  - 终末地
mathjax: true
---

石阶上的红色倒影跟着镜头移动。渲染时先用当前深度找出反射射线碰到的表面，再根据运动矢量回到上一帧取色。射线离开屏幕后，环境探针接手缺失的部分。竹林里的雾、角色的受光和后处理，也都要解决相似的问题。哪些信息可以共用，哪些必须分开计算？

<!-- more -->

<link rel="stylesheet" href="/css/rendering-articles.css?v=20261213">

<div class="rendering-article">

从[石阶上的倒影](#reflections)看屏幕反射怎样与环境探针混合，或从[洛熙的兜帽](#luoxi)看角色材质如何配合阴影与泛光。

{% peanut endfield %}

<span id="frame"></span><span id="美术资源与渲染概况"></span>

## 从深度与材质到竹林的最终颜色

竹叶先用透明度裁出轮廓，石阶写入法线和粗糙度，人物提前占据自己的深度。光照阶段据此区分表面，分别处理环境光、屏幕反射与角色专用着色。最后再合成空气散射、半透明效果和泛光。

![竹林场景，岩壁、石阶、人物与左侧金色效果](/images/rendering-analysis/endfield/final-output.png)

<span id="effects"></span><span id="渲染分析"></span><span id="渲染分析概况"></span>

| 查找对象 | 文章索引 |
|---|---|
| 洛熙 | [角色绘制与贴图](#luoxi) · [泛光与最终合成](#luoxi-comparison) |
| 竹林 | [植被](#vegetation-coverage) · [方向性环境光](#environment-volume) · [阴影](#shadows) · [环境遮蔽](#ao) · [反射](#reflections) · [体积雾](#fog) · [光束](#screen-shafts) |
| 场景人物 | [蒙皮](#packed-character-geometry) · [材质与受光](#character-appearance) · [晚期特效](#late-transparent-effects) |
| 场景输出 | [运动编码](#motion) · [时序重建](#temporal) · [泛光](#bloom) · [锐化与调色](#display-effects) |
| 资料 | [整帧流程](#pipeline) · [模型与材质](#resources) · [角色纹理](#character-textures) · [系列对照](/2026/09/27/rendering-analysis-overview/) |

<span id="luoxi"></span>

## 洛熙的兜帽怎样在脸上投下阴影

洛熙的材质分两步处理。先用部件网格写入深度、底色和表面属性，稍后在相同的几何范围内计算角色光照。底色描述布料和皮肤的固有颜色，控制图决定哪些区域使用不同的明暗规则，渐变图再把受光程度转换成阴影色。

| 部件 | 几何索引数 | 材质输入 | 着色时的分工 |
|---|---:|---|---|
| 身体与衣料 | 59,679 | 底色、法线、控制图、渐变图、细节图 | 用法线表现褶皱，用控制图选择材质分区 |
| 脸部 | 10,590 | 底色、控制图、遮罩、渐变图 | 用遮罩限制受光范围，让阴影边界沿面部图案过渡 |
| 头发 | 41,307 | 底色、法线、控制图、渐变图、细节图 | 沿发束组织明暗与高光，保留细发丝的颜色变化 |

这几类材质共用一套光照流程，纹理布局则按部件分开。例如脸部从 `t2`、`t3`、`t6` 读取控制图、遮罩和渐变图，头发从 `t4` 读取控制图。按材质语义绑定这 29 份纹理，可以避免把发束方向误当成脸部遮罩。

兜帽的投影还需要一张与光源对齐的深度图。先从主光方向绘制角色网格，记录离光源最近的表面。再把脸颊和发丝投影到这张图上，比较它们与遮挡物的深度。对相邻纹素的比较结果加权过滤，就能让阴影边缘平滑地横过额头。转动预览中的主光时，要同步更新这张图。

<span id="luoxi-comparison"></span>

### 洛熙的泛光与最终调色

先把角色受光和投影合成到线性 HDR 颜色里，等时序重建稳定了发丝与衣料边缘，再提取亮部。把泛光和原始颜色分开储存，既可以单独调整光晕的范围，也能保留衣料上明亮的窄边。

| 输入或输出 | 尺寸 | 格式 | 用途 |
|---|---|---|---|
| 场景颜色 | 全分辨率 | RGBA16F | 保存时序重建后的线性颜色 |
| 泛光 | 半分辨率 | R11G11B10F | 汇总不同宽度的光晕 |
| 调色表 | 1024 × 32 | RGBA16F | 以二维条带保存三维颜色映射 |
| 显示颜色 | 全分辨率 | RGBA8 UNORM | 保存编码与抖动后的结果 |

洛熙预览将曝光乘数设为 1，锐化强度设为 0.3。亮部阈值约为 0.523。从半分辨率开始逐级缩小，生成九级泛光，再按相反顺序逐层放大。重建时让粗层占 77%，细层占 23%，光晕就能从明亮的衣饰向周围扩散。

最终合成的泛光强度约为 0.366。它决定向原图加入多少亮度，和逐层重建使用的 0.77 分别控制两个效果。要扩大光晕又不想让脸部过亮，可以提高粗层权重，同时降低最终合成强度。

合并颜色后，再依次应用暗角、[颜色查找、sRGB 编码与抖动](#display-effects)。网页使用透明背景，最后还要把显示颜色乘以角色覆盖率，避免透明边缘露出底色。

<span id="pipeline"></span><span id="整帧流程与表面数据"></span>

<span id="整帧流程"></span>

## 竹林的整帧流程

石阶反射需要两组位置。当前深度图提供射线与可见表面的交点，运动矢量将交点映射到历史颜色图。处理反射和时序抗锯齿时，都要保留上一帧的数据，直到这两处读取结束。

<details class="frame-index">
<summary>展开竹林的 13 个阶段，选择阶段名可跳转到对应分析</summary>
<ol class="rendering-frame-flow" aria-label="终末地整帧执行流程">
<li class="rendering-flow-step rendering-flow-prepare">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">准备</span><a href="#shadows">阴影与前置几何</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>准备并绘制光源方向的可见几何，建立阴影深度。这些遮挡信息随后同时服务表面和空气受光。</dd>
<dt>输出</dt><dd>光源可见性与阴影深度 → 体积雾、场景和角色着色。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">空气</span><a href="#fog">体积雾生成与沿深度积分</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>局部更新散射和消光，结合灯光、阴影及已有体积状态，再沿视线逐段累计散射和透射。</dd>
<dt>输出</dt><dd>累积雾体积 → 后续场景与角色按位置查询。</dd>
</dl>
<p class="rendering-flow-note"><strong>雾的历史</strong>这一步读取上一轮保存的体积数据，和整帧的历史颜色分开保存。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">可见性</span><a href="#gbuffer">主视图预深度</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>从当前相机建立可见表面的深度覆盖，为后面的材质和屏幕处理提供位置基础。</dd>
<dt>输出</dt><dd>主视图深度 → 主材质及屏幕空间处理。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">表面</span><a href="#gbuffer">主视图材质</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>场景与人物写入材质色、编码法线、参数、运动和类别等数据，人物部分的专用照明颜色仍留给后续阶段建立。</dd>
<dt>输出</dt><dd>表面数据与深度 → 遮蔽、反射、场景照明和人物着色。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-surface">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">辅助表面</span><a href="#auxiliary">贴花与辅助几何</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>继续处理贴花，并为辅助几何组织单独的法线、深度和标记等屏幕数据，形成后续反馈输入。</dd>
<dt>输出</dt><dd>更新的表面数据及辅助反馈 → 环境处理、后续几何与合成。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">环境</span><a href="#ao">屏幕环境遮蔽</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>沿屏幕方向搜索遮挡，结合旧遮蔽结果稳定当前估计，再做保边过滤和分辨率恢复。</dd>
<dt>输出</dt><dd>稳定后的 AO → 场景及相关表面受光。</dd>
</dl>
<p class="rendering-flow-note"><strong>跨帧输入</strong>这里读取遮蔽自身的历史，不使用整帧颜色历史替代。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">环境</span><a href="#reflections">反射取样与重建</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>按屏幕块分配查询预算，在当前深度中搜索反射位置，用运动和旧深度验证对应，读取旧 HDR，分别过滤反射颜色与有效权重，再与环境探针混合。</dd>
<dt>输出</dt><dd>当前反射输入 → 场景照明。</dd>
</dl>
<p class="rendering-flow-note"><strong>跨帧输入</strong>旧 HDR 在这里先被读取，后面的整帧时序还要读取，保存新颜色时必须保留这一顺序。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">照明</span><a href="#environment-volume">场景全屏照明</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>按材质与类别解释表面数据，接入已有的方向环境光、阴影、AO、反射及相关雾输入，建立场景照明。</dd>
<dt>输出</dt><dd>场景 HDR 颜色 → 后续人物与效果，部分人物颜色仍未完成。</dd>
</dl>
<p class="rendering-flow-note"><strong>方向环境光</strong>先按世界位置定位空间单元，再用表面法线计算来自不同方向的光照。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">人物</span><a href="#character">后续角色几何着色</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>再次绘制角色可见几何，以相等深度匹配主材质阶段的表面，把专用材质、受控明暗、空间环境与雾写入颜色。</dd>
<dt>输出</dt><dd>补入角色后的 HDR 颜色与运动 → 后续辅助和透明合成。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-lighting">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">合成</span><a href="#late-transparent-effects">辅助合成、透明、效果与运动准备</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>处理晚出现的辅助几何与受光效果面片。由深度差控制柔和交界，按材质模式混合 HDR，同时通过独立目标处理运动与类别。</dd>
<dt>输出</dt><dd>完整的当前颜色、深度、运动和分类 → 整帧历史验证。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-history">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">历史</span><a href="#temporal">历史验证、汇总与 HDR 融合</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>比较前后深度、运动和类别，汇总邻域有效性，再对当前与旧 HDR 颜色进行约束和融合，更新置信状态。</dd>
<dt>输出</dt><dd>稳定后的 HDR → 泛光。更新的颜色与状态 → 后续帧。</dd>
</dl>
<p class="rendering-flow-note"><strong>历史分工</strong>整帧颜色、AO、反射和雾具有各自的读取及更新关系。不能用一个统一的历史节点代替它们。</p>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">后处理</span><a href="#bloom">多尺度泛光与末段合成</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>用软阈值提取高亮，逐层下降过滤，再向上重建扩散颜色，并继续处理末段的光晕或模糊支路。</dd>
<dt>输出</dt><dd>泛光及末段颜色结果 → 最终显示合成。</dd>
</dl>
</div>
</li>
<li class="rendering-flow-step rendering-flow-display">
<div class="rendering-flow-card">
<p class="rendering-flow-title"><span class="rendering-flow-phase">显示</span><a href="#display-effects">锐化、调色与最终显示</a></p>
<dl class="rendering-flow-detail">
<dt>工作</dt><dd>完成最后的颜色输出及界面合成，把当前结果写成可显示的整帧画面。</dd>
<dt>输出</dt><dd>最终显示画面。</dd>
</dl>
</div>
</li>
</ol>
</details>

### 场景和人物的颜色分几次写入

<div class="rendering-figures rendering-stages">
<figure><a href="/images/rendering-analysis/endfield/stage-material.png"><img src="/images/rendering-analysis/endfield/stage-material.png" alt="主材质颜色，可以辨认人物、石阶与植被的表面色。" loading="lazy" width="1200" height="502"></a><figcaption>主材质颜色，可以辨认人物、石阶与植被的表面色。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/stage-lighting.png"><img src="/images/rendering-analysis/endfield/stage-lighting.png" alt="场景照明之后，部分人物区域仍未完成专用颜色。" loading="lazy" width="1200" height="502"></a><figcaption>场景照明之后，部分人物区域仍未完成专用颜色。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/stage-character.png"><img src="/images/rendering-analysis/endfield/stage-character.png" alt="后续人物几何着色之后，人物接入既有环境输入。" loading="lazy" width="1200" height="502"></a><figcaption>后续人物几何着色之后，人物接入既有环境输入。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/final-output.png"><img src="/images/rendering-analysis/endfield/final-output.png" alt="最终输出，透明、历史、泛光与显示处理均已完成。" loading="lazy" width="3440" height="1440"></a><figcaption>最终输出，透明、历史、泛光与显示处理均已完成。</figcaption></figure>
</div>

中间两张用相同的 0 到 0.2 HDR 范围预览。把视线放在角色轮廓内，可以看到背景已经受光时，部分人物区域还要等下一批几何绘制。

<span id="gbuffer"></span>

<span id="g-buffer材质先存在照明颜色随后建立"></span>

#### 效果共用的表面颜色、方向与分类

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/surface-colour.png"><img src="/images/rendering-analysis/endfield/surface-colour.png" alt="主材质后的表面颜色" loading="lazy" width="1000" height="419"></a><figcaption>主材质后的表面颜色</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/surface-normal.png"><img src="/images/rendering-analysis/endfield/surface-normal.png" alt="相同表面的法线编码" loading="lazy" width="1000" height="419"></a><figcaption>相同表面的法线编码</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/unlit-hdr.png"><img src="/images/rendering-analysis/endfield/unlit-hdr.png" alt="尚未完成照明的 HDR 目标" loading="lazy" width="1000" height="419"></a><figcaption>尚未完成照明的 HDR 目标</figcaption></figure>
</div>

表面色已经能识别植被、石阶和角色，法线保存方向。此时 HDR 目标大体接近黑色。这组图说明表面信息与受光颜色处在不同数据中。

##### 八面体编码怎样保存方向

三维单位方向只有两个独立自由度，可以用两个分量保存。这里的法线采用八面体编码，先按方向分量的绝对值总和投影，再把下半部分折叠到二维区域。

AO 着色器先把这两个通道解码成三维单位方向，再变换到观察空间，与深度一起判断邻近表面是否遮挡。

表面颜色按 sRGB 储存，方向与控制则按数值编码。解释这些输入时，色彩转换、方向解码和分类读取需要分别处理。

##### 分类照明怎样加入已有颜色

全屏照明按模板类别筛选表面，再执行对应分支。颜色按下式合成

$$
C_{\text{new}}=C_{\text{lighting}}+
\alpha_{\text{output}}C_{\text{old}}
$$

这里的 alpha 控制保留多少已有颜色，具体含义取决于该次绘制的混合因子。

一轮全屏照明结束后，某些角色区域仍未完成颜色。后面的几何着色直接读取环境光与雾，把专用材质接入当前 HDR。

<span id="auxiliary"></span>

<span id="辅助几何屏幕上的数据还能返回顶点阶段"></span>

#### 屏幕数据怎样返回顶点阶段

屏幕上的数据还会沿着下面的路径回到顶点阶段。

| 步骤 | 保存或读取什么 |
|---|---|
| 分离辅助可见性 | 复制主法线与深度，保留尚未写入的辅助颜色 |
| 辅助几何栅格化 | 写入方向、分类标记和深度 |
| 辅助标量计算 | 根据这些输入生成标量及另一份深度 |
| 后续几何求值 | 顶点阶段读取法线、标量、深度与标记 |
| 辅助输出 | 写颜色与法线，并接回公共运动 |
| 后续合成 | 根据可见性和类别，叠加辅助颜色 |

它说明屏幕数据并非只能交给最后的像素效果。前面栅格化得到的表面信息，可以被后面的几何处理再次读取。

辅助颜色有独立的深度测试和分类条件，采用预乘式颜色合成，并只更新 RGB。写入范围、深度是否更新和哪些分量保留，需要与辅助程序一起理解。

将辅助颜色和主颜色分开保存，合成时就能只更新通过深度与分类测试的区域，同时保留其余表面的受光结果。

<span id="vegetation-coverage"></span><span id="植被轮廓与双面方向"></span>

## 竹叶的轮廓和竹林的明暗

### 叶片的边缘在哪里裁出来

树冠图集在叶缘之外也保留了颜色。为了让面片呈现叶片的轮廓，第一遍绘制时就要按透明度裁剪，只给保留的区域写入深度。

#### 叶缘先进入深度，颜色复用同一覆盖

树冠的深度预绘制读取颜色图 alpha，并与一个随观察方向调整的阈值比较，低于阈值的片元被丢弃。几何面片因此只在叶簇轮廓内建立深度。后面的树冠颜色路径使用相等深度测试、关闭深度写入，复用已经建立的覆盖。

叶缘在深度阶段就裁好了。资源表用 alpha 展示叶片形状，实际绘制时先按阈值决定像素能否通过。

#### 方向图 RG 需要按该材质的编码恢复

树冠代表颜色程序读取另一张数值图。其 RG 并不是直接把 $z=\sqrt{1-x^2-y^2}$ 接到两个解码分量之后。令 $x=2R-1$、$y=2G-1$，本路径先算

$$
h=1-x^2-y^2,\qquad
n=(2x\sqrt h,\;2y\sqrt h,\;2h-1)
$$

上式描述编码的有效范围。随后调整方向强度、归一化，再用模型的切线、切线副方向与几何法线转到世界空间。相同一张 RG 纹理若按另一种常见法线格式读取，会得到不同方向，进而改变叶片上的明暗和反射。

#### 背面方向与材质控制分开处理

程序根据材质／顶点条件决定是否启用双面调整。启用时，正反面符号参与局部方向的横向分量变换，也参与世界方向的最后处理，使背面不能简单沿用正面朝向。这个条件来自实际材质与几何输入，并不等于整片竹林都使用一个固定的双面开关。

同张数值图的 B、A 还参与材质响应、局部遮蔽及分类相关控制。颜色纹理的 alpha 则服务前置轮廓。这是两张纹理里的不同 alpha，不能把它们统一称为叶片透明度。细竹叶与低面数树冠采用不同几何和变体，资源规模与当前状态仍需按各自提交理解。

<span id="environment-volume"></span><span id="竹林表面的方向性环境受光"></span>

<span id="三层环境光位置查询与一阶方向重建"></span>

### 同一位置的两个朝向为什么亮度不同

取石阶上彼此靠近的顶面和侧面。即使它们查到同一处空间光照，法线朝向不同，最后得到的环境光也会不同。原因在于每个位置既保存颜色幅度，又保存随方向变化的系数。

#### 同样的网格数，覆盖不同的世界范围

近、中、远三层的网格都是 128 × 64 × 128。把单元间距从 0.5 增至 2 和 8，就能用相同数量的采样点覆盖更远的区域。

| 层次 | 每格步长 | 完整覆盖尺寸 |
|---|---:|---|
| 近层 | 0.5 | 64×32×64 世界单位 |
| 中层 | 2 | 256×128×256 世界单位 |
| 远层 | 8 | 1024×512×1024 世界单位 |

世界单位没有换算为米。覆盖中心还受参考位置与偏移控制，这不是三个永远固定在原点的盒子。

采样坐标包含周期寻址

$$
uvw=\operatorname{fract}\left((P\,s+0.5)
\left(\frac1{128},\frac1{64},\frac1{128}\right)\right)
$$

$P$ 是经过相应参考变换的位置，$s$ 为本层位置乘数。循环坐标与层边界权重共同决定当前位置读取什么数据。

#### 边界同时检查水平与竖直范围

当前近层的水平、竖直淡出起点约为 29 和 13，过渡宽度为 2，中层为 116、52 和 8，远层为 464、208 和 32。

近层淡出量为 $f_0$，中层淡出量为 $f_1$，相邻层权重可整理为

$$
w_0=1-f_0,\qquad w_1=f_0(1-f_1)
$$

其余影响继续交给更远层。边界判断使用水平最大距离与竖直距离，不能用简单球形距离完整替代。

#### 幅度与三段系数组成方向光照

每层由两张体积配合，一张保存 HDR 基础幅度，另一张沿高度分成三段，分别保存红、绿、蓝的方向系数，所以后者高度恰好是前者的三倍。

![近层方向系数体积的一张深度切片](/images/rendering-analysis/endfield/environment-directions.png)

这张图是系数编码，三个高度区域对应三种颜色的方向信息，不是三张场景照片。对每种颜色，幅度 $A$ 与系数采样 $c$ 解码为

$$
B=A(4c-2),\qquad L(N)=\max(A+B\cdot N,0)
$$

$B$ 是带正负号的方向项，$N$ 为着色方向。相同位置的表面可以因朝向不同得到不同照明。只采一个 RGB 后直接乘底色，会丢掉这部分信息。

各段的纵向坐标还限制在半纹素边界内，防止线性过滤跨入另一颜色的系数区。层间混合后继续加入低频环境项，并由按亮度加权的方向信息求一个环境主方向，供材质控制。

采样时让相邻两层在交界处平滑过渡，避免相机移动时同一块石阶突然改变亮度。

#### 从一个着色点走完空间光照查询

<figure class="rendering-diagram"><a href="/images/rendering-analysis/endfield/directional-volume.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/endfield/directional-volume.svg" alt="方向环境光查询示意，三层覆盖、幅度与三段系数、按表面方向求值" loading="lazy" width="1000" height="1000"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*数据布局示意，外框不按世界尺寸比例绘制。体积切片的实际图像见前图。这里说明它们如何组成一个方向函数。*

例如，近层淡出量 $f_0=0.25$，中层淡出量 $f_1=0$，则近层占 75%，中层占 25%。两层已经用完全部权重，远层在这个例子里不参与。

每层的读取可拆成以下操作

1. 世界位置转换到该层的参考空间，再按该层网格尺度生成循环坐标。
2. 从 128×64×128 的幅度体积取得三个颜色幅度。
3. 对红、绿、蓝分别去对应的系数段读取三维方向向量。
4. 将系数从归一化存储恢复成带正负号的方向项。
5. 按覆盖权重组合相应系数与低频环境项，再结合材质着色方向求值。

三个系数段共享同一份空间布局。设段内纵坐标为 $u_y$，颜色段序号为 $j=0,1,2$，其布局关系为 $v_y=(u_y+j)/3$。实际先把段内坐标限制在半纹素边界以内，再映射到全纹理。否则在红色段的顶部做线性过滤时，可能混入下一段的绿色方向系数。这里的问题是颜色分量串读，不是普通的空间插值误差。

再固定位置，只旋转法线。设某颜色通道的幅度 $A=2$、方向系数 $B=(0.6,0,-0.2)$，朝 $+x$ 的面得到 2.6，朝 $-x$ 的面得到 1.4，朝 $+z$ 的面得到 1.8。两面明暗的差别直接来自法线与 $B$ 的点积。

系数提供的是低阶方向变化，无法单独表达任意尖锐的镜面反射。角色的高光、主光明暗和环境方向可以共同影响最终材质，不能把这份方向场当成整套反射模型。

<span id="shadows"></span>

<span id="阴影既服务表面也服务空气"></span>

### 物体与空气中的光源遮挡

同一片竹叶可以遮住石阶上的阳光，也可以让叶后的一段空气少接收到光。两处都需要光源视角的深度，但查询位置不同。

场景阴影按光源视图组织到图集中。主照明利用它判断物体是否收到光，雾的局部体积更新也读取它，控制空间中的散射光是否被遮挡。

同一遮挡关系因此影响两件事，石面受到多少直接光，以及相机前方空气里能积累多少光。只在最终表面颜色上乘阴影，无法替代雾生成时的阴影查询。

辅助几何还有自己的深度目标。它由另一组绘制写入，后续用途也与光源阴影不同。

表面照明和体积雾可以共用这张阴影图集。前者查询着色点是否被遮挡，后者则沿视线在多个位置查询光照。

<span id="ao"></span><span id="接触暗部与环境遮蔽"></span>

<span id="环境遮蔽方向搜索历史稳定与保边过滤"></span>

### 贴着石阶的暗线怎样保留下来

石阶边缘的暗线很窄。环境遮蔽（AO）要从周围深度判断哪些方向被挡住，又要过滤稀疏采样带来的噪声。若平均时跨过台阶边界，暗线就会扩散到旁边的平面上。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/figures/endfield-ao-ground.png"><img src="/images/rendering-analysis/figures/endfield-ao-ground.png" alt="石阶接缝附近的遮蔽系数" loading="lazy" width="690" height="289"></a><figcaption>石阶接缝附近的遮蔽系数</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/endfield-ground-final.png"><img src="/images/rendering-analysis/figures/endfield-ground-final.png" alt="对应区域的最终地面" loading="lazy" width="690" height="289"></a><figcaption>显示转换后的石阶接缝</figcaption></figure>
</div>

左图帮助定位遮蔽区域。右图还包含材质和直接阴影，不能用二者的亮度差估计 AO 强度。

AO 近似描述附近几何对环境方向的遮挡。当前路径从可见深度搜索局部地平线，再稳定和过滤结果。

#### 三个方向、三个距离与正负两侧

每像素构造三个方向，方向间隔约为 $\pi/3$。每方向向正、负两侧各取三个距离，形成 18 个核心深度查询。

距离含有扰动与幂函数分布。采样半径变大时，根据其对数选择较粗深度层级，不是所有查询都读取完整分辨率。

先用深度恢复观察空间位置，再求出投影法线两侧的地平线角。两侧的遮挡角度共同决定当前像素还能接收到多少环境光。

#### 搜索半径先从空间尺寸转换成像素尺寸

AO 希望搜索一个有空间意义的邻域，但实际查询发生在屏幕深度上。程序先重建当前观察空间位置 $P$，再估计相邻屏幕像素在该深度对应的空间宽度 $\Delta x$。给定空间半径 $R$，像素搜索半径为

$$
r=\min(R/\Delta x,48)
$$

同样的空间半径投影到较近的表面时会覆盖更多像素。将屏幕半径限制在 48 像素以内，再换算回实际覆盖的空间距离，后续衰减就能与采样范围保持一致。

三个方向使用每像素扰动 $\xi_1$ 旋转

$$
\theta_i=(i+\xi_1)\pi/3,\qquad i=0,1,2
$$

每方向三个距离的排列可整理为

$$
\xi_{ij}=\operatorname{fract}\bigl[\xi_2+0.6180(i+3j)\bigr]
$$
$$
\rho_{ij}=r\left[\left(\frac{j+\xi_{ij}}3\right)^p+\frac{1.3}{r}\right],
\qquad j=0,1,2
$$

$p$ 是当前距离分布参数。偏移在查询前舍入到像素网格，并分别用于正负两侧。由未舍入偏移长度的 $\log_2$ 再减去层级偏置，限制到可用深度 mip 范围。这把较远的查询交给较粗深度，减少对高频细节的过度依赖。

屏幕坐标的位排列和一个对 64 取模的时间参数共同产生二维扰动。相邻像素使用不同的采样位置，采样点也会随时间变化。

#### 地平线搜索记录的是角度边界

<figure class="rendering-diagram"><a href="/images/rendering-analysis/endfield/ao-horizon-flow.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/endfield/ao-horizon-flow.svg" alt="终末地 AO 示意，三条方向线的正负两侧搜索，随后分别进行时序和保边过滤" loading="lazy" width="1000" height="1110"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*采样与处理流程示意，点位仅说明三个方向、三个步长和正负两侧。实际位置包含扰动和距离重分布。*

对当前搜索方向，程序以视线和屏幕方向张成一个切片平面，将表面法线投影到这个平面。投影长度表示原法线与该切片的关系，投影方向则给出切片中的法线角度。

每个深度样本恢复为观察空间点 $Q$，计算从中心指向它的单位向量

$$
D=\frac{Q-P}{\|Q-P\|},\qquad c=D\cdot V
$$

$V$ 是指向相机的视线方向。程序不是看到一次较近深度就立即把像素记为“被挡住”。它用距离衰减把这个角度候选拉回未遮挡基线，再分别更新正、负两侧最强的地平线候选。远处样本、离开有效空间半径的样本因此不会和近处遮挡拥有相同作用。

距离衰减还会单独缩放相对位移的深度分量，然后才计算长度。这使视线方向上的大深度落差可以被额外削弱，降低屏幕可见薄片被错误解释为厚实遮挡物的影响。该控制项不是再次缩放最终 AO，而是在决定哪些样本足以推进地平线时发挥作用。

#### 从两侧角度积分到最终标量

两侧候选经近似反三角函数变成边界角 $h_+,h_-$。记投影法线的有符号角度为 $\phi$，其归一化投影与视线的点积为 $c_n$，投影长度为 $\ell$，单个方向的主要贡献为

$$
I=\frac{0.95\ell+0.05}{4}
\left[
2c_n+2(h_+-h_-)\sin\phi
-\cos(2h_-+\phi)-\cos(2h_+-\phi)
\right]
$$

积分时保留地平线两侧的角度、法线方向与投影长度。反三角函数可以用近似计算来降低多方向采样的开销。

三个方向的和还包括小搜索半径时的补偿项，取平均后进行幂变换、最小值限制，再乘约 0.6667 并写入归一化目标。因而前面实际遮蔽图用 0～0.67 显示，是为了匹配这份输出的尺度，不能看到“最亮不到一”就认定所有区域都被额外遮挡了三分之一。

#### 同时生成相邻表面的连续程度

邻域深度差形成边界判断，包含

$$
e=\operatorname{clamp}\left(1.25-\frac{\Delta z}{0.011z},0,1\right)
$$

结果按四个方向量化打包。深度不连续处限制跨边界混合，避免将前景遮蔽带到后方表面。

把两张图配对看，遮蔽值决定暗多少，边界值决定周围哪些像素可以一起过滤。

#### 历史保存遮蔽、深度和权重

| 历史分量 | 写入内容 |
|---|---|
| 第一分量 | 稳定后的遮蔽 |
| 第二分量 | 缩放截断后的深度标量 |
| 第三分量 | 历史混合权重 |
| 第四分量 | 当前为零的占位 |

深度标量是 $\min(0.01z,1)$。比较在这个表示中进行，差值不能直接解释成米。

当前遮蔽 $a$、旧遮蔽 $a_h$ 与 UV 运动 $v$ 进入

$$
m=\left\lVert v(1720,720)\right\rVert
$$
$$
w_h=0.97e^{-0.05m}e^{-500|d-d_h|}
$$
$$
a'_h=\operatorname{clamp}(a_h,a_{\min,3\times3},a_{\max,3\times3})
$$
$$
a_{\text{out}}=\operatorname{lerp}(a,a'_h,w_h)
$$

运动在半分辨率像素空间中计算。移动越大，旧对应关系越不可靠，深度变化越大，越可能换成另一表面。旧遮蔽还被限制到当前邻域范围，避免过时暗带跨过新边界。

超出屏幕时权重归零，功能关闭时直接输出当前遮蔽。即使静止且深度一致，基础混合仍保留约 3% 当前结果。

#### 边界两侧都允许，才充分混合

每方向边界量保存为四档。读取后恢复到零到一，再让中心方向值与邻居反方向值相乘，双方都认为可以跨过时，混合才充分发生。

过滤还包括对角组合权重与中心权重，最终按总权重归一化。当前中心项为 $1.2\times0.2=0.24$。

每个 8×8 工作组中，一线程处理水平相邻两个像素，形成 16×8 输出区域。随后再做一轮保边处理，最后读取中心与四个对角位置上采样。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/ao-raw.png"><img src="/images/rendering-analysis/endfield/ao-raw.png" alt="半分辨率原始遮蔽" loading="lazy" width="1000" height="419"></a><figcaption>半分辨率原始遮蔽</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/ao-filtered.png"><img src="/images/rendering-analysis/endfield/ao-filtered.png" alt="历史与过滤后的全分辨率遮蔽" loading="lazy" width="1000" height="419"></a><figcaption>历史与过滤后的全分辨率遮蔽</figcaption></figure>
</div>

两图均以 0 到 0.67 预览。原始结果包含较细碎的变化，后图经过多步稳定和过滤。两者之间不只差一次模糊。

最后五点上采样没有再次读取深度。主要深度约束已在历史和边界过滤中完成，不能把每一步都统称为深度双边过滤。

#### 保边量的打包与双向检查

四方向连续程度先乘约 2.9 并舍入到 0～3，再各占 2 位放入同一字节。恢复时分别提取四个字段并除以三。因此它只提供四档边界许可，不是高精度深度，也不是四个方向的 AO。

对于水平相邻像素 $p,q$，一项连接权重可以写成

$$
w_{p\leftrightarrow q}=e_{p,\rightarrow}e_{q,\leftarrow}
$$

假设当前像素向右的连续程度为 1，右侧邻居向左却给出 0。两者相乘为 0，过滤就不会跨过这条边。若分别为 $2/3$ 和 $1/3$，跨边权重只有 $2/9$。

对角贡献还组合了相邻连接并带有约 0.425 的系数，加上中心项和各方向项后统一除以权重和。这个归一化很关键，同样数值的平坦区域，即使因为边界丢掉某些邻居，也应维持原有标量，而不是因邻居减少而自动变暗。

历史深度差决定能否沿用旧表面，3×3 邻域限制过时的遮蔽值，边界量决定哪些相邻像素可以混合。先完成这三项判断，再用五点上采样恢复全分辨率。

#### 临时数据与历史的数据寿命不同

原始遮蔽、过滤结果和边界数据属于当前帧临时结果，其中部分存储后面会被反射改作其他用途。跨帧历史则必须保留到下一次使用。

同一张纹理在不同阶段可以保存不同数据。覆盖旧值前要先完成对它的读取，避免后面的着色器采到另一种含义的值。

<span id="reflections"></span><span id="表面反射与历史颜色取样"></span>

<span id="反射先求采样位置再从历史画面取色"></span>

## 用当前深度寻找反射落点，再从历史颜色中取色

看后方红衣角色脚下的红色倒影。把屏幕反射的混合权重调到零，地上的红色会减弱，浅色反光仍能留下。要解释这一点，得同时跟踪屏幕空间反射（SSR）的命中位置、重投影后的旧画面，以及屏幕之外的环境探针。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/reflection-original-detail.png"><img src="/images/rendering-analysis/endfield/reflection-original-detail.png" alt="原流程，地面保留屏幕反射，包含人物下方的倒影。" loading="lazy" width="700" height="466"></a><figcaption>原流程，地面保留屏幕反射，包含人物下方的倒影。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/reflection-probes-detail.png"><img src="/images/rendering-analysis/endfield/reflection-probes-detail.png" alt="屏幕反射权重置零，保留环境探针和其余照明。" loading="lazy" width="700" height="466"></a><figcaption>屏幕反射权重置零，保留环境探针和其余照明。</figcaption></figure>
</div>

左图把屏幕反射与环境探针混合。右图将屏幕反射权重设为零，保留环境探针、直接高光及其余光照。观察石阶的接缝和红色反光，可以区分两种反射各自保留的细节。

屏幕反射能保留附近物体的颜色和轮廓。探针提供范围更广的环境色，因此移除屏幕反射后，地面仍会有镜面亮度。

<figure class="rendering-diagram"><a href="/images/rendering-analysis/endfield/reflection-routing.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/endfield/reflection-routing.svg" alt="终末地反射流程，当前深度查询命中位置，经运动和旧深度验证后读取历史颜色。颜色与权重分别过滤，再与环境探针混合" loading="lazy" width="1000" height="1100"></a><figcaption>屏幕反射与探针反射的混合流程</figcaption></figure>

<span id="reflection-selection"></span>

#### 哪些表面值得发起屏幕空间查询

准备阶段在 1720×720 的半分辨率上读取深度、法线及材质参数。法线先按八面体编码解开。两份表面方向的选择还受到恢复位置之间的距离控制，环境相关的表面调节继续改变用于反射的方向与粗糙程度。因此后面的反射并非只拿一张未经处理的法线图求镜像方向。

将这条路径最终使用的粗糙度控制记为 $r$，法线与视线夹角的绝对余弦记为 $n_v$，线性视空间深度记为 $z_v$。屏幕反射的查询权重为

$$
w_0=[1-\operatorname{smoothstep}(0.2,0.6,r)]
\,[1-\operatorname{saturate}(2n_v-1)]\,f_z
$$
$$
f_z=\begin{cases}
1,&r<0.1\\
\operatorname{saturate}[(100-z_v)\,0.1],&r\ge0.1
\end{cases}
$$

粗糙度越大，反射轮廓越模糊，越适合减少屏幕查询。掠射方向保留较高的权重。对于有一定粗糙度的表面，还可以随距离增加逐渐降低查询权重。

这个单通道 8 位值表示查询优先级。取得高权重的像素也可能在下一步找不到交点。

#### 按屏幕块分配两种采样预算

每个 8×8 半分辨率块先汇总像素分类。有效权重达到阈值后，$r<0.3$ 的像素进入高采样类别，$0.3\le r<0.6$ 进入低采样类别。其他像素不需要发起有效查询。组内归约后，将块坐标压入对应列表，再按列表发起间接分派。

| 屏幕块类别 | 深度搜索预算 |
|---|---|
| 含高精度反射像素 | 高精度像素最多检查 128 个候选点，其余像素仍可使用较低预算 |
| 只需低精度反射 | 检查 16 个候选点 |
| 无有效查询 | 直接写入默认坐标与零权重，跳过深度搜索 |

每个 8×8 的块先选择处理路径，块内 64 个像素再分别决定搜索次数。这样，只有一小段光滑边缘落入块内时，其余像素也能避免不必要的采样。

<span id="reflection-trace"></span>

#### 沿反射方向寻找深度相交位置

程序由当前深度恢复视空间位置 $P$，把表面方向变换到同一空间，再计算反射方向

$$
R=\operatorname{reflect}(\operatorname{normalize}(P),N_v)
$$

它将这条方向投影到屏幕，按屏幕边界限制搜索线段，再依据当前预算得到屏幕坐标和投影深度的每步增量。起始位置加入与像素和帧状态有关的扰动。若一个步长投影后不足一个像素，还会调整起始偏移，减少反复查询起点附近。

两种查询程序都以四个连续候选为一组，读取深度纹理的第零级。粗糙反射的过滤阶段才会根据覆盖范围选择其他层级。这样能分别控制交点的定位精度和反射的模糊范围。

记候选射线的投影深度与已见表面深度之差为 $d$，一次步进的深度容差为 $\epsilon=\max(|\Delta z|,10^{-4})$。候选满足

$$
|d+\epsilon|<\epsilon
\quad\Longleftrightarrow\quad
-2\epsilon<d<0
$$

才进入命中处理。四个候选中优先选择最早满足条件的一个，并用前后深度差作一次受限插值

$$
t=\operatorname{saturate}\left(\frac{d_{prev}}{d_{prev}-d_{hit}}\right)
$$

得到更细的屏幕落点。这是有限采样与厚度容差下的近似相交，深度只记录当前视图可见表面，遮挡背后的几何不会因此自动变得可查询。

#### 找到当前落点以后，还要验证旧帧对应

命中位置越靠近屏幕边缘，权重越低。以 UV 到最近边缘的距离 $b$ 构造 $\operatorname{saturate}(b/0.1)$，乘到已有查询权重上。超出屏幕或贴近边缘的结果，不能与画面内部结果同等使用。

有了当前落点，再读取**命中表面**的运动，用[四次方解码](#motion)把它映射回旧帧。若历史深度可用且校验开启，程序会还原两处的空间位置，检查以下条件

$$
\|P_{old}-P_{hit}\|\le\max(0.25,0.01z_v^2)
$$

深度差超过阈值就将有效权重清零。阈值随视图深度增大，允许远处表面有更大的重投影误差。

没找到交点时，程序写回当前像素坐标，同时把有效权重设为零。因此调试坐标图时还要一起查看权重图，否则很容易把默认坐标误认为一次有效命中。

<span id="reflection-history"></span>

#### 命中坐标、反射颜色与有效权重分别保存

查询结果包含三种用途不同的数据，旧画面中的二维坐标、当前有效权重，以及用于历史响应和粗糙度过滤的控制。两张二维坐标／控制图使用双通道十六位归一化存储，当前有效权重使用单通道八位存储。

颜色读取阶段再恢复到主视图尺寸。记全分辨率像素坐标为 $p$，画面尺寸为 $S$，半分辨率坐标图的值为 $u_r$

$$
u_h=u_r+\frac{p\bmod2}{S},\qquad
C_r=C_{\text{history}}(u_h)
$$

同一个半分辨率位置对应四个全分辨率像素，余数项保留四者的子像素差异。它没有为每个全分辨率像素重新执行一遍完整查询。

#### 极亮颜色先压缩，再参与过滤

旧 HDR 取色后，先按最大分量压缩

$$
F(C)=\frac{C}{1+\max(C)}
$$

极亮样本各通道按同一个分母缩小，减轻它在过滤中的支配程度。这里是可逆的中间计算域，过滤结束后还会按 $F^{-1}(X)=X/[1-\max(X)]$ 恢复 HDR。它并不是最后的显示调色。

颜色与有效权重随后**分别进行历史过滤**。权重使用标量邻域，颜色则转到 YCoCg 亮度／色差空间。两者都读取当前 3×3 邻域，结合轴向及对角范围、均值和 $1.25\sigma$ 构造允许区间，再限制重投影后的历史。

颜色的历史裁剪沿“区间中心到旧颜色”的方向缩回允许盒内，保持分量间的对应。两条历史路径的混合权重均为 $0.97q$，其中 $q$ 来自查询阶段生成的运动与深度相关控制，**0.97 是上限系数，不是全图固定使用 97% 旧结果。**

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/reflection-trace-mask.png"><img src="/images/rendering-analysis/endfield/reflection-trace-mask.png" alt="深度搜索和历史位置检查后的有效权重。" loading="lazy" width="1200" height="502"></a><figcaption>深度搜索和历史位置检查后的有效权重。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/reflection-mix-mask.png"><img src="/images/rendering-analysis/endfield/reflection-mix-mask.png" alt="历史与尺度处理后，实际交给照明的混合权重。" loading="lazy" width="1200" height="502"></a><figcaption>历史与尺度处理后，实际交给照明的混合权重。</figcaption></figure>
</div>

左图保存单次深度搜索与历史位置检查后的权重，右图保存时序和多尺度过滤后的混合权重。邻域过滤会把有效信息扩散到周围像素，所以光照阶段要用右图决定屏幕反射占比。

#### 粗糙表面怎样得到更宽的反射

查询程序还根据粗糙程度估算反射的屏幕足迹。其中角宽关系为

$$
\theta=\arccos\left(0.244^{1/(2/r^4-1)}\right)
$$

它结合查询距离、观察方向与表面切向，将两个方向的展开投影回屏幕，再由足迹估计对数过滤层级，当前限制在零到六。极光滑的分支直接使用较细结果，粗糙表面则从颜色层级取得更宽的平均。

合成时，在相邻两个整数层级上各读取一组 4×4 颜色样本。空间核为 $[1,3,3,1]/8$ 的二维组合，并乘深度差权重

$$
w_{ij}=k_i k_j\,\exp[-0.01|z_{ij}-z_c|]
$$

分别归一化两层结果，再按层级的小数部分插值，最后恢复 HDR。深度差限制不同距离表面随意混在一起，但它并不能补出视图之外缺失的几何。

<span id="reflection-probes"></span>

#### 未命中和低权重区域由环境探针补足

场景照明先计算环境反射。用八面体映射把反射方向转换成二维坐标，再按探针索引选择纹理数组的层。这里使用一张 **576×576、32 层、10 级 mip 的二维纹理数组**。着色时只需查询覆盖当前表面的探针。

局部探针按屏幕分区与深度分区的位集合交集筛选，再检查着色位置是否位于各自的空间范围。记录可以给出盒内方向修正开关、边界淡出与亮度调整。开启盒内修正时，程序把反射方向变换到局部空间，求射线与盒边界的交点，再由修正方向查询环境。未开启时沿原反射方向查询。该分支按每条记录分别判断。

多个记录按剩余权重依次组合

$$
C_{env}\leftarrow C_{env}+T\alpha_i C_i,\qquad
T\leftarrow T(1-\alpha_i)
$$

剩余量仍大于 0.01 时，再由默认环境层补足。这里既有空间筛选也有剩余权重，不能把它写成所有探针颜色无条件相加。

最后，用前面得到的屏幕反射颜色 $C_s$ 与最终有效权重 $w_s$ 组合

$$
C_{reflection}=w_sC_s+(1-w_s)C_{env}
$$

当 $w_s=0$，反射项完全来自环境探针。$w_s$ 接近 1 时，屏幕结果占主导。接下来还要乘材质镜面基色、视角和粗糙度响应以及遮蔽值。这就是关闭屏幕反射后地面仍有余亮的原因。

<span id="fog"></span><span id="雾的散射透射与空间层次"></span>

<span id="体积雾局部介质与沿视线累积是两种数据"></span>

## 远处的雾加了多少光，又挡住多少光

沿着相机到石阶的视线，每一段空气都向眼睛散射一部分光，也会衰减更远处传来的光。局部体积记录单段的散射与消光。累积体积则回答一个表面真正需要的问题，从相机到这段深度，总共经过了多少雾？

#### 每个空间位置先得到散射与消光

局部生成阶段读取空间位置、灯光、阴影与相关介质参数，输出散射源 $S$ 和消光系数 $\sigma$。它还读取已有累积体积，说明当前局部更新可以利用前次结果。

空间中的各点可以独立求值，但沿一条视线的累积不能完全独立，远处一段空气收到的贡献，要乘上近处已经消耗后剩余的透射率。

#### 按深度层顺序积分

程序通过投影关系恢复每层位置，计算相邻层之间的距离 $\Delta s$。当前段的透射为

$$
t=e^{-\sigma\Delta s}
$$

距离淡入权重由沿途距离与当前参数形成

$$
w=\operatorname{saturate}(s_{\text{accumulated}}k_f)
$$

在有效的正消光范围内，主要累积可整理为

$$
L_{\text{new}}=L_{\text{old}}+
T_{\text{old}}S\frac{1-t}{\sigma}w
$$
$$
T_{\text{new}}=T_{\text{old}}\operatorname{lerp}(1,t,w)
$$

$L$ 表示已经加入视线的散射，$T$ 表示还剩多少表面光能够透过。每一层都写出到该深度为止的 $(L,T)$，供表面按深度查询。

当消光系数 $\sigma$ 接近零时，直接计算 $(1-t)/\sigma$ 容易出现消减误差。利用 $t=e^{-\sigma\Delta s}$，这一项在 $\sigma$ 趋近零时的极限为 $\Delta s$。实现时可以在极小值附近改用这个极限，避免除零。

#### 每个线程各自完成一列积分

<figure class="rendering-diagram"><a href="/images/rendering-analysis/endfield/fog-integration.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/endfield/fog-integration.svg" alt="体积雾数据流示意，局部散射与消光逐段积分，保存累积颜色和透射率" loading="lazy" width="1000" height="1050"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*沿视线逐段累加散射，并把透射率传给下一段。下图分别展示近处与远处的雾。*

积分使用 8 × 8 × 1 的工作组。一个线程固定横纵位置，沿一整列从近到远循环，保存已累积的散射、透射率和上一层位置。不同列可以并行，同一列里远处的光要先知道近处还允许多少光通过。

深度层不是简单等距切片。程序先对层序号作指数映射，再经当前投影参数与逆变换恢复位置，最后计算两个实际位置的欧氏距离 $\Delta s$。因此同样“向后一层”，对应的空气长度可以不同，使用固定层长会让消光强度随深度产生错误偏差。

在消光系数为正时，沿深度循环的伪代码如下

~~~text
L = 0，T = 1，累计距离 = 0
逐层：
    恢复当前层空间位置，计算到上一层的距离
    读取这一段的局部散射源 S 和消光 σ
    计算段透射 t 和距离淡入 w
    L += T × S × (1 − t) / σ × w
    T *= 1 + w × (t − 1)
    保存当前累计 (L, T)，再前进到下一层
~~~

初始 $L=0$ 表示还没有空气光，$T=1$ 表示入射光尚未衰减。若把 $T$ 也初始化为零，后面每一段的贡献都会被乘成零。

用两段相同空气举例，令 $\sigma=0.5,\Delta s=1,S=0.5,w=1$，单段透射约为 0.6065。第一段之后，$L\approx0.3935,T\approx0.6065$。第二段之后，$L\approx0.6321,T\approx0.3679$。第二段新增的散射只有约 0.2386，因为它还要穿过第一段空气。

若把两段散射直接相加，会得到 0.7870，比正确值多约 0.1549。差值恰好来自第一段对第二段光线的衰减。

距离淡入 $w$ 同时用于散射增量与透射变化。$w=0$ 时，该段既不增加散射，也不减少剩余透射，$w=1$ 时使用完整段积分。它不是积分完成后随意乘到最终雾色上的透明度。

#### 同一体积里的近层与远层有什么差别

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/fog-scattering-near.png"><img src="/images/rendering-analysis/endfield/fog-scattering-near.png" alt="累积散射，较近的深度层" loading="lazy" width="626" height="360"></a><figcaption>累积散射，较近的深度层</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/fog-scattering-far.png"><img src="/images/rendering-analysis/endfield/fog-scattering-far.png" alt="累积散射，较远的深度层" loading="lazy" width="626" height="360"></a><figcaption>累积散射，较远的深度层</figcaption></figure>
</div>

两张从同一累积体积取较近和较远切片，采用相同的 0 到 0.05 预览范围。远层出现更明显的空间分布，预览达到白色只表示超出此显示标尺，不代表实际数据在这里截断。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/fog-transmittance-near.png"><img src="/images/rendering-analysis/endfield/fog-transmittance-near.png" alt="透射率，较近的深度层" loading="lazy" width="626" height="360"></a><figcaption>透射率，较近的深度层</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/fog-transmittance-far.png"><img src="/images/rendering-analysis/endfield/fog-transmittance-far.png" alt="透射率，较远的深度层" loading="lazy" width="626" height="360"></a><figcaption>透射率，较远的深度层</figcaption></figure>
</div>

这里单独显示 alpha 中的透射率。较亮表示保留较多表面光，较暗表示经过更多衰减。切片来自深度层序列，不按等距离的米数解释。

这组图把“空气加进多少光”和“空气让原有光剩多少”分开显示。单独展示最终雾色，很容易遗漏第二个量。

#### 场景和角色怎样按深度取雾色

表面已经得到自身颜色后，合成为

$$
C_{\text{out}}=T\,C_{\text{surface}}+L
$$

角色路径也读取这份累积体积，并与其他高度雾相关项组合。人物与背景因而共享同一视线上的空气条件，同时仍保留各自的材质计算。

局部更新需要先读取旧体积，积分才覆盖新结果。数据更新顺序本身就是效果正确性的条件，不能把累积体积当作每个步骤都可以随意清空的临时颜色。

<span id="screen-shafts"></span>

#### 径向光束为什么没有输出

空气散射之外，还可以在屏幕空间模拟光束。它先从场景颜色提取超过阈值的亮部，乘深度、画面边缘和光源中心附近的空间权重，再连续进行径向平均。颜色提取的亮度阈值为 0.62，当前径向程序每次使用 12 个样本。

将屏幕像素记为 $u$，光源中心记为 $c$，当前链的局部范围权重包括

$$
w_c=[1-\operatorname{saturate}(2\|u-c\|)]^2
$$

只有光源周围的有效区域与屏幕相交时，径向平均才会产生可见光束。交集为空时，亮部源和过滤结果都为零，体积雾的散射仍可照亮远景。

<span id="packed-character-geometry"></span><span id="人物形变与表面方向"></span>

<span id="人物顶点压缩方向蒙皮与双时刻位置"></span>

## 竹林中的角色与特效

### 一组骨骼权重怎样算出两帧位置

看角色脚下和发梢的轮廓时，要同时追踪当前姿态与上一帧姿态。以角色身体为例，先解码法线和切线，再看同一组骨骼权重怎样给出两个时刻的位置。

<figure class="rendering-diagram"><a href="/images/rendering-analysis/endfield/packed-geometry-flow.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/endfield/packed-geometry-flow.svg" alt="人物几何数据流，方向解码、当前与旧蒙皮、表面输出和运动分开组织。" loading="lazy" width="1120" height="690"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

#### 一个 32 位字可同时保存法线、切线方向和手性

位置后的一个 32 位存储槽，在压缩路径中按整数位解释

| 位段 | 含义 |
|---|---|
| 低 10 位 | 法线投影的第一个坐标 |
| 接下来的 10 位 | 法线投影的第二个坐标 |
| 再后面的 10 位 | 切线绕法线的方向参数 |
| 倒数第二位 | 是否采用压缩切线基 |
| 最高位 | 切线手性，恢复为负一或正一 |

前两段从无符号码恢复为带符号值，再乘约 $1/511$。以 $x,y$ 为投影坐标，先令 $z=1-|x|-|y|$，$z<0$ 时折叠 XY，最后归一化，得到模型法线。

第三段也先恢复为带符号归一化参数。程序用法线分量的循环差构造种子方向，得到与法线关联的参考基，再以该参数构造二维方向并归一化，在参考基中恢复切线。最高位决定副切线应采用哪一种手性。

因此，输入布局中看似只有一个浮点分量的槽位也可以承载完整的位编码数据。把这个浮点数的数值直接当成法线 X，会失去其中三组字段。

#### 骨骼行先混合，再同时变换位置与方向

实体记录中的标记决定是否蒙皮，以及采用一、二或四个骨骼影响。每个骨骼以三行四分量向量保存仿射变换，当前和旧骨骼各有基址。

对于二或四影响，先按权重混合矩阵行

$$
R_j=\sum_i w_i R_{i,j},\qquad j=0,1,2
$$
$$
p'_j=R_j\cdot(p_x,p_y,p_z,1)
$$

法线和切线使用相同行的前三个分量参与变换，不带位置的平移项。四影响分支按前两个、后两个组成两组后再相加，单影响分支直接读取相应骨骼行。归一化的输入权重参与运算，程序不会在这里再把它们除以权重和。

当前位置和旧位置各自使用对应的骨骼行，因此人物自己摆动的位移可以被保留下来。未启用蒙皮的分支则保留当前输入位置，并从备用输入取得旧位置。另一个实体控制还允许用当前蒙皮位置代替旧蒙皮位置，但仍保留旧物体和旧相机变换。

<span id="character-appearance"></span><span id="角色的表面色明暗与高光"></span>

### 为什么场景照亮后人物还是黑的

场景照明用模板区分人物和环境。人物先写入深度与表面属性，场景光照跳过这些像素，暂时留下较暗的轮廓。等角色专用着色器读取控制图和光照数据，再把计算出的颜色填回对应位置。

<span id="character"></span>

<span id="后续角色着色为何场景受光后还要绘制几何"></span>

#### 场景照明与人物着色的阶段对照

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/scene-lit.png"><img src="/images/rendering-analysis/endfield/scene-lit.png" alt="场景全屏照明完成" loading="lazy" width="1000" height="419"></a><figcaption>场景全屏照明完成</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/scene-and-characters.png"><img src="/images/rendering-analysis/endfield/scene-and-characters.png" alt="后续几何着色完成" loading="lazy" width="1000" height="419"></a><figcaption>后续几何着色完成</figcaption></figure>
</div>

两张图都显示 0 到 0.2 的 HDR 范围。角色由暗变亮时，背景结构仍然对齐。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/figures/endfield-character-before.png"><img src="/images/rendering-analysis/figures/endfield-character-before.png" alt="人物局部，全屏照明之后" loading="lazy" width="390" height="617"></a><figcaption>场景照明完成后的角色区域</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/endfield-character-after.png"><img src="/images/rendering-analysis/figures/endfield-character-after.png" alt="人物局部，几何着色之后" loading="lazy" width="390" height="617"></a><figcaption>补入角色专用着色后的同一区域</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/endfield-character-final.png"><img src="/images/rendering-analysis/figures/endfield-character-final.png" alt="最终人物外观" loading="lazy" width="390" height="617"></a><figcaption>显示转换后的角色局部</figcaption></figure>
</div>

从左到右依次是场景照明、角色专用受光和显示合成。最后一图还包含透明层、时序重建和调色。

##### 深度相等让着色落在已有表面上

角色的两个着色阶段要使用相同的蒙皮、裁剪和投影规则。后续几何使用相等深度测试时，深度稍有偏差就可能漏掉轮廓边缘的像素。

#### 身体法线、脸部色调与材质分类

人物主材质在照明之前保存后续所需的数据。下面三项分别解释分类标记、表面方向与脸部基础颜色。

##### 代表人物的材质目标还保存一个完整的整数标记字

中央身体和脸部的主材质程序从实体记录取得一个 32 位整数，按 RGB10A2 的位宽拆为四部分

$$
r=(F\mathbin{\&}1023)/1023,\quad
g=((F\gg10)\mathbin{\&}1023)/1023
$$
$$
b=((F\gg20)\mathbin{\&}1023)/1023,\quad
a=((F\gg30)\mathbin{\&}3)/3
$$

这样写正好能在 RGB10A2 目标中保留原整数的 32 个比特。读取时还要按对应着色器的字段布局拆开。

这和运动目标里的类别量不同。运动目标另写 RG 位移、B=1、A=0.4。最后一项经过两位 alpha 量化后读回为 $1/3$。一个是整数拆位保存，一个是浮点值经过目标格式量化，尽管二者都使用 RGB10A2，编码过程并不相同。

##### 身体法线从材质纹理恢复，再进入屏幕法线编码

身体材质先取法线纹理的 $a\times r$ 和 $g$

$$
x=2ar-1,\qquad y=2g-1,\qquad
z=\max\left(10^{-16},\sqrt{1-\operatorname{clamp}(x^2+y^2,0,1)}\right)
$$

然后才对 XY 乘法线强度，变换到世界切线基。使用 BC5 时，未存储的 alpha 按默认分量取值，强度为一。这个顺序说明材质强度并未重新计算 Z。它在已有方向上调整横向幅度，再通过归一化恢复单位长度。

背面会乘 $-1+2k_b$，正面乘一。当 $k_b=0$ 时，背面方向反转。随后归一化并编码到屏幕法线目标。

屏幕编码采用世界方向的 X、Z 作二维坐标，以 Y 区分上下半球

$$
q=N_{xz}/(|N_x|+|N_y|+|N_z|)
$$

当 $N_y\le0$ 时折叠 $q$，再存为 $0.5q+0.5$。[人物形变中的顶点压缩方向](#packed-character-geometry)的折叠轴与这里不应混淆。它们是两处独立的存储接口。

##### 脸部在材质颜色阶段已经加入一项视角色调

脸部主材质并非只复制底色。它先由表面到相机的方向 $V$ 和正反面调整后的法线 $N$ 计算

$$
s=\operatorname{saturate}
\left[(1-\operatorname{saturate}(0.85\operatorname{saturate}(N\cdot V)+0.15))k_s\right]
$$
$$
C_{base}=C_{texture}C_{tint}\left[(1-s)+sC_{view}\right]
$$

例如取 $k_s=0.5$，$C_{view}\approx(0.5395,0.1859,0.1746)$，基础乘色为白色。当表面正对观察方向时，$s$ 接近零，接近轮廓且 $N\cdot V=0$ 时，$s=0.425$。因此还没进入后续脸部光照，材质颜色就可能出现随朝向变化的偏色。

这一项只取决于视线方向，改变镜头就会改变明暗。几何投影还要额外比较光源深度，才能让兜帽或发丝投下的阴影跟着光源移动。

这条脸部路径和身体一样向 HDR 目标写零，向材质颜色写处理后的 RGB 与 alpha=1，脸部还向法线目标 alpha 写 0.4，身体的对应分量写零。后面的分类与照明通过这些不同字段继续选择处理方式。

<span id="character-material"></span>

<span id="代表脸部材质反射分配与受控明暗方向"></span>

#### 脸部的漫反射、高光与明暗方向

下面以竹林画面中央角色的脸部为例。面部网格包含 3,530 个三角形，材质把受光分区和表情图案分开处理。另一种贴图布局见[洛熙的脸部材质](#luoxi)。

##### 金属混合量同时影响两种颜色

表面基础颜色为 $C_b$，金属混合量为 $m$，介质高光缩放为 $k$

$$
C_d=0.96C_b(1-m)
$$
$$
C_s=\operatorname{lerp}(0.04k,C_b,m)
$$

漫反射颜色 $C_d$ 随金属量增大而减少，镜面基色 $C_s$ 从介质反射基值转向基础颜色。这个成对变化支持将 $m$ 解释为金属／非金属控制，而不是一个任意亮度参数。

高光宽度相关量为

$$
r_w=\max(r^2,0.0078)
$$

其中 $r$ 是当前程序使用的粗糙度类参数，后面还可以按条件把结果混向 0.01。它为非常窄的高光保留数值下限，又允许额外风格控制，不能只凭一张贴图通道推断全部高光外观。

这套通道约定适用于上面的脸部材质。换用其他部件时，先按材质布局解码控制图，再把粗糙度送入高光公式。

##### 主光与材质方向共同决定分区

程序将主光方向压向水平面，加入较小竖直分量后归一化。局部光向决定控制纹理的横向采样是否镜像。

控制纹理的一个分量 $b$ 根据光照侧别恢复为带符号横向量

$$
x=2b-1\quad\text{或}\quad x=1-2b
$$
$$
N_c=\operatorname{normalize}(x,0.0001,1-|x|)
$$

这个平面方向经过相应变换后，与几何法线插值，再归一化，形成着色方向。它允许作者在材质中控制受光走势，而不要求完全依赖网格曲率。

同一采样的两个分量取平均，与光向产生的阈值做平滑比较。边界参数限制在 0.001 到 0.999 内，再将得到的控制映射到渐变纹理横坐标，以固定中间行读取颜色。

这里的明暗边界同时受几何朝向、控制贴图和渐变影响。只保留 $\operatorname{saturate}(N\cdot L)$ 会丢掉贴图指定的边界。

##### 环境光使用的是同一套着色方向

三层环境数据解码后，每个颜色得到一个常量项和三个方向系数，与 $(N_x,N_y,N_z,1)$ 点乘，并限制为非负。

场景提供位置相关的光照系数，角色提供经过材质调整的方向，两者在这里相接。环境光不是对角色无差别乘一个固定 RGB，也不是一定等于全屏照明此前算出的颜色。

随后，当前角色颜色接受累积雾和其他空气项的合成。几何运动仍独立写入，并不因为颜色被雾衰减就一起变成“雾的运动”。

<span id="late-transparent-effects"></span>

### 晚期受光面片与柔和交界

人物头部附近有一片烟雾状特效。看它与头发相交的位置，颜色会逐渐减弱，原本的角色运动信息却能保留下来。两种结果分别由颜色和运动目标的混合状态决定。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/lit-effect-geometry.png"><img src="/images/rendering-analysis/endfield/lit-effect-geometry.png" alt="黄色线框标出头部附近的效果面片。" loading="lazy" width="600" height="670"></a><figcaption>黄色线框标出头部附近的效果面片。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/lit-effect-texture.png"><img src="/images/rendering-analysis/endfield/lit-effect-texture.png" alt="当前材质读取的烟雾状图集 RGB 预览，不是最终画面中的烟雾覆盖。" loading="lazy" width="512" height="512"></a><figcaption>当前材质读取的烟雾状图集 RGB 预览，不是最终画面中的烟雾覆盖。</figcaption></figure>
</div>

这组效果用 44 个三角形承载一张 512×512 的烟雾图集。网格决定大致轮廓，图集和顶点颜色决定内部的明暗与覆盖率。

#### 图集颜色、覆盖量与分支开关

像素着色器用传入的 UV 读取图集，将纹理与顶点颜色、材质乘色组合。颜色倍率取 1.5、覆盖倍率为 0.3，另有高于阈值的亮度增强和曝光响应。图集中的局部图案为面片提供细节，实际可见范围还需要后面的空间及覆盖条件共同决定。

| 控制项 | 示例设置 | 作用 |
|---|---|---|
| 深度交界淡出 | 启用，宽度参数 8、偏移 0 | 面片接近已有表面时逐渐降低覆盖量 |
| 近远距离淡出 | 启用 | 近处从 0.001 到 1 逐渐出现，远处从 100 到 120 逐渐消失 |
| 受光方向覆盖 | 启用 | 使用向上的方向参与受光，而不是逐片沿几何法线形成明暗 |
| 溶解 | 关闭 | 保留遮罩定义的轮廓 |
| 位移写入 | 关闭 | 保留已有的运动矢量 |

交界宽度和距离淡出参数都要与恢复后的视图空间深度使用相同的单位。

#### 深度差让面片与实体表面柔和连接

程序读取已有场景深度并恢复位置，与当前面片的视空间深度比较。将两者记为 $z_s,z_p$，交界权重为

$$
w_{soft}=\operatorname{saturate}\left(\frac{z_s-z_p}{8}\right)
$$

它再乘纹理覆盖、距离淡出及实例控制。面片紧贴实体表面时覆盖趋近零，距离拉开以后逐渐保留原覆盖。这比单靠深度测试的通过／失败多了一段过渡，用来减轻效果面片与石头、人物等相交时的硬切边。

距离权重可以写成

$$
w_{distance}=\operatorname{saturate}\left(\frac{z_p-0.001}{1-0.001}\right)
\operatorname{saturate}\left(\frac{120-z_p}{20}\right)
$$

这两项都作用于当前覆盖量。它们没有改变后方物体的深度，也不等同于场景体积雾沿视线进行的透射积分。

#### 效果颜色也会查询灯光与环境

面片材质把表面方向设为 $(0,1,0)$，再读取主光和阴影，局部光通过屏幕块与深度分区的位集合筛选，逐个计算距离衰减、方向受光与相关限制。它还读取实例保存的低阶方向环境系数，按当前着色方向恢复环境颜色。

因此，这组面片并非只把一张白色烟雾图以固定亮度贴上去。纹理颜色、材质倍率、主光、局部光和环境系数共同形成未合成颜色，随后仍接入本场景的雾透射与材质颜色控制。

#### 内部覆盖量与输出 alpha 不必相同

颜色混合使用源因子一、目标因子一减源 alpha。先用内部覆盖量调节 RGB，再把送给混合器的 alpha 设为零，背景色就会完整保留，得到加法合成

$$
C_{new}=C_{old}+\alpha_{internal}C_{effect}
$$

面片的覆盖量已经乘入 RGB。把混合阶段的 alpha 设为零后，面片仍能增加亮度，同时完整保留背景色。

另一个目标保存运动及效果控制，混合因子采用源颜色和一减源颜色。对其任一分量，混合形式为

$$
M_{new}=M_{src}^{2}+(1-M_{src})M_{old}
$$

当位移分支输出零时，运动目标保留背景的旧位移。其他分量仍可写入亮度标记，让时序重建识别这一片特效。

<span id="image-stability"></span><span id="抗锯齿与画面稳定"></span>

## 从采样抖动到整帧重建

### 静止画面为什么也要区分两组坐标

假设人物和相机都停住了，投影采样点仍然会逐帧微调。若把这个偏移写进运动矢量，静止的轮廓也会被当成正在移动的表面。因此在投影时要保留两组坐标。

#### 哪些坐标带有投影抖动

当前蒙皮位置经过当前物体变换，并减去当前世界参考原点，旧位置使用旧物体变换和旧参考原点。两者随后分别投影。

设未抖动的当前裁剪坐标为 $c$，纹理域抖动为 $j$，光栅使用的位置包含

$$
c'_{xy}=c_{xy}-j(2,-2)c_w
$$

运动计算使用未加抖动的当前 $c_{xyw}$ 与历史 $c_{xyw}$，把采样点偏移和真实表面位移分开。将裁剪坐标转换成纹理坐标时，还要统一纵轴方向，避免重复翻转。

<span id="motion"></span>

<span id="运动编码与分类量化"></span>

#### 运动编码与类别量化

当前与旧的投影位置除以齐次分量后，得到归一化设备坐标。程序转为纹理位移

$$
v=(p_{\text{current}}-p_{\text{previous}})(0.5,-0.5)
$$

随后用两次平方根压缩小位移

$$
e=0.5+0.5\,\operatorname{sign}(v)\sqrt{\sqrt{|v|}}
$$

读取时执行对应的四次方

$$
v=\operatorname{sign}(e-0.5)(2e-1)^4
$$

它使很小的屏幕运动在有限存储位宽下拥有更多表达空间。直接将编码值当作线性速度，会让重投影位置出错。

##### 量化后的类别才是实际读回值

一个容易漏掉的细节是运动目标的 alpha 只有两位，可存 $0,1/3,2/3,1$。角色程序写入 0.4，量化后读到的是 $1/3$。后续按接近 0.3 的区间筛选，正好能识别它。若用浮点缓冲复现却仍写 0.4，就要重新检查这个判断。

<span id="temporal"></span>

<span id="整帧历史验证汇总融合分成三个步骤"></span>

#### 验证旧位置，重建颜色并回写历史

人物和透明特效绘制完后，程序把当前深度、运动和类别与历史数据配对。旧 HDR 只有通过这些检查才适合继续使用。

##### 逐像素检查表面对应关系

预处理比较当前与历史的深度、运动和分类。它输出一份邻域深度，以及同时保存运动和变化标志的数据。

深度用于发现遮挡显露或表面变化，运动差用于判断前后对应是否稳定，类别变化则防止不同处理规则之间随意继承旧状态。只比较颜色相似度，不能完整替代这些判断。

##### 在低分辨率下汇总变化

汇总阶段读取中心与四个对角位置，将变化标志组织成 860×360 的单通道结果，再供颜色融合使用。

![历史有效性汇总结果的单通道预览](/images/rendering-analysis/endfield/history-validity.png)

黑白区域是后续控制条件的分布，不是已经发生拖影的位置，也不是最终颜色误差图。它帮助观察历史控制如何覆盖人物、前景与背景边界。

低分辨率汇总使邻域的变化能够影响对应区域的历史使用，而不是只保留一个孤立像素的判断。

##### 融合 HDR 并回写置信状态

颜色阶段读取当前 HDR、重投影后的旧颜色和前面形成的有效性信息，输出新 HDR 与置信状态。它和 AO 的历史是两套数据，一个稳定局部遮蔽，另一个稳定整幅照明颜色。

屏幕反射和整帧抗锯齿都要读取旧 HDR。二者都读完以后才能覆盖旧颜色。做深度和运动校验时，几份历史数据还要来自同一时刻。

##### 历史重建先压缩亮度，再恢复并限制过冲

<figure class="rendering-diagram"><a href="/images/rendering-analysis/endfield/temporal-confidence.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/endfield/temporal-confidence.svg" alt="终末地整帧历史示意，表面验证、邻域统计、历史重建与置信状态各自参与融合" loading="lazy" width="1000" height="1180"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*先检查表面对应关系，再汇总变化并融合颜色。置信状态控制下一次历史采样的权重。*

历史颜色采用五次过滤采样组成十字形三次重建。每个样本 $H_i$ 在累加前先做亮度压缩

$$
\ell(H_i)=0.2126H_{i,r}+0.7152H_{i,g}+0.0722H_{i,b},
\qquad
\widetilde H_i=\frac{H_i}{1+\ell(H_i)}
$$

在压缩域按三次权重累加并归一化后，再用相应反变换恢复 HDR。程序随后在旧坐标额外取得一次普通过滤样本 $H_b$，把重建值按通道限制到 $[0.2H_b,1.8H_b]$。

用相同位置的普通历史采样限制三次重建产生的过冲。接下来再用当前邻域限制过时的历史颜色。这两个步骤分别处理插值误差与表面变化。

##### 当前 3×3 邻域在 YCoCg 中形成允许范围

当前颜色先取非负部分，再转成以下尺度的亮度与色差分量

$$
Y=R+2G+B,\qquad Co=2R-2B,\qquad Cg=-R+2G-B
$$

对九个当前样本分别计算均值和标准差

$$
\mu=\frac19\sum_i X_i,\qquad
\sigma=\sqrt{\left|\frac19\sum_i X_i^2-\mu^2\right|}
$$
$$
\gamma=1.25-0.7\,\operatorname{smoothstep}(20,40,\sigma)
$$
$$
L=\min(\mu-\gamma\sigma,X_{\text{center}}),\qquad
U=\max(\mu+\gamma\sigma,X_{\text{center}})
$$

这些运算按三个分量分别进行，计算九个样本的均值时，乘以约 0.1111。区间最后扩展到包含当前中心值，避免中心本身因为邻域差异而被排除。普通路径把历史 YCoCg 夹入该区间。

20 和 40 是上述 HDR 色差空间中的数值阈值，不是像素距离，也不能用于缩小四倍后的另一种 YCoCg 编码。随着标准差增大，$\gamma$ 从 1.25 降到 0.55，但区间宽度仍是 $\gamma\sigma$，因此不能简单说“高对比区域一定使用更窄的绝对范围”。

##### 置信状态同时依赖当前结构与旧状态

程序还判断当前中心与八邻居的亮度关系，形成邻域结构候选状态 $q_{\text{local}}$。已有历史 alpha 记为 $q_{\text{old}}$，主要反馈关系为

$$
q_{\text{new}}=\max(q_{\text{local}},0.9q_{\text{old}})\,G
$$

$G$ 汇总低分辨率有效性标记、分类、越界及重置条件。比较相邻像素的亮度比，再检查组合掩码，可以进一步判断历史颜色是否适合当前的局部结构。

当 $q_{\text{new}}\ge0.1$ 且旧坐标有效时，一个分支可以放宽方差约束，并将相应混合权重调到 0.9。即使当前结构不再满足条件，仍可保留旧状态的 0.9 倍，再由 $G$ 筛选。这里写入 alpha 的是下一帧会用到的置信状态。

##### 最终混合仍在归一化的亮度／色差空间

记选定的当前 YCoCg 为 $X_c$、允许使用的历史为 $X_h$，分别以其第一分量归一化

$$
\widetilde X_c=\frac{X_c}{1+Y_c},\qquad
\widetilde X_h=\frac{X_h}{1+Y_h}
$$
$$
\widetilde X=(1-w_h)\widetilde X_c+w_h\widetilde X_h,\qquad
X=\frac{\widetilde X}{\max(1-\widetilde Y,0.001)}
$$

将结果换回 RGB 时使用下式

$$
R=(Y+Co-Cg)/4,\quad G=(Y+Cg)/4,\quad B=(Y-Co-Cg)/4
$$

恢复出的 RGB 限制为非负，$q_{\text{new}}$ 写入 alpha。实际历史权重 $w_h$ 随运动、采样位置、分类和有效性判断而变。

<span id="bloom"></span><span id="亮部泛光与多尺度光晕"></span>

<span id="泛光从软阈值到多尺度重建"></span>

## 从竹林的亮部到显示颜色

### 九级泛光怎样扩大光晕

从全分辨率 HDR 颜色提取亮部，写入半分辨率的第一层。以 3440 × 1440 为例，第一层为 1720 × 720，连续缩小八次后只剩 7 × 3。再逐级放大，把宽广的光晕和局部细节合回半分辨率。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/figures/endfield-bloom-source.png"><img src="/images/rendering-analysis/figures/endfield-bloom-source.png" alt="高亮提取后的结果" loading="lazy" width="750" height="239"></a><figcaption>提取亮部后的第一层泛光</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/endfield-bloom-filtered.png"><img src="/images/rendering-analysis/figures/endfield-bloom-filtered.png" alt="多尺度过滤后的结果" loading="lazy" width="750" height="239"></a><figcaption>逐级重建后回到半分辨率的光晕</figcaption></figure>
<figure><a href="/images/rendering-analysis/figures/endfield-bloom-final.png"><img src="/images/rendering-analysis/figures/endfield-bloom-final.png" alt="最终画面中的对应亮部" loading="lazy" width="750" height="239"></a><figcaption>显示转换后的对应亮部</figcaption></figure>
</div>

前两张图都把 0 到 0.02 的 HDR 数值映射到可见范围，方便观察较弱的扩散。第三张显示光晕和场景颜色合成后的亮部。

#### 高亮提取有柔和过渡

有效输入颜色为 $C$，亮度选择量采用最大分量 $b=\max(C)$。软阈值为

$$
t=\operatorname{clamp}(b-0.444993,0,0.890026)
$$
$$
s=0.561782t^2
$$
$$
k_b=\frac{\max(s,b-0.890006)}{\max(b,0.0001)}
$$

提取色为 $Ck_b$ 再乘全局亮度缩放。接近阈值时二次项提供平滑开启，较亮区域由另一项继续控制，避免仅用一个硬开关让亮点突然出现。

在进入提取前，程序还按数值表示筛除负值与非有限值，防止异常样本在后续层级中扩散。

#### 极亮孤立样本会降低自身过滤权重

对提取色 $C_b$，亮点抑制项为

$$
w_b=\frac1{1+C_b\cdot(0.2127,0.7152,0.0722)}
$$

预过滤把空间权重与该项相乘，累加加权颜色，再除以总权重。越极端的亮点，越不容易单独支配整个邻域。

预过滤使用 13 次采样，覆盖中心、远角、轴向和内侧位置。其中一个内侧偏移参与两次累加。如果合并重复的纹理读取，要保留它在两次累加中的权重。

#### 下降链覆盖越来越宽的空间尺度

当前亮部从半分辨率开始，依次下降

~~~text
1720×720 → 860×360 → 430×180 → 215×90
         → 108×45 → 54×23 → 27×11 → 13×6 → 7×3
~~~

越低分辨率的一次邻域过滤，对应原画面中越宽的范围。细层保留集中亮部，粗层形成大范围光晕。

逐级放大时仍然需要相应层的细节。例如从 7 × 3 重建到 13 × 6，需要同时读取两层，所以降采样后要保留各级纹理。

#### 九点可分离过滤怎样复用数据

下降过滤的一维核有九个位置

| 与中心距离 | 每侧的近似权重 |
|---:|---:|
| 0 | 中心 0.2734 |
| 1 | 0.2188 |
| 2 | 0.1094 |
| 3 | 0.0313 |
| 4 | 0.0039 |

程序先完成一个方向，再做另一个方向，形成二维效果。其实际实现由 8×8 线程组协作，颜色分量进入组共享数组，部分数据以成对半精度形式打包。同步后完成第一轴，再将中间结果写回共享内存，供第二轴使用。

因此，两个方向并不必然对应两次独立的全图显存往返。只看滤波数学形式而忽略线程协作，会漏掉这条实现的重要部分。

#### 上升重建保留每层自己的亮部

对较粗图的采样位置，程序按小数坐标构造三次 B-spline 权重。每轴四个一维权重配对为两个双线性采样位置，二维组合只需四次双线性采样。

得到较粗层重建色后，与本层保留的下降结果混合

$$
C_{\text{level}}=
\operatorname{lerp}(C_{\text{down}},C_{\text{coarse,reconstructed}},0.41)
$$

竹林的八次重建都让细层占 59%、粗层占 41%。洛熙的材质展示把粗层权重提高到 77%，因此更宽的光晕能保留到最后一级。

#### 四次双线性采样如何表达二维三次 B-spline

<figure class="rendering-diagram"><a href="/images/rendering-analysis/endfield/bloom-pyramid.svg" target="_blank" rel="noopener"><img src="/images/rendering-analysis/endfield/bloom-pyramid.svg" alt="终末地泛光示意，下降链保存各层亮部，四次过滤采样重建粗层，再与细层混合" loading="lazy" width="1000" height="1090"></a><figcaption>算法示意 · 点击查看大图</figcaption></figure>

*层级与重建示意，仅画出代表层，真实下降尺寸列在上文。两个方向的权重配对来自当前上升程序。*

在每个轴上，设采样位置的小数部分为 $f$，四个 B-spline 权重的数学形式为

$$
w_0=(1-f)^3/6,\quad
w_1=(3f^3-6f^2+4)/6
$$
$$
w_2=(-3f^3+3f^2+3f+1)/6,\quad
w_3=f^3/6
$$

令 $g_0=w_0+w_1$、$g_1=w_2+w_3$，将相邻两项改写为

$$
w_0C_{-1}+w_1C_0
=g_0\operatorname{lerp}(C_{-1},C_0,w_1/g_0)
$$
$$
w_2C_1+w_3C_2
=g_1\operatorname{lerp}(C_1,C_2,w_3/g_1)
$$

一次硬件线性过滤就能完成每对的插值。横向需要两个位置，纵向也需要两个位置，组合成四次双线性读取。最后用两轴的 $g$ 乘积加权。它减少的是显式纹理读取次数，四个像素的数学支撑范围仍存在。

例如 $f=0.5$，四权重为 $[1,23,23,1]/48$，两组权重和均为 0.5。由此可见，大部分权重集中在中间两项，远端两项维持平滑过渡。这套非负核与前面时序重建中的负瓣核承担不同任务，这里希望粗层光晕平滑放大。

从粗到细重建时，最粗层的光晕每向上传一级，权重就乘一次 0.41。传过两级后约剩 $0.41^2=0.1681$。每一级同时加入当前分辨率的亮部，于是物体边缘既有窄而亮的内圈，又有宽而柔和的外圈。

<span id="display-effects"></span><span id="细节锐化暗角与最终显示颜色"></span>

### 怎样把 HDR 转换成显示颜色

在一次全屏绘制中读取全分辨率场景颜色、半分辨率泛光和 1024 × 32 的颜色查找表。竹林和[洛熙的角色展示](#luoxi-comparison)使用同一套计算，但有不同的曝光和亮部参数。

| 参数 | 竹林场景 | 洛熙展示 |
|---|---:|---:|
| 亮部阈值 | 0.890006 | 0.522522 |
| 每层重建时的粗层权重 | 0.41 | 0.77 |
| 颜色缩放（曝光乘数） | 6.557518 | 1 |
| 锐化强度 | 0.3 | 0.3 |

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/display-hdr-input.png"><img src="/images/rendering-analysis/endfield/display-hdr-input.png" alt="显示合成读取的 HDR 颜色，零到一预览。" loading="lazy" width="1200" height="502"></a><figcaption>显示合成读取的 HDR 颜色，零到一预览。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/display-colour.png"><img src="/images/rendering-analysis/endfield/display-colour.png" alt="锐化、亮部组合、暗角、颜色查表与显示编码之后。" loading="lazy" width="1200" height="502"></a><figcaption>锐化、亮部组合、暗角、颜色查表与显示编码之后。</figcaption></figure>
</div>

左图显示竹林的 HDR 输入，只显示 0 到 1 的范围。右图已经做过锐化、曝光、泛光合成、暗角、调色和显示编码。比较两图只能看到这组操作的总效果。

#### 五点邻域锐化先于颜色查表

程序读取中心和上下左右共五个样本。局部亮度变化与各通道的极值共同限制负的邻居权重，以中心和周围差异增强细节。将最终得到的邻居权重记为 $a$

$$
C_{sharp}=\frac{C_0+a(C_N+C_S+C_E+C_W)}{1+4a}
$$

锐化强度为 0.3。邻居权重先限制在 $[-0.1875,0]$，再乘强度和局部对比系数。因此 $a$ 会随局部细节变化。

锐化结果乘约 6.5575 后再与泛光组合，主体亮部和光晕之间的分配还受软阈值调节。

#### 画面边缘衰减独立于场景阴影

当前暗角以屏幕中心 $(0.5,0.5)$ 为参考，分别处理横纵距离与长宽比，经过幂次、限制和颜色插值后乘已有颜色。使用黑色边缘颜色。它由屏幕位置控制，不查询角色或竹林的光源深度，因此画面边缘变暗与场景投影阴影属于不同效果。

#### 宽亮度颜色先压缩到查表域

颜色查找表的实际尺寸是 1024×32，表示边长为 32 的三维颜色格。进入查表前，对每个颜色分量应用的主要压缩关系可整理为

$$
x=\operatorname{saturate}\left[0.2442\log_{10}(5.5556C+0.048)+0.3860\right]
$$

这里 $C$ 已经包含此前的颜色缩放、泛光和边缘调节，式中系数取浮点近似值。蓝色对应的压缩分量决定相邻两个切片，红绿分量确定切片内的位置。程序分别查询两个切片，再按蓝色轴的小数部分插值。因此输出外观不仅取决于压缩函数，也取决于这张实际绑定的颜色表。

#### 显示编码与抖动发生在最后

查表后的线性颜色 $c$ 继续转换为显示编码，当前形式为

$$
s(c)=\begin{cases}
12.92c,&c\le 0.0031308\\
1.055|c|^{1/2.4}-0.055,&c>0.0031308
\end{cases}
$$

之后加入由屏幕像素位置构造的 RGB 微小扰动。当前幅度约为 $0.35/255$ 乘一个位于 $[-0.5,0.5)$ 的量，用于改变量化落点。它与前面几何投影的采样抖动不是同一种数据。

不透明场景可以直接输出 RGB。网页角色需要和页面背景合成，还要单独保留覆盖率。若把没有覆盖含义的控制通道当作透明度，已经着色的区域也会被隐藏。

<span id="conclusion"></span>

<span id="数据如何共同形成这幅画面"></span>

## 反射、阴影和泛光怎样配合

石阶反射先查询屏幕上可见的表面，再用环境探针填补查询不到的方向。两者的权重互补，最后还要乘以材质的镜面响应。直接叠加两份完整反射会让光滑地面过亮。

兜帽阴影在角色着色时就决定了脸部的明暗。泛光随后把附近亮色扩散进暗部，调色再压缩整体对比度。要保留帽檐的边界，可以先调阴影偏移和过滤宽度，再调光晕的范围与强度。

### 在预览中分开调整直接光和后处理

关闭「后处理」可以观察洛熙的直接受光，再切换「自阴影」检查兜帽的投影。两步分开做，就能看出哪些暗部在调色之前已经存在。

Web 预览使用固定姿态和直接光，省略了场景的烘焙环境与间接光。移动相机或调整主光时会清空历史，静止后再累积 16 次采样。

<span id="resources"></span><span id="美术资源概况"></span><span id="美术资源详细统计"></span>

## 竹林中的模型与材质

### 竹林中四名角色的资源

#### 同一组几何在照明前后各画一次

角色先写入深度和基础材质，再用同一套几何计算受光。两个阶段复用顶点和索引缓冲，只切换着色器及其需要的纹理。

| 角色部件 | 索引数 | 三角形数 |
|---|---:|---: |
| 中央角色脸部 | 10590 | 3530 |
| 中央角色身体的一组部件 | 59679 | 19893 |
| 左侧角色的一组身体部件 | 43773 | 14591 |

脸部网格在基础材质和受光阶段都要使用，两个阶段必须采用相同的顶点变换，才能让颜色与原有深度对齐。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/face-geometry.png"><img src="/images/rendering-analysis/endfield/face-geometry.png" alt="脸部主材质几何，放大到可辨认的范围。" loading="lazy" width="700" height="758"></a><figcaption>脸部主材质几何，放大到可辨认的范围。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/face-final.png"><img style="max-height:420px;object-fit:contain" src="/images/rendering-analysis/endfield/face-final.png" alt="相同位置的最终脸部与头饰，头发和饰件另行绘制。" loading="lazy" width="700" height="758"></a><figcaption>相同位置的最终脸部与头饰，头发和饰件另行绘制。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/body-geometry.png"><img src="/images/rendering-analysis/endfield/body-geometry.png" alt="身体这一组部件的几何范围，不包含人物全部部件。" loading="lazy" width="700" height="894"></a><figcaption>身体这一组部件的几何范围，不包含人物全部部件。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/body-final.png"><img style="max-height:420px;object-fit:contain" src="/images/rendering-analysis/endfield/body-final.png" alt="同一局部的最终人物外观。" loading="lazy" width="700" height="894"></a><figcaption>同一局部的最终人物外观。</figcaption></figure>
</div>

脸和身体分别与同一位置的场景图配对。早期阶段尚未画上去的衣片、头发和背景，在右侧可以看到。

<span id="character-textures"></span><span id="人物资源"></span>

#### 四名角色的 136 份纹理

四名角色共用和独有的材质纹理合计 **136 份**，包括底色、法线、控制图、渐变表、描边遮罩和透明衣料等输入。阴影、深度与颜色阶段复用的纹理只列一次，立方体的六面按一份计算。洛熙的材质另见[部件与贴图](#luoxi)。

[中央角色](#central-character-textures) · [左侧角色](#left-character-textures) · [后方角色](#rear-character-textures) · [右侧角色](#right-character-textures) · [共用图案与查表](#shared-character-textures)

表中列出纹理尺寸和存储格式。预览按 UV 原有方向显示完整 RGB，因此部分脸部图案朝下。窄条渐变沿纵向放大。

BC5 只有两个通道，方向图预览偏黄绿。有些毛发贴图则分别从 RG、BA 解出两套方向。描边控制图由顶点着色器读取。

<span id="central-character-textures"></span>

##### 中央角色的装备、衣装与毛发

<figure><a href="/images/rendering-analysis/endfield/characters/central-final.png"><img src="/images/rendering-analysis/endfield/characters/central-final.png" alt="中央角色的外观与服装细节。" loading="lazy" width="241" height="389"></a><figcaption>中央角色的最终局部。下表包含其多个材质部件，共用资源集中列在后表，并注明使用角色。</figcaption></figure>

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 脸部底色 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/central-face-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-face-colour.png" alt="脸部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 脸部区域控制 | 256×256，BC7 | 面部区域权重，参与方向混合与明暗控制。 | <a href="/images/rendering-analysis/endfield/characters/central-face-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-face-control.png" alt="脸部区域控制纹理预览" loading="lazy" width="256" height="256"></a> |
| 脸部明暗查询 | 1024×1024，RGBA8 | 用面部方向和光向相关坐标查询，参与脸部明暗边界。 | <a href="/images/rendering-analysis/endfield/characters/central-face-shadow.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-face-shadow.png" alt="脸部明暗查询纹理预览" loading="lazy" width="600" height="600"></a> |
| 脸部局部细节 | 512×512，BC7 | 独立细节输入，按该部件的坐标与参数采样。 | <a href="/images/rendering-analysis/endfield/characters/central-face-detail.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-face-detail.png" alt="脸部局部细节纹理预览" loading="lazy" width="512" height="512"></a> |
| 眼睛图案 | 512×512，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/central-eye-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-eye-colour.png" alt="眼睛图案纹理预览" loading="lazy" width="512" height="512"></a> |
| 眼睛环境高光 | 256×256，BC7 sRGB | 按观察空间方向查询眼睛高光图案。 | <a href="/images/rendering-analysis/endfield/characters/central-eye-matcap.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-eye-matcap.png" alt="眼睛环境高光纹理预览" loading="lazy" width="256" height="256"></a> |
| 皮肤与嘴部底色 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/central-skin-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-skin-colour.png" alt="皮肤与嘴部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 皮肤方向 | 1024×1024，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/central-skin-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-skin-normal.png" alt="皮肤方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 身体装备图集底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/central-equipment-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-equipment-colour.png" alt="身体装备图集底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 身体装备图集方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/central-equipment-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-equipment-normal.png" alt="身体装备图集方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 身体装备图集控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/central-equipment-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-equipment-control.png" alt="身体装备图集控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 服装与配件图集底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/central-cloth-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-cloth-colour.png" alt="服装与配件图集底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 服装与配件图集方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/central-cloth-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-cloth-normal.png" alt="服装与配件图集方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 服装与配件图集控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/central-cloth-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-cloth-control.png" alt="服装与配件图集控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 服装与配件描边控制 | 512×512，BC7 | 后续顶点阶段采样，R 控制屏幕扩张幅度，G 参与深度偏移。 | <a href="/images/rendering-analysis/endfield/characters/central-cloth-outline.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-cloth-outline.png" alt="服装与配件描边控制纹理预览" loading="lazy" width="512" height="512"></a> |
| 服装附加高光查表 | 256×256，RGBA8 | 二维高光颜色查表，输入来自方向及材质响应，不使用普通底色 UV。 | <a href="/images/rendering-analysis/endfield/characters/central-cloth-highlight.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-cloth-highlight.png" alt="服装附加高光查表纹理预览" loading="lazy" width="256" height="256"></a> |
| 头发与耳部底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/central-hair-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-hair-colour.png" alt="头发与耳部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发双方向编码 | 2048×2048，BC7 | RG 与 BA 分别恢复两套方向，供表面受光及毛发高光计算。 | <a href="/images/rendering-analysis/endfield/characters/central-hair-directions.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-hair-directions.png" alt="头发双方向编码纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发高光与区域控制 | 2048×2048，BC7 | 毛发区域、高光方向混合与响应控制，不是普通 RGB 法线。 | <a href="/images/rendering-analysis/endfield/characters/central-hair-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-hair-control.png" alt="头发高光与区域控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发高光查表 | 256×256，RGBA8 | 二维高光颜色查表，输入来自方向及材质响应，不使用普通底色 UV。 | <a href="/images/rendering-analysis/endfield/characters/central-hair-highlight.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-hair-highlight.png" alt="头发高光查表纹理预览" loading="lazy" width="256" height="256"></a> |
| 头发描边控制 | 512×512，BC7 | 后续顶点阶段采样，R 控制屏幕扩张幅度，G 参与深度偏移。 | <a href="/images/rendering-analysis/endfield/characters/central-hair-outline.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-hair-outline.png" alt="头发描边控制纹理预览" loading="lazy" width="512" height="512"></a> |
| 尾部与耳部毛绒底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/central-fur-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-fur-colour.png" alt="尾部与耳部毛绒底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 毛绒方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/central-fur-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-fur-normal.png" alt="毛绒方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 毛绒区域控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/central-fur-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-fur-control.png" alt="毛绒区域控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 毛绒主材质覆盖控制 | 512×512，BC7 | 主材质读取 R 做阈值丢弃，并结合底色 alpha 建立毛绒覆盖。 | <a href="/images/rendering-analysis/endfield/characters/central-fur-coverage.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-fur-coverage.png" alt="毛绒主材质覆盖控制纹理预览" loading="lazy" width="512" height="512"></a> |
| 毛绒高光查表 | 256×256，RGBA8 | 二维高光颜色查表，输入来自方向及材质响应，不使用普通底色 UV。 | <a href="/images/rendering-analysis/endfield/characters/central-fur-highlight.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/central-fur-highlight.png" alt="毛绒高光查表纹理预览" loading="lazy" width="256" height="256"></a> |

<span id="left-character-textures"></span>

##### 左侧角色的外套、配件与织物

<figure><a href="/images/rendering-analysis/endfield/characters/left-final.png"><img src="/images/rendering-analysis/endfield/characters/left-final.png" alt="左侧角色的外观与服装细节。" loading="lazy" width="249" height="332"></a><figcaption>左侧角色的最终局部。下表包含其多个材质部件，共用资源集中列在后表，并注明使用角色。</figcaption></figure>

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 脸部底色 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/left-face-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-face-colour.png" alt="脸部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 眼睛图案 | 512×512，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/left-eye-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-eye-colour.png" alt="眼睛图案纹理预览" loading="lazy" width="512" height="512"></a> |
| 眼睛环境高光 | 256×256，BC7 sRGB | 按观察空间方向查询眼睛高光图案。 | <a href="/images/rendering-analysis/endfield/characters/left-eye-matcap.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-eye-matcap.png" alt="眼睛环境高光纹理预览" loading="lazy" width="256" height="256"></a> |
| 皮肤与嘴部底色 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/left-skin-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-skin-colour.png" alt="皮肤与嘴部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 皮肤方向 | 1024×1024，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/left-skin-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-skin-normal.png" alt="皮肤方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 外套底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/left-coat-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-coat-colour.png" alt="外套底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 外套方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/left-coat-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-coat-normal.png" alt="外套方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 外套材质控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/left-coat-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-coat-control.png" alt="外套材质控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 外套描边控制 | 512×512，BC7 | 后续顶点阶段采样，R 控制屏幕扩张幅度，G 参与深度偏移。 | <a href="/images/rendering-analysis/endfield/characters/left-coat-outline.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-coat-outline.png" alt="外套描边控制纹理预览" loading="lazy" width="512" height="512"></a> |
| 外套透明层局部颜色 | 2048×2048，BC7 sRGB | 后续透明叠加路径的局部颜色输入，与主表面底色分开绑定。 | <a href="/images/rendering-analysis/endfield/characters/left-coat-overlay.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-coat-overlay.png" alt="外套透明层局部颜色纹理预览" loading="lazy" width="600" height="600"></a> |
| 衣装与装备底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/left-equipment-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-equipment-colour.png" alt="衣装与装备底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 衣装与装备方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/left-equipment-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-equipment-normal.png" alt="衣装与装备方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 衣装与装备控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/left-equipment-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-equipment-control.png" alt="衣装与装备控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 衣装与装备附加颜色 | 2048×2048，BC7 sRGB | 局部附加颜色／发光输入，黑色区域不提供该项颜色，是否显现还受当前参数控制。 | <a href="/images/rendering-analysis/endfield/characters/left-equipment-emission.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-equipment-emission.png" alt="衣装与装备附加颜色纹理预览" loading="lazy" width="600" height="600"></a> |
| 衣装与装备描边控制 | 512×512，BC7 | 后续顶点阶段采样，R 控制屏幕扩张幅度，G 参与深度偏移。 | <a href="/images/rendering-analysis/endfield/characters/left-equipment-outline.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-equipment-outline.png" alt="衣装与装备描边控制纹理预览" loading="lazy" width="512" height="512"></a> |
| 配件与腿部部件底色 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/left-accessory-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-accessory-colour.png" alt="配件与腿部部件底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 配件与腿部部件方向 | 1024×1024，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/left-accessory-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-accessory-normal.png" alt="配件与腿部部件方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 配件与腿部部件控制 | 1024×1024，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/left-accessory-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-accessory-control.png" alt="配件与腿部部件控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 配件附加颜色 | 1024×1024，BC7 sRGB | 局部附加颜色／发光输入，黑色区域不提供该项颜色，是否显现还受当前参数控制。 | <a href="/images/rendering-analysis/endfield/characters/left-accessory-emission.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-accessory-emission.png" alt="配件附加颜色纹理预览" loading="lazy" width="600" height="600"></a> |
| 腰间织物底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/left-fabric-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-fabric-colour.png" alt="腰间织物底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 腰间织物细节方向 | 512×512，BC7 sRGB | 此资源虽以 sRGB 格式绑定，当前路径仍将其用于细节方向。不能按外观当作底色。 | <a href="/images/rendering-analysis/endfield/characters/left-fabric-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-fabric-normal.png" alt="腰间织物细节方向纹理预览" loading="lazy" width="512" height="512"></a> |
| 腰间织物表面细节 | 1024×1024，BC7 sRGB | 独立细节输入，按该部件的坐标与参数采样。 | <a href="/images/rendering-analysis/endfield/characters/left-fabric-detail.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-fabric-detail.png" alt="腰间织物表面细节纹理预览" loading="lazy" width="600" height="600"></a> |
| 织物顶点与像素共用扰动 | 512×512，BC7 sRGB | 同一纹理同时进入织物顶点和像素阶段的扰动计算。 | <a href="/images/rendering-analysis/endfield/characters/left-fabric-displacement.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-fabric-displacement.png" alt="织物顶点与像素共用扰动纹理预览" loading="lazy" width="512" height="512"></a> |
| 织物覆盖噪声 | 1024×1024，BC7 sRGB | 透明织物路径的空间变化输入，控制局部纹理变化。 | <a href="/images/rendering-analysis/endfield/characters/left-fabric-noise.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-fabric-noise.png" alt="织物覆盖噪声纹理预览" loading="lazy" width="600" height="600"></a> |
| 织物局部图案 | 512×512，BC7 sRGB | 局部图案／覆盖权重，供叠加分支使用。 | <a href="/images/rendering-analysis/endfield/characters/left-fabric-shape.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-fabric-shape.png" alt="织物局部图案纹理预览" loading="lazy" width="512" height="512"></a> |
| 织物多通道扰动 | 512×512，BC7 | 透明织物路径的多通道细节输入，需与同组图案、噪声共同读取。 | <a href="/images/rendering-analysis/endfield/characters/left-fabric-distortion.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-fabric-distortion.png" alt="织物多通道扰动纹理预览" loading="lazy" width="512" height="512"></a> |
| 头发底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/left-hair-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-hair-colour.png" alt="头发底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发双方向编码 | 2048×2048，BC7 | RG 与 BA 分别恢复两套方向，供表面受光及毛发高光计算。 | <a href="/images/rendering-analysis/endfield/characters/left-hair-directions.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-hair-directions.png" alt="头发双方向编码纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发高光与区域控制 | 2048×2048，BC7 | 毛发区域、高光方向混合与响应控制，不是普通 RGB 法线。 | <a href="/images/rendering-analysis/endfield/characters/left-hair-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-hair-control.png" alt="头发高光与区域控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发高光查表 | 256×256，RGBA8 | 二维高光颜色查表，输入来自方向及材质响应，不使用普通底色 UV。 | <a href="/images/rendering-analysis/endfield/characters/left-hair-highlight.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-hair-highlight.png" alt="头发高光查表纹理预览" loading="lazy" width="256" height="256"></a> |
| 头发描边控制 | 512×512，BC7 | 后续顶点阶段采样，R 控制屏幕扩张幅度，G 参与深度偏移。 | <a href="/images/rendering-analysis/endfield/characters/left-hair-outline.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-hair-outline.png" alt="头发描边控制纹理预览" loading="lazy" width="512" height="512"></a> |
| 头发透明层独立方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/left-hair-overlay-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/left-hair-overlay-normal.png" alt="头发透明层独立方向纹理预览" loading="lazy" width="600" height="600"></a> |

<span id="rear-character-textures"></span>

##### 后方角色的服装与随身物件

<figure><a href="/images/rendering-analysis/endfield/characters/rear-final.png"><img src="/images/rendering-analysis/endfield/characters/rear-final.png" alt="后方角色的外观与服装细节。" loading="lazy" width="158" height="223"></a><figcaption>后方角色的最终局部。下表包含其多个材质部件，共用资源集中列在后表，并注明使用角色。</figcaption></figure>

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 脸部底色 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-face-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-face-colour.png" alt="脸部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 眼睛图案 | 512×512，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-eye-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-eye-colour.png" alt="眼睛图案纹理预览" loading="lazy" width="512" height="512"></a> |
| 皮肤与嘴部底色 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-skin-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-skin-colour.png" alt="皮肤与嘴部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 皮肤方向 | 1024×1024，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/rear-skin-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-skin-normal.png" alt="皮肤方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 上身硬质部件底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-equipment-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-equipment-colour.png" alt="上身硬质部件底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 上身硬质部件方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/rear-equipment-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-equipment-normal.png" alt="上身硬质部件方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 上身硬质部件控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/rear-equipment-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-equipment-control.png" alt="上身硬质部件控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 裙装与服装部件底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-skirt-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-skirt-colour.png" alt="裙装与服装部件底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 裙装与服装部件方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/rear-skirt-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-skirt-normal.png" alt="裙装与服装部件方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 裙装与服装部件控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/rear-skirt-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-skirt-control.png" alt="裙装与服装部件控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 服装局部附加颜色 | 1024×1024，BC7 sRGB | 局部附加颜色／发光输入，黑色区域不提供该项颜色，是否显现还受当前参数控制。 | <a href="/images/rendering-analysis/endfield/characters/rear-skirt-emission.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-skirt-emission.png" alt="服装局部附加颜色纹理预览" loading="lazy" width="600" height="600"></a> |
| 服装叠加图案 | 512×512，BC7 sRGB | 独立叠加图案，按部件参数和坐标参与局部效果。 | <a href="/images/rendering-analysis/endfield/characters/rear-skirt-pattern.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-skirt-pattern.png" alt="服装叠加图案纹理预览" loading="lazy" width="512" height="512"></a> |
| 服装叠加遮罩 | 1024×1024，BC7 | 局部图案／覆盖权重，供叠加分支使用。 | <a href="/images/rendering-analysis/endfield/characters/rear-skirt-mask.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-skirt-mask.png" alt="服装叠加遮罩纹理预览" loading="lazy" width="600" height="600"></a> |
| 上衣与装备底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-jacket-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-jacket-colour.png" alt="上衣与装备底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 上衣与装备方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/rear-jacket-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-jacket-normal.png" alt="上衣与装备方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 上衣与装备控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/rear-jacket-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-jacket-control.png" alt="上衣与装备控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 上衣局部附加颜色 | 1024×1024，BC7 sRGB | 局部附加颜色／发光输入，黑色区域不提供该项颜色，是否显现还受当前参数控制。 | <a href="/images/rendering-analysis/endfield/characters/rear-jacket-emission.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-jacket-emission.png" alt="上衣局部附加颜色纹理预览" loading="lazy" width="600" height="600"></a> |
| 随身毛绒小物底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-plush-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-plush-colour.png" alt="随身毛绒小物底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 随身毛绒小物方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/rear-plush-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-plush-normal.png" alt="随身毛绒小物方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 随身毛绒小物控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/rear-plush-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-plush-control.png" alt="随身毛绒小物控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 手边小物底色 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-prop-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-prop-colour.png" alt="手边小物底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 手边小物方向 | 1024×1024，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/rear-prop-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-prop-normal.png" alt="手边小物方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 手边小物控制 | 1024×1024，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/rear-prop-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-prop-control.png" alt="手边小物控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 同组小物另一颜色输入 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-prop-overlay-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-prop-overlay-colour.png" alt="同组小物另一颜色输入纹理预览" loading="lazy" width="600" height="600"></a> |
| 同组小物附加几何图案 | 128×128，BC7 sRGB | 独立叠加图案，按部件参数和坐标参与局部效果。 | <a href="/images/rendering-analysis/endfield/characters/rear-prop-pattern.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-prop-pattern.png" alt="同组小物附加几何图案纹理预览" loading="lazy" width="128" height="128"></a> |
| 头发底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/rear-hair-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-hair-colour.png" alt="头发底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发双方向编码 | 2048×2048，BC7 | RG 与 BA 分别恢复两套方向，供表面受光及毛发高光计算。 | <a href="/images/rendering-analysis/endfield/characters/rear-hair-directions.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-hair-directions.png" alt="头发双方向编码纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发高光与区域控制 | 2048×2048，BC7 | 毛发区域、高光方向混合与响应控制，不是普通 RGB 法线。 | <a href="/images/rendering-analysis/endfield/characters/rear-hair-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-hair-control.png" alt="头发高光与区域控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 头发高光查表 | 256×256，RGBA8 | 二维高光颜色查表，输入来自方向及材质响应，不使用普通底色 UV。 | <a href="/images/rendering-analysis/endfield/characters/rear-hair-highlight.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-hair-highlight.png" alt="头发高光查表纹理预览" loading="lazy" width="256" height="256"></a> |
| 头发描边控制 | 512×512，BC7 | 后续顶点阶段采样，R 控制屏幕扩张幅度，G 参与深度偏移。 | <a href="/images/rendering-analysis/endfield/characters/rear-hair-outline.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/rear-hair-outline.png" alt="头发描边控制纹理预览" loading="lazy" width="512" height="512"></a> |

<span id="right-character-textures"></span>

##### 右侧角色的内外层衣物与长发

<figure><a href="/images/rendering-analysis/endfield/characters/right-final.png"><img src="/images/rendering-analysis/endfield/characters/right-final.png" alt="右侧角色的外观与服装细节。" loading="lazy" width="309" height="425"></a><figcaption>右侧角色的最终局部。下表包含其多个材质部件，共用资源集中列在后表，并注明使用角色。</figcaption></figure>

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 脸部底色 | 1024×1024，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/right-face-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-face-colour.png" alt="脸部底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 脸部方向 | 1024×1024，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/right-face-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-face-normal.png" alt="脸部方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 脸部明暗查询 | 1024×1024，RGBA8 | 用面部方向和光向相关坐标查询，参与脸部明暗边界。 | <a href="/images/rendering-analysis/endfield/characters/right-face-shadow.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-face-shadow.png" alt="脸部明暗查询纹理预览" loading="lazy" width="600" height="600"></a> |
| 眼睛图案 | 512×512，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/right-eye-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-eye-colour.png" alt="眼睛图案纹理预览" loading="lazy" width="512" height="512"></a> |
| 皮肤与颈部底色 | 512×512，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/right-skin-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-skin-colour.png" alt="皮肤与颈部底色纹理预览" loading="lazy" width="512" height="512"></a> |
| 皮肤与颈部方向 | 512×512，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/right-skin-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-skin-normal.png" alt="皮肤与颈部方向纹理预览" loading="lazy" width="512" height="512"></a> |
| 身体内层服装底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/right-cloth-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-cloth-colour.png" alt="身体内层服装底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 身体内层服装方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/right-cloth-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-cloth-normal.png" alt="身体内层服装方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 身体内层服装控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/right-cloth-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-cloth-control.png" alt="身体内层服装控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 局部服装高光查表 | 256×256，RGBA8 | 二维高光颜色查表，输入来自方向及材质响应，不使用普通底色 UV。 | <a href="/images/rendering-analysis/endfield/characters/right-cloth-highlight.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-cloth-highlight.png" alt="局部服装高光查表纹理预览" loading="lazy" width="256" height="256"></a> |
| 外套与装备底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/right-coat-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-coat-colour.png" alt="外套与装备底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 外套与装备方向 | 2048×2048，BC5 | 方向数据，BC5 以 RG 储存，须按对应材质解码后进入受光。 | <a href="/images/rendering-analysis/endfield/characters/right-coat-normal.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-coat-normal.png" alt="外套与装备方向纹理预览" loading="lazy" width="600" height="600"></a> |
| 外套与装备控制 | 2048×2048，BC7 | 各通道供区域、遮蔽及材质响应分支使用，预览颜色不是表面颜色。 | <a href="/images/rendering-analysis/endfield/characters/right-coat-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-coat-control.png" alt="外套与装备控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 外套与装备附加颜色 | 2048×2048，BC7 sRGB | 局部附加颜色／发光输入，黑色区域不提供该项颜色，是否显现还受当前参数控制。 | <a href="/images/rendering-analysis/endfield/characters/right-coat-emission.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-coat-emission.png" alt="外套与装备附加颜色纹理预览" loading="lazy" width="600" height="600"></a> |
| 长发底色 | 2048×2048，BC7 sRGB | 对应部件的底色与图案，表中保留完整 UV 展开。 | <a href="/images/rendering-analysis/endfield/characters/right-hair-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-hair-colour.png" alt="长发底色纹理预览" loading="lazy" width="600" height="600"></a> |
| 长发双方向编码 | 2048×2048，BC7 | RG 与 BA 分别恢复两套方向，供表面受光及毛发高光计算。 | <a href="/images/rendering-analysis/endfield/characters/right-hair-directions.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-hair-directions.png" alt="长发双方向编码纹理预览" loading="lazy" width="600" height="600"></a> |
| 长发高光与区域控制 | 2048×2048，BC7 | 毛发区域、高光方向混合与响应控制，不是普通 RGB 法线。 | <a href="/images/rendering-analysis/endfield/characters/right-hair-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-hair-control.png" alt="长发高光与区域控制纹理预览" loading="lazy" width="600" height="600"></a> |
| 长发高光查表 | 256×256，RGBA8 | 二维高光颜色查表，输入来自方向及材质响应，不使用普通底色 UV。 | <a href="/images/rendering-analysis/endfield/characters/right-hair-highlight.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-hair-highlight.png" alt="长发高光查表纹理预览" loading="lazy" width="256" height="256"></a> |
| 长发描边控制 | 512×512，BC7 | 后续顶点阶段采样，R 控制屏幕扩张幅度，G 参与深度偏移。 | <a href="/images/rendering-analysis/endfield/characters/right-hair-outline.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/right-hair-outline.png" alt="长发描边控制纹理预览" loading="lazy" width="512" height="512"></a> |

<span id="shared-character-textures"></span>

##### 共用图案、专用查表与默认资源

这里同时收录跨角色复用的纹理和便于比较而集中展示的专用查表。“使用角色”明确当前绑定关系，不能把每一张都理解为四名角色通用。不同资源即使预览相似，也保留各自条目。屏幕深度、阴影、环境体积和累积雾等运行时结果见下方接入表。

| 输入 | 尺寸与格式 | 职责与使用范围 | 贴图预览 |
|---|---|---|---|
| 共用脸部区域控制 | 256×256，BC7 | 面部区域权重，参与方向混合与明暗控制。 使用，左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-face-control.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-face-control.png" alt="共用脸部区域控制纹理预览" loading="lazy" width="256" height="256"></a> |
| 左侧与后方角色明暗查询 | 1024×1024，RGBA8 | 用面部方向和光向相关坐标查询，参与脸部明暗边界。 使用，左侧角色、后方角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-face-shadow.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-face-shadow.png" alt="左侧与后方角色明暗查询纹理预览" loading="lazy" width="600" height="600"></a> |
| 面部局部颜色图集 | 1024×1024，BC7 sRGB | 面部局部颜色按 2×2 图集选区，alpha 参与叠加权重。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-face-expression.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-face-expression.png" alt="面部局部颜色图集纹理预览" loading="lazy" width="600" height="600"></a> |
| 面部描边控制 | 128×128，BC7 | 后续顶点阶段采样，R 控制屏幕扩张幅度，G 参与深度偏移。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-face-outline.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-face-outline.png" alt="面部描边控制纹理预览" loading="lazy" width="128" height="128"></a> |
| 右侧与后方角色眼睛高光 | 256×256，BC7 sRGB | 按观察空间方向查询眼睛高光图案。 使用，后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-eye-matcap.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-eye-matcap.png" alt="右侧与后方角色眼睛高光纹理预览" loading="lazy" width="256" height="256"></a> |
| 肤色等材质查色表 | 1024×32，BC7 sRGB | 将颜色映射到 32 个切片组成的二维查色表，并在相邻切片之间插值。 使用，中央角色、左侧角色、后方角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-colour-lut-skin.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-colour-lut-skin.png" alt="肤色等材质查色表纹理预览" loading="lazy" width="600" height="80"></a> |
| 右侧角色皮肤与脸部查色表 | 1024×32，BC7 sRGB | 将颜色映射到 32 个切片组成的二维查色表，并在相邻切片之间插值。 使用，右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-colour-lut-face.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-colour-lut-face.png" alt="右侧角色皮肤与脸部查色表纹理预览" loading="lazy" width="600" height="80"></a> |
| 毛发及附加材质查色表 | 1024×32，BC7 sRGB | 将颜色映射到 32 个切片组成的二维查色表，并在相邻切片之间插值。 使用，中央角色、左侧角色、后方角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-colour-lut-hair.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-colour-lut-hair.png" alt="毛发及附加材质查色表纹理预览" loading="lazy" width="600" height="80"></a> |
| 面部附加层查色表 | 1024×32，BC7 sRGB | 将颜色映射到 32 个切片组成的二维查色表，并在相邻切片之间插值。 使用，中央角色、左侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-colour-lut-overlay.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-colour-lut-overlay.png" alt="面部附加层查色表纹理预览" loading="lazy" width="600" height="80"></a> |
| 通用表面高光查表 | 256×256，RGBA8 | 二维高光颜色查表，输入来自方向及材质响应，不使用普通底色 UV。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-surface-highlight.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-surface-highlight.png" alt="通用表面高光查表纹理预览" loading="lazy" width="256" height="256"></a> |
| 服装明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-cloth.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-cloth.png" alt="服装明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 皮肤与眼睛明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-skin.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-skin.png" alt="皮肤与眼睛明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 脸部与部分皮肤明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-face.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-face.png" alt="脸部与部分皮肤明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 头发明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-hair.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-hair.png" alt="头发明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 毛绒与透明层明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，中央角色、左侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-fur.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-fur.png" alt="毛绒与透明层明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 左侧织物明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，左侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-fabric.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-fabric.png" alt="左侧织物明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 左侧外套明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，左侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-coat.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-coat.png" alt="左侧外套明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 后方毛绒小物明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，后方角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-plush.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-plush.png" alt="后方毛绒小物明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 左侧腿部部件明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，左侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-accessory.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-accessory.png" alt="左侧腿部部件明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 后方服装透明层明暗渐变 | 256×1，RGBA8 | 按受光方向等标量查询的明暗颜色曲线。原资源只有一行。 使用，后方角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-ramp-transparent.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-ramp-transparent.png" alt="后方服装透明层明暗渐变纹理预览" loading="lazy" width="256" height="32"></a> |
| 默认白色输入 | 4×4，RGBA8 sRGB | 4×4 白色常量资源，在若干默认颜色及材质分支中复用。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-white.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-white.png" alt="默认白色输入纹理预览" loading="lazy" width="4" height="4"></a> |
| 角色共用空间变化输入 | 512×512，BC7 | 角色表面修饰分支共用的空间图案输入，具体可见强度由材质参数决定。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-surface-noise.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-surface-noise.png" alt="角色共用空间变化输入纹理预览" loading="lazy" width="512" height="512"></a> |
| 面部共用局部方向输入 | 256×256，BC7 | 角色表面修饰分支共用的空间图案输入，具体可见强度由材质参数决定。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-face-surface-detail.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-face-surface-detail.png" alt="面部共用局部方向输入纹理预览" loading="lazy" width="256" height="256"></a> |
| 面部共用条纹输入 | 256×256，BC7 | 角色表面修饰分支共用的空间图案输入，具体可见强度由材质参数决定。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-face-streak.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-face-streak.png" alt="面部共用条纹输入纹理预览" loading="lazy" width="256" height="256"></a> |
| 身体共用条纹输入 | 256×256，BC7 | 角色表面修饰分支共用的空间图案输入，具体可见强度由材质参数决定。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-surface-streak.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-surface-streak.png" alt="身体共用条纹输入纹理预览" loading="lazy" width="256" height="256"></a> |
| 身体共用表面细节输入 | 1024×1024，BC7 | 角色表面修饰分支共用的空间图案输入，具体可见强度由材质参数决定。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-surface-detail.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-surface-detail.png" alt="身体共用表面细节输入纹理预览" loading="lazy" width="600" height="600"></a> |
| 身体材质环境立方体 | 128×128×6 面，BC6 无符号浮点 | 六面环境颜色，供身体等材质的环境镜面项采样，预览按 0—1 范围显示。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-environment-cube.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-environment-cube.png" alt="身体材质环境立方体纹理预览" loading="lazy" width="384" height="256"></a> |
| 透明阶段共用空间图案 | 1024×1024，BC7 sRGB | 角色表面修饰分支共用的空间图案输入，具体可见强度由材质参数决定。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-transparent-pattern.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-transparent-pattern.png" alt="透明阶段共用空间图案纹理预览" loading="lazy" width="600" height="600"></a> |
| 毛发共用细条纹 | 512×512，BC7 | 按毛发 UV 缩放采样的细条纹，参与细束高光变化。 使用，中央角色、左侧角色、后方角色、右侧角色。 | <a href="/images/rendering-analysis/endfield/characters/shared-hair-strands.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/characters/shared-hair-strands.png" alt="毛发共用细条纹纹理预览" loading="lazy" width="512" height="512"></a> |

##### 运行时照明与屏幕输入怎样接到角色

这些输入由场景提供或在渲染中生成，供人物着色器读取，单独列在 136 份材质纹理之外。

| 输入 | 尺寸与格式 | 角色侧的用途 |
|---|---|---|
| 屏幕遮蔽及相关控制 | 3440×1440，RG8 | 接入已有表面遮蔽条件，见[接触暗部](#ao) |
| 光源阴影 | 6144×4096，D16 | 判断主光等受光是否被遮挡，见[阴影](#shadows) |
| 三层环境幅度与方向 | 每层 128×64×128 幅度、128×192×128 方向，共六份体积 | 按角色表面位置与方向查询环境照明，见[环境光](#environment-volume) |
| 累积雾 | 313×180×128，RGBA16F | 角色按自身深度合成空气颜色与透射，见[体积雾](#fog) |
| 屏幕深度与阶段辅助目标 | 主视图尺寸 | 毛发、描边及透明叠加路径的深度关系和合成条件 |

一张身体底图可以供基础着色、描边和透明层共用。不同阶段按需增加法线、控制图、渐变表或轮廓扩张遮罩，避免重复存储同一份颜色。

#### 输入流同时包含浮点和压缩属性

中央身体绘制的输入包括 12 字节浮点位置、双通道 32 位浮点坐标、4 字节带符号归一化向量，以及四通道 16 位归一化和四通道 8 位整数属性。还存在独立的归一化颜色类输入。

压缩切线基与一、二、四骨骼影响的解码见[人物形变](#packed-character-geometry)。

### 地表与石质场景资源

#### 用小块网格复用地表图集

石阶和远处的石质构件都可以分成较小的网格。每块网格只读取与自身 UV 对应的局部颜色，再结合大范围地表数据补充细节。

#### 共享地表输入并不局限于一整块地形

以每个实例 449 个三角形的网格为例。实例共享拼块图集、地表数据和纹理数组，着色器根据实例参数定位图块，再结合屏幕深度处理与其他表面的交界。

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/terrain-geometry.png"><img src="/images/rendering-analysis/endfield/terrain-geometry.png" alt="人物左侧横向表面的实例网格。" loading="lazy" width="1280" height="536"></a><figcaption>人物左侧横向表面的实例网格。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/terrain-colour-atlas.png"><img src="/images/rendering-analysis/endfield/terrain-colour-atlas.png" alt="8192×8192 的颜色输入。图中下方黑色是资源内容，预览保留完整范围。" loading="lazy" width="768" height="768"></a><figcaption>8192×8192 的颜色输入。图中下方黑色是资源内容，预览保留完整范围。</figcaption></figure>
</div>

| 纹理输入 | 尺寸与格式 | 保存的内容 |
|---|---|---|
| 大尺寸颜色图集 | 8192×8192，BC3 sRGB | 多个颜色区块拼接，存在未使用或黑色区域 |
| 两张方向类图集 | 8192×8192，BC5 | 与颜色图同时参与表面求值 |
| 数值控制图集 | 8192×8192，BC3 | 提供区域数值输入 |
| 大范围地表颜色与参数 | 4224×2112，BC3 sRGB／RGBA8 等 | 与局部图集一起读取 |
| 纹理数组 | 单层 1024×1024 | 以数组方式组织的材质输入 |
| 当前屏幕深度 | 3440×1440，单通道浮点 | 材质计算的屏幕空间条件 |

颜色图集把多种表面打包成区块。为每个实例指定 UV 缩放和偏移后，同一套网格就能使用不同的石砖图案。

大图集的宽高主要影响存储量。实际采样开销还取决于物体在屏幕上的覆盖范围、每个像素的采样次数和使用的纹理层级。

### 竹林与树冠资源

#### 高细节叶片与低面数树冠同时存在

| 植被几何 | 每实例三角形数 |
|---|---:|
| 树冠面片组 A | 18 |
| 细竹叶网格 | 6,444 |
| 树冠面片组 B | 12 |

<div class="rendering-figures">
<figure><a href="/images/rendering-analysis/endfield/foliage-canopy-geometry.png"><img src="/images/rendering-analysis/endfield/foliage-canopy-geometry.png" alt="树冠面片组 A 的范围，集中在画面上方。" loading="lazy" width="1280" height="536"></a><figcaption>树冠面片组 A 的范围，集中在画面上方。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/foliage-leaf-geometry.png"><img src="/images/rendering-analysis/endfield/foliage-leaf-geometry.png" alt="较细竹叶几何的范围，线框明显更密。" loading="lazy" width="1280" height="536"></a><figcaption>较细竹叶几何的范围，线框明显更密。</figcaption></figure>
<figure><a href="/images/rendering-analysis/endfield/foliage-distant-geometry.png"><img src="/images/rendering-analysis/endfield/foliage-distant-geometry.png" alt="另一组树冠面片，在画面中形成横向冠层。" loading="lazy" width="1280" height="536"></a><figcaption>另一组树冠面片，在画面中形成横向冠层。</figcaption></figure>
</div>

树冠面片用很少的三角形覆盖一整簇枝叶，轮廓主要由纹理裁剪。竹叶网格较密，可以让叶片朝向和摆放产生更细的轮廓变化。

#### 植被图必须结合覆盖通道显示

| 植被资源 | 颜色与控制尺寸 | 颜色预览 |
|---|---|---|
| 树冠组 A | 两张 512×512，颜色为 BC7 sRGB，控制为 BC7 | <a href="/images/rendering-analysis/endfield/foliage-a-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/foliage-a-colour.png" alt="本行资源的实际贴图预览" loading="lazy" width="700" height="700"></a> |
| 竹叶几何 | 两张 1024×1024，颜色为 BC7 sRGB，控制为 BC7 | <a href="/images/rendering-analysis/endfield/foliage-b-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/foliage-b-colour.png" alt="本行资源的实际贴图预览" loading="lazy" width="700" height="700"></a> |
| 树冠组 B | 两张 512×512，颜色为 BC7 sRGB，控制为 BC7 | <a href="/images/rendering-analysis/endfield/foliage-c-colour.png"><img class="rendering-texture-preview" src="/images/rendering-analysis/endfield/foliage-c-colour.png" alt="本行资源的实际贴图预览" loading="lazy" width="700" height="700"></a> |

灰色表示 alpha 没有覆盖的区域。这里仍可能存有 RGB 值，只显示颜色会把矩形面片的背景也一并画出来。

树冠图包含较完整的枝叶簇轮廓，叶片图则把细小叶片组织到一张图集。二者承担的表示尺度不同，细模型依靠较多几何表达轮廓与摆放，低面数模型把更多轮廓细节交给图案和材质。

两组主要叶片绘制用相等深度测试，关闭深度写入，复用前一阶段的轮廓。另一组树冠仍会写深度。

树冠面片的顶点开销小，但大量透明纹理重叠时，像素着色仍有成本。细竹叶网格增加了顶点数，却能更紧密地贴合叶片轮廓。设计植被时需要同时考虑几何密度和透明区域的覆盖范围。

### 环境与中间资源

以下列出竹林照明用到的屏幕纹理和空间数据。各层的布局与采样见[方向性环境光](#environment-volume)。

| 数据 | 纹理布局 | 保存内容 |
|---|---|---|
| 材质颜色 | 3440×1440，RGBA8 sRGB | 供照明读取的表面色 |
| 法线、材质控制、运动 | 分别为全分辨率 RGB10A2 | 人物分支分别保存方向、按位拆分的实体标记、压缩运动与类别 |
| HDR 颜色 | 全分辨率，R11G11B10F | 场景与人物逐步加入的照明颜色 |
| 阴影图集 | 6144×4096，16 位深度 | 光源方向的遮挡 |
| AO 主要工作尺寸 | 1720×720 | 局部环境遮蔽和过滤数据 |
| 累积雾 | 313×180×128，RGBA16F | 视线散射颜色与透射率 |
| 环境光幅度 | 三组 128×64×128 浮点体积 | 不同空间层级的幅度数据 |
| 环境方向系数 | 三组 128×192×128 归一化体积 | 每层将 RGB 三组方向系数分段保存 |

环境光的三层对应近、中、远三种空间范围。每层内部又分颜色幅度和方向系数，见[方向性环境光](#environment-volume)。

[返回文章索引](#effects) · [查看三篇的对照](/2026/09/27/rendering-analysis-overview/)

<small>初稿由 astra 生成。</small>

</div>
