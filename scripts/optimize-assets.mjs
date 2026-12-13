import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const rawDir = path.join(root, 'assets-raw');
const distDir = path.join(root, 'assets-dist');

const useKtx2 = process.argv.includes('--ktx2');
const textureFormat = useKtx2 ? 'ktx2' : 'webp';

function walk(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walk(full));
    } else if (/\.(glb|gltf)$/i.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function fmtMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

if (!fs.existsSync(rawDir)) {
  fs.mkdirSync(rawDir, { recursive: true });
  console.log(`已创建 ${rawDir}，请将原始 .glb / .gltf 模型放入该目录后重新运行。`);
  process.exit(0);
}

const files = walk(rawDir);
if (files.length === 0) {
  console.log(`在 ${rawDir} 中未找到 .glb / .gltf 文件。`);
  process.exit(0);
}

console.log(`发现 ${files.length} 个模型，压缩模式: Meshopt + ${textureFormat.toUpperCase()}`);
if (useKtx2) {
  console.log('提示：--ktx2 模式需要本机已安装 KTX-Software (toktx) 并在 PATH 中。');
}

for (const src of files) {
  const rel = path.relative(rawDir, src).replace(/\.gltf$/i, '.glb');
  const dst = path.join(distDir, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });

  const args = [
    '--yes',
    '@gltf-transform/cli',
    'optimize',
    src,
    dst,
    '--compress',
    'meshopt',
    '--texture-compress',
    textureFormat,
    '--texture-size',
    '2048',
  ];

  console.log(`\n→ 优化 ${rel}`);
  const res = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', args, {
    stdio: 'inherit',
  });

  if (res.status !== 0) {
    console.error(`压缩失败: ${rel}`);
    process.exit(res.status ?? 1);
  }

  const before = fs.statSync(src).size;
  const after = fs.statSync(dst).size;
  const saved = ((1 - after / Math.max(before, 1)) * 100).toFixed(1);
  console.log(`✓ 完成: ${fmtMB(before)} -> ${fmtMB(after)} (减少 ${saved}%)`);
}

console.log(`\n全部优化输出至 ${distDir}，接下来可运行 npm run assets:upload-gcs 上传至 GCS。`);
