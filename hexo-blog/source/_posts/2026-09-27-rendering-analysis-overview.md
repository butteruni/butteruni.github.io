---
title: "游戏渲染的实现思路｜角色材质、场景光照与后处理"
date: "2026-09-27T18:44:59+08:00"
updated: "2026-12-13T18:27:02+08:00"
permalink: 2026/09/27/rendering-analysis-overview/
categories:
  - 图形学
tags:
  - astra
  - 渲染分析
  - 文章概要
---

木偶虹膜里的齿轮、蕾米半透明的刘海和竹林石阶上的倒影，都会随视角改变。实现这三种效果，先要确定图案来自哪一层，再决定从哪里取色，最后把新颜色和已有画面混合。

<!-- more -->

<link rel="stylesheet" href="/css/rendering-articles.css?v=20261213">

<div class="rendering-article">

## 从画面找到实现方法

| 想实现的效果 | 第一步 | 接着处理 |
|---|---|---|
| 木偶眼里的齿轮随视角滑动 | [计算视线与虹膜的交点](/2026/09/27/genshin-rendering-analysis/#eyes) | [分层采样图案与高光](/2026/09/27/genshin-rendering-analysis/#eye-check) |
| 雪城的栏杆上积雪 | [用法线和顶点透明度计算覆盖](/2026/09/27/genshin-rendering-analysis/#snow-material) | [用雪面标记控制历史权重](/2026/09/27/genshin-rendering-analysis/#temporal) |
| 蕾米的刘海透出眉眼 | [预乘混合眼部颜色](/2026/09/27/zzz-rendering-analysis/#eyes) | [用深度与模板限制发片覆盖](/2026/09/27/zzz-rendering-analysis/#character-layer-composition) |
| 大厅墙面保留柔和的底光 | [用第二套 UV 采样烘焙光](/2026/09/27/zzz-rendering-analysis/#lights) | [分开计算局部漫反射与高光](/2026/09/27/zzz-rendering-analysis/#light-isolation) |
| 竹林石阶映出附近的红色物体 | [沿屏幕深度寻找反射落点](/2026/09/27/endfield-rendering-analysis/#reflections) | [用环境探针补足视野外的反射](/2026/09/27/endfield-rendering-analysis/#reflection-probes) |
| 洛熙的兜帽在脸上投影 | [从主光方向生成阴影图](/2026/09/27/endfield-rendering-analysis/#luoxi) | [让高亮衣饰产生柔和光晕](/2026/09/27/endfield-rendering-analysis/#luoxi-comparison) |

## 哪些颜色可以留给下一帧

<span id="原神雪城资源木偶材质与时序重建"></span>

**雪城先处理当前画面的边缘。** 显示转换完成后，先沿高对比度边缘混合邻近颜色，再用运动矢量查询历史。栏杆边缘可以借用邻近前景的运动矢量，雪面标记却要从当前像素读取。否则，栏杆旁的背景也会沿用雪面的历史权重。

<span id="绝区零大厅材质蕾米角色与整帧合成"></span>

**大厅先检查表面标记。** 发束从眼前移开后，重投影找到的旧颜色可能还属于头发。比较新旧标记，差异过大就放弃历史。通过检查后，再用当前邻域的颜色范围约束旧值。这个过程在 HDR 空间中进行，最后才应用全局调色。

<span id="终末地竹林光照角色着色与-hdr-后处理"></span>

**竹林的反射也要读取历史颜色。** 当前深度决定射线落点，命中表面的运动决定从上一帧哪里取色。后面的时序重建还要再次读取旧颜色。可以准备两张纹理，一张供反射和重建读取，另一张接收新的结果，等两次读取都结束再交换。

## 分开控制纹理、照明与后处理

**纹理。** 底色图保存颜色，法线图、遮罩和距离场保存数值。上传纹理时按用途选择颜色空间。若把距离场当作 sRGB 颜色解码，数值会偏移，脸部的明暗边界也会随之移动。

**照明。** 固定镜头转动主光，观察兜帽阴影和面部明暗分界。再固定主光转动镜头，观察虹膜视差与镜面反射。这样能区分哪些计算依赖光线方向，哪些依赖观察方向。

**显示。** 先决定时序重建使用线性 HDR 还是显示空间颜色，再安排泛光、调色和显示编码。把 sRGB 编码放到错误的位置，会改变中间调亮度，也可能改变参与历史混合的颜色。

## 角色效果与资产清单

| 文章 | 观察重点 | 实现与资产 |
|---|---|---|
| [《绝区零》大厅与蕾米](/2026/09/27/zzz-rendering-analysis/) | [脸部阴影](/2026/09/27/zzz-rendering-analysis/#face) · [刘海分层](/2026/09/27/zzz-rendering-analysis/#character-layer-composition) | [渲染流程](/2026/09/27/zzz-rendering-analysis/#pipeline) · [23 份角色纹理](/2026/09/27/zzz-rendering-analysis/#character-textures) |
| [《原神》雪城与木偶](/2026/09/27/genshin-rendering-analysis/) | [面部明暗](/2026/09/27/genshin-rendering-analysis/#face) · [眼部特写](/2026/09/27/genshin-rendering-analysis/#eye-check) | [渲染流程](/2026/09/27/genshin-rendering-analysis/#pipeline) · [32 份角色纹理](/2026/09/27/genshin-rendering-analysis/#character-textures) |
| [《终末地》竹林与洛熙](/2026/09/27/endfield-rendering-analysis/) | [兜帽阴影](/2026/09/27/endfield-rendering-analysis/#luoxi) · [显示调色](/2026/09/27/endfield-rendering-analysis/#display-effects) | [渲染流程](/2026/09/27/endfield-rendering-analysis/#pipeline) · [竹林四名角色的 136 份纹理](/2026/09/27/endfield-rendering-analysis/#character-textures) |

纹理表列出原始尺寸、存储格式和采样用途。黄色线框标出网格覆盖范围。法线、深度和遮罩图中的颜色表示各通道的数值。

<small>初稿由 astra 生成。</small>

</div>
