# Butteruni Blog

文档源码在 [`hexo-blog/source`](hexo-blog/source)；`main` 是唯一的内容来源。发布由 GitHub Actions 构建 Hexo 站点并部署到 GitHub Pages，不再手动维护生成文件分支。

## 写作与预览

- 已发布的文章放在 `hexo-blog/source/_posts/`，未完成的文章放在 `hexo-blog/source/_drafts/`。草稿不会出现在正式站点。
- 文章在开头的 YAML 信息中写明 `date`；修改文章时可另外写明 `updated`。这样重新构建不会因文件时间变化而改动文章日期或链接。
- 其他页面在 `hexo-blog/source/` 下对应的目录中。
- 本地需要 Node.js 22 和 Pandoc 3.8.3。进入 `hexo-blog/` 后运行 `npm ci`，再运行 `npm run server` 预览；运行 `npm run build` 检查静态站点生成。
- NexT 主题通过 npm 锁定为 7.8.0，依赖由 `hexo-blog/package-lock.json` 固定。

## 在本地预览 Peanut 角色

在 `hexo-blog/` 目录运行以下命令。导出器需要 Python 3 和能解码 BC5、BC7 的 Pillow。参数指向 Peanut 仓库根目录，示例假设两个仓库在同一目录下。浏览器检查另需 Python Playwright 和本机 Chrome。

```powershell
python tools/prepare-peanut.py ..\..\Peanut
npm run clean
npm run build
python tools/check-peanut.py
python -m http.server 4184 --bind 127.0.0.1 --directory public
```

