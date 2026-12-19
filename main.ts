// Emberwing Canyon Run hand-in program.
// Copies the static game and its screenshots to the output directory and
// writes the dossier summary with the vendored make.fun library.
// Node standard library only; MAKEFUN_OUTPUT_DIR overrides /output locally.

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const root = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.env.MAKEFUN_OUTPUT_DIR || '/output');

mkdirSync(out, { recursive: true });
for (const piece of ['game', 'screenshots', 'dossier.json']) {
  const target = join(out, piece);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
}
for (const piece of ['game', 'screenshots']) {
  cpSync(join(root, piece), join(out, piece), { recursive: true });
}

const dossier = buildDossier(out, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
});
writeFileSync(join(out, 'dossier.json'), dossier);
console.log(`Emberwing handed in: dossier.json is ${dossier.length} bytes in ${out}`);
