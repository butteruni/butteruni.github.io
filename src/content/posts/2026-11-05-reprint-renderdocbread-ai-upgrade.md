---
title: "[转载] RenderDocBread史诗升级(内嵌AI) — 把它当作你的渲染器来调试游戏把"
date: "2026-11-05T07:00:00+08:00"
updated: "2026-11-10T10:42:00+08:00"
permalink: 2026/11/05/reprint-renderdocbread-ai-upgrade/
categories:
  - 转载
tags:
  - 转载
  - RenderDoc
  - 渲染器
  - 渲染
  - AI
  - 终末地
---

> **转载声明**：本文转载自知乎专栏 [游戏&影视 — 逆向& 分享](https://www.zhihu.com/column/c_2013219709416395353)
> - **原作者**：[稻草人](https://www.zhihu.com/people/Scarecrow_)
> - **原文标题**：RenderDocBread史诗升级(内嵌AI) — 把它当作你的渲染器来调试游戏把
> - **原文链接**：<https://zhuanlan.zhihu.com/p/2098534987763131428>
> - **原发布时间**：2026-11-05 07:00（编辑于 2026-11-10 10:42）
> - 版权归原作者所有，仅作个人学习归档与技术参考，如有侵权请联系删除。

<!-- more -->

## 1. 前言

自写这个文章（[RenderDoc — 打造自己AI工作流](https://zhuanlan.zhihu.com/p/2011851609727059384)）以来，已经过去了数月时间，AI 发展的更加聪明强大，虽然 AI 借助 MCP 来对 RenderDoc 进行调用分析非常强大，但是他始终缺少一些环境来帮助我们进行调试分析、学习理解。

如果我们想进行手动调试分析，在 RenderDoc 中测试效果总是不怎么方便，需要来回导入 shader（RenderDoc 对一些平台是无法进行编译替换的，例如 DX12），AI 和 RenderDoc 应用之间来回切换，无法像引擎一样自由的调节参数等等。

当然也可以选择让 AI 直接在引擎中还原这一帧的渲染，然后直接在引擎中进行调试分析，但问题是这需要消耗大量的时间和 token，而且 AI 也不一定能完整的还原一些渲染功能，无法确保他是不是随便造了个东西来糊弄你。

不过话又说回来，在 RenderDoc 中调试是极好的，因为他天然的就有这一帧所有的数据，并且他本身也是一个渲染器，只需要对他稍微进行改造拓展，就是一个非常好的调试工具。说了这么多废话，其实主要目的就是给大家推一下最近我和 AI 对 RenderDoc 的改造：我在里面内嵌了 AI 对话、重新对他的 shader 编辑器进行制作、内置大量的 skill、工具等来辅助进行使用，目的是打造一个强大、方便、易用的渲染调试工具（虽然这东西早就想做了）。需要注意的是我自己测试的模型主要是通过 server 连接的 codex 的 astra、6.1sol、6.0sol。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img01-renderdocbread.webp" alt="RenderDocBread" loading="lazy" />
  <figcaption>RenderDocBread</figcaption>
</figure>

并且可以“一句话”将效果移植到 Unity 中：

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img02-unity-restore.webp" alt="unity效果还原" loading="lazy" />
  <figcaption>unity效果还原</figcaption>
</figure>

<figure>
  <video controls playsinline preload="metadata" poster="/images/reprints/renderdocbread-ai-upgrade/poster01-unity.webp" style="width:100%;border-radius:8px;background:#000;">
    <source src="https://storage.googleapis.com/butteruni-3d-assets/reprints/renderdocbread-ai-upgrade/video01-unity-restore.mp4" type="video/mp4" />
  </video>
  <figcaption>Unity效果还原（00:24）</figcaption>
</figure>

同时我简单录制了个视频，来对功能快速进行介绍：

- 【RenderDocBread史诗升级(内嵌AI) — 把它当作你的渲染器来调试游戏把 - 哔哩哔哩】：<https://b23.tv/fALJMKr>

## 2. 创建第一个 RenderDoc 项目把

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img03-project.webp" alt="RenderDoc项目" loading="lazy" />
  <figcaption>RenderDoc项目</figcaption>
</figure>

我们在分析一个游戏时通常会对他抓取多帧进行分析，因为在同一个游戏版本（或者其他版本渲染环境没有发生改变），那么各个 rdc 中的一些 shader、纹理、cbuffer 都是一样的，那么我们对其中一个 rdc 中的 shader 等内容进行了反编译、整理等，就可以同步到其他 rdc 中直接进行使用，而不必每个 rdc 都单独进行重新处理。

也就是说创建一个 RenderDoc 项目，并将同一游戏的帧放在一起，在项目中打开 rdc，就会自动检测共享的数据内容（整理的 shader、cbuffer 别名等内容），并进行匹配恢复。

### 2.1 解包资源目录配置

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img04-unpack-path.webp" alt="配置项目解包资源路径" loading="lazy" />
  <figcaption>配置项目解包资源路径</figcaption>
</figure>

这个设置可有可无，有的话会更好一些，因为现在 AI 已经比较聪明，所以如非必要的话，感觉也没必要去设置这个。因为你需要提供一个当前游戏抓帧版本的解包资源（不同游戏版本可能会导致差异），并且需要提供的是一个已经全部解密后的解包资源路径。

这个设置主要是因为，我们在对一些游戏进行抓帧时，正常来说 rdc 里面的纹理名称、cbuffer 名称等都是没有原始名称的（例如 baseColor），这样的话 AI 在进行分析 shader 计算时，只能通过一些算法等方式来进行猜测效果功能，以及 cbuffer 和纹理名称，有可能会有错误。

如果设置了这个，那么 AI 在进行分析 shader 时则会优先使用资源读取工具，去读取这个解包资源里的数据，找到该 EID 匹配的一些资源，然后进行验证，从而得到一些明确的参数、纹理名称等内容，后面就可以通过这些名称，来对 shader 进行更加合理的分析和整理。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img05-mat-params.webp" alt="资产解包得到的数据_材质参数名称" loading="lazy" />
  <figcaption>资产解包得到的数据_材质参数名称</figcaption>
</figure>

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img06-tex-names.webp" alt="资产解包得到的数据_纹理名称" loading="lazy" />
  <figcaption>资产解包得到的数据_纹理名称</figcaption>
</figure>

如图中内容，这是我对一个游戏的资产解包，可以看到它里面有对应的纹理名称，以及材质参数的名称和参数值。

## 3. 设置你的 AI 把

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img07-ai-config.webp" alt="AI配置" loading="lazy" />
  <figcaption>AI配置</figcaption>
</figure>

在设置面板中有单独的 AI 选项，可以配置 AI 相关内容。其他东西基本都已经内置好了，你只需要添加自己的 AI 连接方式。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img08-ai-conn.webp" alt="配置AI连接" loading="lazy" />
  <figcaption>配置AI连接</figcaption>
</figure>

AI 连接分为两种方式，API 和 ACP/app-server。这里不做过多的说明，只说明一点就是如果你想使用的是 AI 厂商订阅号里的额度你应该使用的是 ACP/app-server 的连接方式，通常你需要先安装那个模型的 app（因为会使用对应的命令行建立连接），找到你对应的厂家，然后选择一种登录验证方式进行登录。然后点击获取模型，通常它能自动进行识别并加载对应的模型。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img09-ai-models.webp" alt="配置AI连接_获取模型" loading="lazy" />
  <figcaption>配置AI连接_获取模型</figcaption>
</figure>

API 配置则是填写地址和密钥，然后直接点击获取模型就可以。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img10-api-config.webp" alt="API配置" loading="lazy" />
  <figcaption>API配置</figcaption>
</figure>

通常这里配置完成后，就可以快乐的进行使用了。

## 4. 进行分析自己的第一个 Shader

使用 AI 分析整理一个 shader 有多种方式：

- 可以选择一个 EID 后直接点击 AI 对话框上面的整理当前着色器，将会自动发送消息进行整理；
- 直接在对话框中说要整理哪些 EID 的 shader；
- 和往常一样在管线状态中找到对应 shader 的编辑按钮点击，依然会自动进行 AI 整理。

### 4.1 着色器工作区

总之等 AI 整理完 shader 后你将会在着色器工作区中看到他，这里记录着所有整理过的 shader 文件，主要分为如下区域，相关区域可以通过左上角进行关闭打开：

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img11-shader-ws.webp" alt="着色器工作区" loading="lazy" />
  <figcaption>着色器工作区</figcaption>
</figure>

- **着色器文件**：这里记录着所有被 AI 整理的 shader 文件，点击可以查看对应的 shader 文件，并进行修改调试，右键可以选择跳转到使用这个 shader 的 EID。
- **渲染目录**：AI 根据 Shader 计算流程顺序整理的目录，通过它可以知道大概是怎么计算的，以及快速定位到你感兴趣的位置。
- **调试快照**：选择 shader 中任意位置的参数，按快捷键（`Ctrl + E`），可以直接将该参数当前位置的计算效果直接输出到 RT 上，用于快速查看计算结果，也可以将当前位置保存成快照（将出现在快照目录中），用于快速切换查看变化。
- **Shader 代码区域**：内置了常规 IDE 的功能，代码高亮、补全、错误提示、`F12` 引用追踪、快捷注释（`Ctrl + /`），修改代码后进行保存将自动进行编译替换等等功能。
- **流程图**：在 AI 整理 shader 时，会根据渲染功能将代码拆分为多个函数调用（以便用于观察找到核心计算内容），流程图则是各个函数之间的调用关系，双击可以进入函数内部，点击右边箭头将跳转到对应代码行。

你也可以选择代码内容添加到 AI 对话框中，或者直接对 AI 进行询问（xxx 是怎么算的，在哪里），他将自动进行定位，并且告诉你处理的代码位置，并且快速跳转。

### 4.2 Shader 调试

如上面所说你可以选择输出任意参数，`Ctrl + E` 进行快速调试显示，或者 `Ctrl + Shift + E` 取消调试，下面将直观的给你演示他的功能：

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/gif01-shader-debug.webp" alt="Shader调试" loading="lazy" />
  <figcaption>Shader调试</figcaption>
</figure>

可以自由的选择 Shader 里面的任意参数、输出通道、输出 RT、循环体内的执行次数等等，可以直接看到当前的计算效果，并且将其添加到调试快照中，来快速进行切换。

### 4.3 实时调节 Cbuffer 参数

众所周知引擎渲染时材质参数也是通过 Cbuffer 进行提交绑定渲染的，在 AI 整理完 Shader 后也会对 Cbuffer 内容进行重命名和通道整理（通常在实际编译时不会保留这些名称以及通道会压缩合并）。

在整理完 Shader 后，你可以打开对应的 EID 找到他的 Cbuffer 打开，动态调节对应的参数，他将实时的更新渲染效果，就和在引擎里调节材质参数一样！

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/gif02-cbuffer-live.webp" alt="CBuffer参数动态调整" loading="lazy" />
  <figcaption>CBuffer参数动态调整</figcaption>
</figure>

你也可以固定这个 Cbuffer 窗口，切换到其他 EID 中再进行调节，可以看他在各个绘制阶段的表现。

**正如我前面所说，如果你创建了项目，在项目里启动 rdc 整理 Shader，那么其他 rdc 中将共享这些整理的内容，而不用再次进行整理。**

## 5. 帧渲染流程图

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img12-frame-flow.webp" alt="帧渲染流程图" loading="lazy" />
  <figcaption>帧渲染流程图</figcaption>
</figure>

可以直接点击 AI 对话框左上角的“整理这帧渲染流程图”，AI 将会分析这帧所有的渲染内容，然后进行整理并绘制流程图，你可以点击对应的阶段来跳转到对应的 EID 或 RT 上。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img13-pass-detail.webp" alt="帧渲染流程图_通道详情" loading="lazy" />
  <figcaption>帧渲染流程图_通道详情</figcaption>
</figure>

他也会对一些通道内容进行解释他的作用（这部分他会去分析对应关联的 EID shader，从而判断他的作用，相对来说是可信的）。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img14-save-img.webp" alt="帧渲染流程图_保存图片" loading="lazy" />
  <figcaption>帧渲染流程图_保存图片</figcaption>
</figure>

也可以点击右上角按钮保存成图片，虽然感觉没啥用处。

## 6. 在 Unity 中还原效果

虽然我感觉这个功能没有什么太大的意义，不过感觉有还是比没有好。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img15-unity-chat.webp" alt="Unity效果还原对话内容" loading="lazy" />
  <figcaption>Unity效果还原对话内容</figcaption>
</figure>

可以参考我最开始的对话内容，指定一些 EID 范围或者目录，以及一个 Unity 目录，让他进行还原。那么他就可以自动对目标 Unity 添加 Unity MCP 插件进行连接，然后按照流程还原并进行检测校准，然后修复，直到完成。

内置使用的是 Coplay Unity MCP：<https://github.com/CoplayDev/unity-mcp>

因为我这次还原是整个角色加所有后处理阶段，所以耗很久，并且中间不断的在打补丁（补齐工具、修复 skill 等），所以无视我后面的一些调整多次对话，正常来说他现在应该可以一句话就对效果进行还原，如果正常的话。

然后只需耐心的等待，他将会对效果进行还原：

<figure>
  <video controls playsinline preload="metadata" poster="/images/reprints/renderdocbread-ai-upgrade/poster02-framedebug.webp" style="width:100%;border-radius:8px;background:#000;">
    <source src="https://storage.googleapis.com/butteruni-3d-assets/reprints/renderdocbread-ai-upgrade/video02-framedebugger.mp4" type="video/mp4" />
  </video>
  <figcaption>Unity效果还原_FrameDebugger（00:15）</figcaption>
</figure>

效果之所以能还原是因为 RenderDoc 本身就包含了这帧所有要绘制的内容，效果还原也只是把这些数据迁移到另外一个渲染器（Unity）上而已，只需要把部分的内容替换成了 Unity 接口（例如相机、灯光等数据），然后把各个后处理、阴影等部分按照 rdc 内容进行编写成 feature，插入渲染，就可以进行还原。剩下的差异化则是一些数据精度、格式、渲染状态等等导致的。

当然需要注意一点的是，因为有些东西是依赖历史帧或者 CPU 传输的内容，因为这部分 rdc 中并不包括，所以只能通过寻找近似的算法来进行替代，可能会导致有些差异。

这里将简单介绍一下他现在的处理流程，以及是如何保证效果还原的：

- **读取目标 EID，理清依赖**：读取你指定的 EID 相关资产内容和渲染状态等信息，如果有些内容是依赖之前的 EID 输出时（例如屏幕空间阴影），那么他也会找到这个依赖 EID 将他一起添加到还原内容。
- **整理原 Shader，再进行迁移**：AI 整理 Shader 时可能会有错误，所以先调用内部的 Shader 整理功能（拥有完整的环境、反编译、错误检测和修复流程、以及最后会输出 HLSL），整理完 Shader 后，只需要补齐 Unity Shader 相关的结构则可以直接工作。
- **导出相关资产到 Unity 中并配置环境**：导出格式为 FBX、TGA/EXR 等，创建对应材质、预制体、场景，并配置相机、灯光后处理等内容。
- **比较各阶段输出，再检查最终画面**：检测所有数据内容是否一致，然后逐 pass 输出检测两个 RT 是否一致，直到检测完所有内容。
- **发现差异，缩小范围并修复**：如果发现差异，寻找可能产生错误的模块，然后给对应的功能模块统一的数值，查看输出结果，从而不断的缩小定位问题。
- **最后效果验证**：需要检查 Scene、Game 是否都渲染正常，移动调整相机和灯光等内容、查看多视角、连续多帧，画面是否在预期，是否稳定等。

后面又测试了原神树的渲染效果还原，整个对话基本没说什么，最后得到了不错的效果：

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img16-genshin-tree.webp" alt="原神树效果还原" loading="lazy" />
  <figcaption>原神树效果还原</figcaption>
</figure>

可以看到没啥对话，基本上是请求连接 Unity MCP（这部分后面也处理了，让他自动进行连接），还有些小问题也都修整了下：

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img17-genshin-unity.webp" alt="原神树效果还原_unity效果" loading="lazy" />
  <figcaption>原神树效果还原_unity效果</figcaption>
</figure>

<figure>
  <img src="https://storage.googleapis.com/butteruni-3d-assets/reprints/renderdocbread-ai-upgrade/gif03-genshin-fd.webp" alt="原神树效果还原_FrameDebug" loading="lazy" />
  <figcaption>原神树效果还原_FrameDebug</figcaption>
</figure>

## 新功能添加

- [RenderDocBread AI新功能—哪里不会圈哪里](https://zhuanlan.zhihu.com/p/2102853489424713312)
- 后续更新：[RenderDocBread AI破甲—AI注入](/2026/12/08/reprint-renderdocbread-ai-injection/)

## 7. 其他功能优化和说明

### 7.1 颜色设置

添加了默认黑色配色（参考 Unity 的配色标准），在设置中进行设置。

### 7.2 语言设置

添加了汉化功能，默认跟随系统语言，可以在设置中进行修改。

### 7.3 优化了回放速度

对回放进行了一些处理加快了速度，现在拖拽最上面的时间线，EID 切换会更加的流畅。

### 7.4 RT 历史绘制

点击 EID 输入输出 RT 的名称，可以打开这个 RT 的历史绘制，用于快速查看变化和定位位置。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img18-rt-history.webp" alt="渲染目标历史" loading="lazy" />
  <figcaption>渲染目标历史</figcaption>
</figure>

### 7.5 优化了左边事件浏览器显示的内容

新增了一个筛选选项，他会只显示实际参与绘制的 EID（就像 Unity FrameDebugger 一样）。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/gif04-event-filter.webp" alt="事件过滤" loading="lazy" />
  <figcaption>事件过滤</figcaption>
</figure>

### 7.6 优化了书签功能与 EID 跳转 Shader

对 EID 右键书签将添加到单独的书签栏中，可以进行重命名、拖拽排序，也可以快速跳到目标 Shader。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img19-bookmark.webp" alt="书签与跳转Shader" loading="lazy" />
  <figcaption>书签与跳转Shader</figcaption>
</figure>

### 7.7 智能体监视器

通过点击 AI 对话框的右上角的按钮，可以打开查看 AI 的工作日志等（AI 的思考处理流程等）。

<figure>
  <img src="/images/reprints/renderdocbread-ai-upgrade/img20-agent-monitor.webp" alt="智能体监视器" loading="lazy" />
  <figcaption>智能体监视器</figcaption>
</figure>

### 7.8 AI Agent

- ACP/app-server 使用的是厂商自己的 Agent；
- API 连接使用的是开源的 DeepAgents（配合 LangGraph、LangChain 模型适配器）：<https://github.com/langchain-ai/deepagents>

## 最后

欸！那么这么强大好用的工具该怎么得到呢？平时我都是藏着用的，但是今天，为了回馈广大粉丝，不需要 998 也不用 888，只需要“V我50！”就可以把他带回家！

笑:) 相关配图、源码等内容已上传到 GitHub 中。

**你应该最好通过管理员身份启动这个应用！**

- 原文文档与配图归档：<https://github.com/Straw1997/Document/tree/main/%E7%9F%A5%E4%B9%8E/RenderDocBread%E5%8F%B2%E8%AF%97%E5%8D%87%E7%BA%A7(%E5%86%85%E5%B5%8CAI)%20%E2%80%94%20%E6%8A%8A%E5%AE%83%E5%BD%93%E4%BD%9C%E4%BD%A0%E7%9A%84%E6%B8%B2%E6%9F%93%E5%99%A8%E6%9D%A5%E8%B0%83%E8%AF%95%E6%B8%B8%E6%88%8F%E6%8A%8A>
- 开源仓库：<https://github.com/Straw1997/renderdocBread>
- 发布下载：<https://github.com/Straw1997/renderdocBread/releases>

因为我的测试有限，所以可能会有很多错误，你可以给我进行留言，我将进行测试修复。
