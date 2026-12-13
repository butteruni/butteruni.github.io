import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'assets-dist');

function readEnvBucket() {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) return '';
  const match = fs.readFileSync(envPath, 'utf8').match(/^GCS_BUCKET=(.+)$/m);
  return match ? match[1].trim() : '';
}

const bucket = process.argv[2] || process.env.GCS_BUCKET || readEnvBucket();
if (!bucket) {
  console.error('请指定 GCS 桶名，例如：');
  console.error('  node scripts/upload-gcs.mjs butteruni-3d-assets');
  console.error('  或设置环境变量 GCS_BUCKET=butteruni-3d-assets');
  process.exit(1);
}

if (!fs.existsSync(distDir)) {
  console.error(`未找到 ${distDir}，请先运行 npm run assets:optimize`);
  process.exit(1);
}

const cleanBucket = bucket.replace(/^gs:\/\//, '').replace(/\/+$/, '');
const target = `gs://${cleanBucket}/`;

console.log(`正在将 ${distDir} 同步上传至 ${target} (带 1 年 immutable 强缓存)...`);
const winGcloudCandidates = [
  'C:\\Program Files (x86)\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd',
  'C:\\Program Files\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd'),
];
const foundWin =
  process.platform === 'win32' ? winGcloudCandidates.find((p) => fs.existsSync(p)) : undefined;
const env = { ...process.env };
if (foundWin) {
  env.PATH = `${path.dirname(foundWin)};${env.PATH || ''}`;
}
const args = [
  'storage',
  'rsync',
  '-r',
  distDir,
  target,
  '--cache-control=public,max-age=31536000,immutable',
];
const res = spawnSync(process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud', args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env,
});

if (res.status !== 0) {
  process.exit(res.status ?? 1);
}

console.log(`\n上传完成！请确认在 .env 与 GitHub Repository Variables 中设置:`);
console.log(`PUBLIC_ASSET_BASE_URL=https://storage.googleapis.com/${cleanBucket}`);
