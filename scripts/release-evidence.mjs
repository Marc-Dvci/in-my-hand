// Run from the project root after a rollout. The transcript only includes allowlisted fields.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const skill = process.env.AMPLIFY_SKILL_DIR ?? join(homedir(), '.claude/skills/aws-amplify');
const aws = (...args) => JSON.parse(execFileSync(process.env.AWS_CLI ?? 'aws', [...args,'--output','json'], {encoding:'utf8'}));
const names = aws('agent-toolkit','list-installed-skills','--query','skills[].name');
if (!names.includes('aws-amplify')) throw new Error('AWS Amplify skill unavailable');
const version = JSON.parse(readFileSync(join(skill,'.aws-skill-metadata'),'utf8')).version;
const lines = ['AWS Agent Toolkit  /  In My Hand',new Date().toISOString(),'',
  'aws agent-toolkit list-installed-skills --query "skills[].name"', ...names.map((n) => '  ' + n),
  '','The skill on disk: ' + skill.replace(homedir(), '~').replace(/\\/g, '/') + '  (version ' + version + ')',
  '  Gen 3 references used for this release'];
for (const name of ['backend-migrations-applied','backend-auth-grants-rls','deployment-deploy']) {
  const title = readFileSync(join(skill,'references',name+'.md'),'utf8').split(/\r?\n/)[0];
  lines.push('    references/'+name+'.md   '+title.replace(/^#+ /,''));
}
for (const env of ['preview','production']) {
  const state = aws('amplifygen3','migration','list','--env',env);
  if(state.app !== 'in-my-hand' || state.backendStatus!=='READY' || state.pending.length || state.latestMigration.status!=='SUCCEEDED') throw new Error('Unverified '+env);
  lines.push('','aws amplifygen3 migration list --env '+env,
    '  '+state.app+'   '+state.backendStatus+'   '+state.applied.length+' applied   '+state.pending.length+' pending',
    ...state.migrations.slice(-3).map(m=>'  '+m.id+'    '+m.applied_by+'    '+m.applied));
}
const log=lines.join('\n');
writeFileSync('docs/release-evidence.txt',log+'\n');
console.log(log);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport:{width:1140,height:800}});
  await page.setContent('<style>body{margin:0}pre{padding:42px;margin:0;font:19px/1.5 monospace;background:#101d39;color:#eef3ff;white-space:pre-wrap;overflow-wrap:anywhere}pre::first-line{font:bold 26px/1.7 sans-serif;color:#f8bf79}</style><pre></pre>');
  await page.locator('pre').evaluate((p,t)=>{p.textContent=t;},log);
  await page.locator('pre').screenshot({path:'docs/screens/release-evidence.png'});
} finally { await browser.close(); }
