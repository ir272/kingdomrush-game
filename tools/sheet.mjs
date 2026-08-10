#!/usr/bin/env node
/**
 * Contact-sheet builder.
 *
 * Tiles many captures into one labelled image so a critic can grade a whole
 * lane in a single look instead of Reading a dozen PNGs. Also used to put our
 * frames next to a strip of real Kingdom Rush references for gestalt comparison.
 *
 *   node tools/sheet.mjs --dir=shots/round1-world --out=compare/world-r1-sheet.png
 *   node tools/sheet.mjs --files=a.png,b.png --out=x.png --cols=2 --title="Towers"
 */
import sharp from 'sharp';
import { readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const out = {};
  for (const a of argv.slice(2)) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]] = m[2] === undefined ? true : m[2];
  }
  return out;
}
const args = parseArgs(process.argv);

const CELL_W = +(args.cellWidth || 640);
const PAD = 12;
const LABEL_H = 30;
const BG = { r: 12, g: 11, b: 17, alpha: 1 };

async function main() {
  let files = [];
  if (args.files) {
    files = args.files.split(',').map((f) => path.resolve(ROOT, f.trim()));
  } else if (args.dir) {
    const dir = path.resolve(ROOT, args.dir);
    const names = (await readdir(dir))
      .filter((f) => /\.(png|jpe?g)$/i.test(f) && !f.startsWith('_'))
      .sort();
    files = names.map((n) => path.join(dir, n));
  } else {
    throw new Error('need --dir or --files');
  }
  if (!files.length) throw new Error('no images found');

  const cols = +(args.cols || Math.min(3, files.length));
  const rows = Math.ceil(files.length / cols);

  const cells = [];
  for (const f of files) {
    const img = sharp(f, { failOn: 'none' });
    const meta = await img.metadata();
    const h = Math.round(CELL_W * (meta.height / meta.width));
    const buf = await img.resize(CELL_W, h, { kernel: 'lanczos3' }).png().toBuffer();
    cells.push({ buf, w: CELL_W, h, name: path.basename(f).replace(/\.[^.]+$/, '') });
  }

  const cellH = Math.max(...cells.map((c) => c.h));
  const W = cols * CELL_W + (cols + 1) * PAD;
  const H = rows * (cellH + LABEL_H) + (rows + 1) * PAD;

  const composites = [];
  const labels = [];
  cells.forEach((c, i) => {
    const cx = i % cols, cy = Math.floor(i / cols);
    const x = PAD + cx * (CELL_W + PAD);
    const y = PAD + cy * (cellH + LABEL_H + PAD);
    composites.push({ input: c.buf, left: x, top: y });
    labels.push(`<text x="${x + 4}" y="${y + c.h + 21}" font-family="Georgia,serif" font-size="16"
       fill="#e8d9a8">${c.name}</text>`);
  });

  const svg = Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${labels.join('')}</svg>`,
  );

  const outPath = path.resolve(ROOT, args.out || 'compare/sheet.png');
  await mkdir(path.dirname(outPath), { recursive: true });
  const buf = await sharp({ create: { width: W, height: H, channels: 4, background: BG } })
    .composite([...composites, { input: svg, left: 0, top: 0 }])
    .png({ compressionLevel: 6 })
    .toBuffer();
  await writeFile(outPath, buf);

  console.log(JSON.stringify({ sheet: path.relative(ROOT, outPath), tiles: cells.length, width: W, height: H }));
}

main().catch((e) => { console.error('✗', e.message); process.exit(1); });
