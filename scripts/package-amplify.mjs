// Packages the built site (dist/) and the bundled API (server-dist/index.mjs) for Amplify.
// The API is one self-contained file, so the adapter packages a small staging folder
// instead of tracing dependencies through the whole project.
//
//   npm run build && node scripts/package-amplify.mjs
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const stage = join(root, '.stage');
const out = join(root, '.amplify');

for (const need of ['dist/index.html', 'server-dist/index.mjs']) {
  if (!existsSync(join(root, need))) throw new Error(`${need} is missing: run npm run build first`);
}
rmSync(stage, { recursive: true, force: true });
rmSync(out, { recursive: true, force: true });
mkdirSync(stage);
cpSync(join(root, 'dist'), join(stage, 'dist'), { recursive: true });
cpSync(join(root, 'server-dist'), join(stage, 'server-dist'), { recursive: true });
writeFileSync(join(stage, 'package.json'), JSON.stringify({ name: 'in-my-hand-deploy', private: true, type: 'module' }, null, 2));

const cli = join(root, 'node_modules', '@aws-amplifygen3', 'adapter-nodejs', 'dist', 'bundle', 'cli.mjs');
const r = spawnSync(
  process.execPath,
  [cli, 'build', stage, '--entrypoint', 'server-dist/index.mjs', '--route', '/api', '--static-dir', 'dist', '--no-trace'],
  { stdio: 'inherit' },
);
if (r.status === 0) cpSync(join(stage, '.amplify'), out, { recursive: true });
rmSync(stage, { recursive: true, force: true });
process.exit(r.status ?? 1);