打开 [本地首页](http://127.0.0.1:4184/) 切换角色，或从三篇文章目录进入“角色实时渲染”。在画布上拖动旋转，按住 Shift 拖动可上下平移。滚轮、双指或加减键可缩放，方向键可旋转，Home 键恢复默认视角和灯光。以正面观察时的模型为参照，主光方位角 0° 对应正前方，负值在左，正值在右。底色和世界空间法线视图不叠加光照、描边或自阴影。

- `tools/prepare-peanut.py` 从静态 glTF、材质配置和截帧绘制记录生成 `source/peanut-data/`。这个目录和生成的 `public/` 都由 Git 忽略。构建时优先使用本地导出文件。若缺少这些文件，则从 `_config.yml` 的 `peanut_assets` 指定的 GCS 版本加载。设置 `PUBLIC_ASSET_BASE_URL` 可强制使用指定的云端根地址。切换数据源后清理 Hexo 缓存再构建。
- `source/peanut/` 使用 WebGL 2 前向着色。固定姿态下可交互检查主光、材质和投影。烘焙环境与间接光不在预览范围内，桌面版的多目标合成和时序后处理也有简化。展开「查看材质输入和渲染方式」可跳到文章的材质和贴图说明。未导出模型时，文章、流程图和纹理表仍可直接阅读。
- `python tools/check-peanut.py --output <本地目录>` 可保留后处理开关、底色与左右打光对照截图。检查程序只在回环地址启动临时静态站点。

### 发布角色资源

先运行导出器，再执行 `python tools/publish-peanut.py --upload --bucket butteruni-3d-assets`。工具只打包查看器用到的网格、贴图、调色表和运行参数。资源存放在按内容摘要命名的 `peanut/<版本>/` 下，使用一年不可变缓存。

上传后核对脚本打印的版本，将 `_config.yml` 中的 `peanut_assets.version` 更新为对应路径，然后重新构建。GitHub Actions 读取仓库变量 `PUBLIC_ASSET_BASE_URL`，例如 `https://butteruni-3d-assets.storage.googleapis.com`。本地验证云端加载时使用存储桶已允许的 `http://127.0.0.1:4321`。

### 后处理与截帧验证

「后处理」默认开启，关闭后可检查直接着色结果。底色与法线视图始终跳过后处理。相机、主光或显示选项改变时清空历史，先画一帧，再在静止状态下累积 16 次 Halton 采样。Web 端尚未实现运动矢量重投影。没有浮点颜色缓冲的设备使用 8 位缓冲存储一半的线性亮度，可表示的亮度上限为 2。

- 木偶使用选角截帧的 30° 垂直视野与约 2.875 米的眼部深度，特写保留相机距离。眼部和全身一起进入 HDR 缓冲，经过时序抗锯齿、五级泛光和 ACES 色调映射。首帧使用 FXAA。
- 蕾米依次应用角色调色表、时序抗锯齿和全局调色表，最后编码为 sRGB。角色区域跳过大厅泛光。
- 洛熙使用角色截帧中的九级泛光、锐化、曝光、暗角、调色表和输出抖动参数。

可选的逐像素测试需要 NumPy、RenderDoc 和支持浮点缓冲的 WebGL 2。将 `CAPTURE_DIR` 环境变量设为存放测试文件的目录，构建后在 `hexo-blog/` 运行以下命令。若 RenderDoc 安装在其他位置，可用 `--qrenderdoc` 指定可执行文件。

```powershell
python tools/check-luoxi-post.py "$env:CAPTURE_DIR\终末地洛熙.rdc" --report "$env:TEMP\peanut-post-1055.json"
```

测试读取事件 1055 的原始 HDR 输入，先使用截帧中的泛光验证最终合成，再由 Web 重新计算泛光。两次均逐通道对照原始 RT0 的 8 位 RGB，最大允许误差为 1。源数据保存在临时目录，结束后自动清理。该测试不覆盖几何、光照、时序重建或透明度。

### 贴图与阴影的对应关系

| 角色 | 资源来源 | Web 实现与限制 |
| --- | --- | --- |
| 木偶 | 静态 glTF、`materials/*.mat.json` 和 `pipeline/pbr.style-constants.json`。原神 PNG 的颜色空间按原始纹理视图指定。 | 「眼部」近景使用 8 张贴图。顶点色 R 区分虹膜和高光层，眼睛采用静态齿轮参数。面部距离场始终参与着色。「局部遮蔽」用事件 11340 的 15 个椭球逐像素估算，默认关闭。 |
| 蕾米 | `leimi_all_resource.rdc` 的材质 JSON、绘制清单和常量。按手工指定的着色器槽位校验资源 ID，依据 DDS 格式解码颜色。 | 保留 8 组独立投影网格和环形九点比较采样。大厅的环境缓存未加载，「角色投影」默认关闭。角色与全局 LUT 均读取半精度原始数据。 |
| 洛熙 | `终末地洛熙.rdc` 的 glTF、基础绘制和角色光照清单。事件配对及光照寄存器的语义由导出器的 `LIGHTING` 表给出。 | 以当前角色几何生成局部深度图，应用 5×5 帐篷核的九次双线性比较采样。与场景阴影图集仍有差异。 |

木偶的两个截帧测试在 Peanut 仓库运行。它们使用原场景输入和各自的输出格式，验证与运行时共用的像素着色逻辑。浏览器测试另外检查可见高光、视角变化和控件状态，两种测试的比较范围不同。

```powershell
./Peanut/tools/Invoke-RdcShaderReplacementValidation.ps1 -Capture "$env:CAPTURE_DIR\muou_all_resource.rdc" -EventId 1036 -Shader Peanut/Assets/shader/GenshinCapture/EyeAllResourcePS.hlsl
./Peanut/tools/Invoke-RdcShaderReplacementValidation.ps1 -Capture "$env:CAPTURE_DIR\muou_light.rdc" -EventId 10567 -Shader Peanut/Assets/shader/GenshinCapture/EyeLightPS.hlsl
```

## 发布

1. 修改文章或配置，提交到 `main`。建议先通过 Pull Request，让工作流完成构建检查。
2. 合并或推送到 `main` 后，仓库根目录的 [发布工作流](.github/workflows/pages.yml) 会构建并部署站点。也可以在 GitHub 的 Actions 页面手动运行该工作流。
3. 第一次启用时，在仓库 **Settings → Pages → Build and deployment → Source** 中选择 **GitHub Actions**。这一步需要仓库管理员操作。之后无需运行 `hexo deploy`，也无需更新 `master` 分支。

如果需要撤回一次发布，把相应改动在 `main` 中回退并推送，工作流会重新发布。生成目录 `hexo-blog/public/` 保持在 Git 忽略列表中。
