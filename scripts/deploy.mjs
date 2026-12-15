// Builds the site against one environment's backend, packages it with the API, and deploys
// the result to that environment as a prebuilt artifact (no build minutes on Amplify).
//
//   node scripts/deploy.mjs preview
//   node scripts/deploy.mjs production
import { execFileSync, execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.argv[2] ?? 'preview';
if (!['preview','production'].includes(env)) throw new Error('Expected preview or production');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const aws = process.env.AWS_CLI ?? 'aws';

const info = JSON.parse(
  execFileSync(aws, ['amplifygen3', 'backend', 'info', '--env', env, '--output', 'json'], { cwd: root, encoding: 'utf8', shell: false }),
);
const backend = { AMPLIFY_BACKEND_URL: info.BackendUrl, AMPLIFY_BACKEND_PUBLISHABLE_KEY: info.PublishableKey };
if (!info.BackendUrl || !info.PublishableKey) throw new Error('Amplify backend is missing');
console.log(`Building for ${env}: ${info.BackendUrl}`);
execSync('npm run build', { cwd: root, stdio: 'inherit', env: { ...process.env, ...backend } });
execFileSync(process.execPath, ['scripts/package-amplify.mjs'], { cwd: root, stdio: 'inherit' });
execFileSync(aws, ['amplifygen3', 'deploy', '--prebuilt', '--env', env], { cwd: root, stdio: 'inherit' });
