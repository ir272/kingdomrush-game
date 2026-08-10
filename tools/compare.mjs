#!/usr/bin/env node
/**
 * Blind A/B comparison sheet builder.
 *
 * Pairs one of our captures against a real Kingdom Rush reference screenshot,
 * randomises which side each lands on, and writes the answer key to a separate
 * file the grading agent is never given. The critic reports LEFT or RIGHT; the
 * orchestrator unblinds afterwards. Without this the grade is worthless — an
 * agent that knows which panel is ours will flatter it.
 *
 *   node tools/compare.mjs --ours=shots/battle.png --ref=reference/kr-03.jpg \
 *        --out=compare/battle.png --key=compare/.keys/battle.json --seed=battle-01
 *
 * Unblind a graded sheet:
 *   node tools/compare.mjs --unblind=compare/.keys/battle.json --verdict=LEFT
 */
import sharp from 'sharp';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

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

/** Deterministic coin flip from a string seed — reproducible, unguessable-ish. */
function seededFlip(seed) {
  const h = createHash('sha256').update(String(seed)).digest();
  return (h[0] & 1) === 1;
}

const PANEL_H = 900;
const GUTTER = 18;
const BG = { r: 14, g: 13, b: 20, alpha: 1 };

/** Scale to a common height and centre-crop to a shared aspect so neither image
 *  wins on framing alone. */
async function normalize(file, targetH, targetAspect) {
  const img = sharp(path.resolve(ROOT, file), { failOn: 'none' });
  const meta = await img.metadata();
  const targetW = Math.round(targetH * targetAspect);
  return img
    .resize(targetW, targetH, { fit: 'cover', position: 'centre', kernel: 'lanczos3' })
    .toColourspace('srgb')
    .png()
    .toBuffer()
    .then((buf) => ({ buf, w: targetW, h: targetH, src: meta }));
}

function labelSVG(w, h, leftText, rightText) {
  const half = (w - GUTTER) / 2;
  const badge = (x, text) => `
    <g>
      <rect x="${x + 18}" y="18" rx="8" ry="8" width="104" height="40" fill="#0b0a12" opacity="0.86"/>
      <rect x="${x + 18}" y="18" rx="8" ry="8" width="104" height="40" fill="none" stroke="#c9a227" stroke-width="2"/>
      <text x="${x + 70}" y="45" font-family="Georgia,serif" font-size="21" font-weight="bold"
            fill="#f0e3bb" text-anchor="middle" letter-spacing="2">${text}</text>
    </g>`;
  return Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
    ${badge(0, leftText)}
    ${badge(half + GUTTER, rightText)}
  </svg>`);
}

async function buildSheet() {
  const ours = args.ours;
  const ref = args.ref;
  if (!ours || !ref) throw new Error('need --ours and --ref');

  const outPath = path.resolve(ROOT, args.out || 'compare/sheet.png');
  const keyPath = path.resolve(ROOT, args.key || outPath.replace(/([^/]+)$/, '.keys/$1.json'));
  const seed = args.seed || path.basename(outPath);

  // Match the reference's aspect so our frame isn't letterboxed against it.
  const refMeta = await sharp(path.resolve(ROOT, ref)).metadata();
  const aspect = args.aspect ? +args.aspect : (refMeta.width / refMeta.height);

  const oursLeft = seededFlip(seed);
  const [A, B] = await Promise.all([
    normalize(oursLeft ? ours : ref, PANEL_H, aspect),
    normalize(oursLeft ? ref : ours, PANEL_H, aspect),
  ]);

  const W = A.w + GUTTER + B.w;
  const H = PANEL_H;

  const sheet = await sharp({ create: { width: W, height: H, channels: 4, background: BG } })
    .composite([
      { input: A.buf, left: 0, top: 0 },
      { input: B.buf, left: A.w + GUTTER, top: 0 },
      { input: labelSVG(W, H, 'LEFT', 'RIGHT'), left: 0, top: 0 },
    ])
    .png({ compressionLevel: 6 })
    .toBuffer();

  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, sheet);

  await mkdir(path.dirname(keyPath), { recursive: true });
  await writeFile(keyPath, JSON.stringify({
    sheet: path.relative(ROOT, outPath),
    seed,
    LEFT: oursLeft ? 'OURS' : 'KINGDOM_RUSH',
    RIGHT: oursLeft ? 'KINGDOM_RUSH' : 'OURS',
    ours: path.relative(ROOT, path.resolve(ROOT, ours)),
    ref: path.relative(ROOT, path.resolve(ROOT, ref)),
  }, null, 2));

  console.log(JSON.stringify({ sheet: path.relative(ROOT, outPath), width: W, height: H }));
}

async function unblind() {
  const key = JSON.parse(await readFile(path.resolve(ROOT, args.unblind), 'utf8'));
  const verdict = String(args.verdict || '').toUpperCase();
  const chose = key[verdict];
  if (!chose) throw new Error(`--verdict must be LEFT or RIGHT, got "${args.verdict}"`);
  console.log(JSON.stringify({
    sheet: key.sheet,
    verdict,
    picked: chose,
    oursWon: chose === 'OURS',
    ref: key.ref,
  }, null, 2));
}

(args.unblind ? unblind() : buildSheet()).catch((e) => { console.error('✗', e.message); process.exit(1); });
