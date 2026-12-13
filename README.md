# Butteruni Personal Site

基于 **Astro 5 + Three.js（WebGPU / WebGL 2 自动降级）+ KaTeX + MDX** 构建的个人技术站与实时 3D 模型展厅，托管于 GitHub Pages，大体积 3D 模型与贴图外置在 Google Cloud Storage（GCS）。

## 本地开发

```bash
npm install
npm run dev      # 启动开发服务器 http://localhost:4321
npm run build    # 类型检查 + 静态站点构建（输出 dist/）
npm run preview  # 预览构建产物
```

## 目录说明

- `src/content/posts/`：技术博客与渲染分析文章（支持 `.md` / `.mdx` 与 LaTeX 数学公式）。
- `src/content/models/`：3D 模型展品元数据与说明，自动生成 `/models/` 展厅与 `/models/<id>/` 全屏检视页。
- `src/components/viewer/`：Three.js 渲染引擎（WebGPU 优先自动降级 WebGL 2、支持 Meshopt / Draco / KTX2、线框/法线/白模调试、本地 `.glb` 拖放预览）。
- `public/images/` & `public/scene-capture-comparison/`：博客静态配图与抓帧对比资源。
- `assets-raw/` & `assets-dist/`（已 gitignore）：本地 3D 资产原始文件与压缩输出目录，严禁提交到 Git。

## 在文章里嵌入 3D 模型

将文章后缀改为 `.mdx`，引入 `<ModelViewer />` 即可（滚入可视区后才按需加载 Three.js）：

```mdx
import ModelViewer from '../../components/viewer/ModelViewer.astro';

<ModelViewer src="characters/hero.glb" title="角色模型检视" height="480px" />
```

## 3D 模型压缩与 GCS 上传（配合 Google AI Pro 每月 \$10 赠金）

1. 在 GCP Console 创建存储桶（建议 `asia-east1` 或 `us-west1`），设好 **\$8 预算告警**，并对 `allUsers` 授予 `Storage Object Viewer`。
2. 配置跨域（项目已自带 `gcs-cors.json`）：
   ```bash
   gcloud storage buckets update gs://<你的桶名> --cors-file=gcs-cors.json
   ```
3. 将导出的 `.glb` 放入本地 `assets-raw/`，一键压缩并上传：
   ```bash
   npm run assets:optimize              # 默认 Meshopt + WebP（加 -- --ktx2 启用 KTX2）
   npm run assets:upload-gcs <你的桶名>  # 自动附带 1 年 immutable 缓存头
   ```
4. 配置资产根地址（本地写入 `.env`，线上写入 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables**）：
   ```env
   PUBLIC_ASSET_BASE_URL=https://storage.googleapis.com/<你的桶名>
   ```
   *(未来若切换 Cloudflare R2，仅需修改此环境变量即可，代码无需改动。)*
