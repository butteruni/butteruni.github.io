import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const copies = [
  {
    src: path.join(root, 'node_modules/three/examples/jsm/libs/basis'),
    dest: path.join(root, 'public/decoders/basis'),
  },
  {
    src: path.join(root, 'node_modules/three/examples/jsm/libs/draco/gltf'),
    dest: path.join(root, 'public/decoders/draco'),
  },
];

for (const { src, dest } of copies) {
  if (!fs.existsSync(src)) continue;
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
}
