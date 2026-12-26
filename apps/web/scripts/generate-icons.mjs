// Writes the PNG app icons from app/icon.svg (#3056). Run from apps/web after changing the SVG:
//   node scripts/generate-icons.mjs
// and commit the PNGs it writes.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(webRoot, 'app', 'icon.svg'));

const outputs = [
  ['public/icons/icon-192.png', 192],
  ['public/icons/icon-512.png', 512],
  ['app/apple-icon.png', 180],
];

for (const [path, size] of outputs) {
  await sharp(svg, { density: 72 * (size / 512) * 4 })
    .resize(size, size)
    .png()
    .toFile(join(webRoot, path));
  console.log(`wrote ${path} (${size}x${size})`);
}
