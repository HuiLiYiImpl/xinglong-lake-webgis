import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(import.meta.dirname, '..');
const formaDir = path.join(root, 'forma');
const outDir = path.join(root, 'public', 'models');
const previewDir = process.env.FORMA_PREVIEW_DIR || path.join(os.tmpdir(), 'xinglong-forma-previews');

const formaBin =
  process.env.FORMA_BIN ||
  (fs.existsSync('C:\\Users\\19254\\src\\forma\\target\\release\\forma.exe')
    ? 'C:\\Users\\19254\\src\\forma\\target\\release\\forma.exe'
    : 'forma');

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(previewDir, { recursive: true });

const filter = process.argv.slice(2);
const files = fs
  .readdirSync(formaDir)
  .filter((f) => f.endsWith('.forma'))
  .filter((f) => filter.length === 0 || filter.some((k) => f.includes(k)))
  .sort();

if (files.length === 0) {
  console.error('No .forma scripts found in', formaDir);
  process.exit(1);
}

let failed = false;
for (const file of files) {
  const name = file.replace(/\.forma$/, '');
  const srcPath = path.join(formaDir, file);
  const glbPath = path.join(outDir, `${name}.glb`);
  const pngPath = path.join(previewDir, `${name}.png`);
  const code = fs.readFileSync(srcPath, 'utf8').replace(/\r\n/g, '\n');

  const args = [
    'eval',
    '--strict',
    '--scene',
    '--out',
    glbPath,
    '--render',
    pngPath,
    '--view',
    'quad',
  ];

  const t0 = Date.now();
  const res = spawnSync(formaBin, args, {
    input: code,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const dt = Date.now() - t0;

  if (res.status !== 0) {
    console.error(`\n[FAIL] ${file} (exit ${res.status}, ${dt}ms)`);
    console.error(res.stdout);
    console.error(res.stderr);
    failed = true;
    continue;
  }

  const out = res.stdout;
  const badWT = /WT=(?!ok\b)/.test(out) || /NM=(?!0\b)/.test(out) || /\bB=(?!0\b)/.test(out);
  const glbSize = fs.existsSync(glbPath) ? fs.statSync(glbPath).size : 0;
  const firstLine = out.split(/\r?\n/)[0] || '';
  console.log(
    `[${badWT ? 'WARN' : 'OK'}] ${name.padEnd(20)} ${(glbSize / 1024).toFixed(1).padStart(7)} KB  ${String(dt).padStart(5)}ms  ${firstLine}`,
  );
  if (badWT) {
    console.error(out);
    failed = true;
  }
}

if (failed) process.exit(1);
console.log(`\nAll ${files.length} models built strictly watertight -> ${outDir}`);
console.log(`Previews saved -> ${previewDir}`);
