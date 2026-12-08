// Builds the site against one environment's backend, packages it with the API, and deploys
// the result to that environment as a prebuilt artifact (no build minutes on Amplify).
//
//   node scripts/deploy.mjs preview
//   node scripts/deploy.mjs production
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.argv[2] ?? 'preview';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const aws = process.env.AWS_CLI ?? 'aws';
const run = (cmd, args, extraEnv = {}) =>
  execFileSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...extraEnv } });

const info = JSON.parse(
  execFileSync(aws, ['amplifygen3', 'backend', 'info', '--env', env, '--output', 'json'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' }),
);
const backend = { AMPLIFY_BACKEND_URL: info.BackendUrl, AMPLIFY_BACKEND_PUBLISHABLE_KEY: info.PublishableKey };
console.log(`Building for ${env}: ${info.BackendUrl}`);
run('npm', ['run', 'build'], backend);
run('node', ['scripts/package-amplify.mjs']);
run(aws, ['amplifygen3', 'deploy', '--prebuilt', '--env', env]);
