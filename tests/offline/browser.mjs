// npm run test:offline. Add -- --screens to refresh screenshots from these fixtures.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync } from 'node:fs';
import { markDoubts } from '../../server/reading.ts';
import { PRIMARY, CHECKER } from '../../evaluation/reading-benchmark.ts';
import { expect } from '@playwright/test';
// In-memory fixture. All requests are intercepted. No server, credentials or account writes.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const dir = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(join(dir, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');
const fixture = `
  import { linesFromTyped, layoutCard } from '../core';
  import { sampleBank } from './samples';
  import hand from '../../public/hands/uji-w11.json';
  const owner = { owner_id:'demo',display_name:'Jean',signature_words:['Jean'],joined:false };
  const rows = hand.glyphs.map((g,i)=>({...g,id:i+1,source:'sample',source_note:hand.credit,ink_length:g.inkLength}));
  const card = {code:'test-card',owner_name:'Jean',approved_at:'2026-12-09',recipient:'Léa',
    real_share:1,render:layoutCard(linesFromTyped('Love, Dad'),sampleBank(hand),{})};
  card.check_code = 'test-check';
  card.ink_mm = card.render.inkMm;
  const db = {
    auth:{getSession:async()=>({data:{session:{user:{id:'demo'},access_token:'fixture'}}})},
    rpc:async(name, args)=>({data:name==='open_card' && args.p_code === card.code ? [card] : name==='check_card'?[{code:'test-check',owner_name:'Jean',status:'approved',real_share:1,ink_mm:card.ink_mm,approved_at:card.approved_at}]:[]}),
    from:(table)=>{
      const q = {insert(items){if(table==='glyphs')rows.push(...items.map((g,i)=>({...g,id:rows.length+1+i})));return q;},select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,range:()=>q,maybeSingle:()=>q,
        then(resolve){
          const fail=location.search==='?fail' && !window.recovered;
          if(fail) document.documentElement.dataset.fixture='failed';
          resolve(fail?{error:{message:'Failed to fetch'}}:{data:table==='hands'?owner:table==='glyphs'?rows:[]});
        }};
      return q;
    }
  };
  export const backend=()=>db, backendConfigured=true, accessToken=async()=>'fixture', explain=e=>e.message;
`;
const {outputFiles} = await build({
  absWorkingDir:dir,entryPoints:['src/main.tsx'],bundle:true,jsx:'automatic',write:false,
  outdir:'virtual',format:'esm',define:{'process.env.NODE_ENV':'"production"'},
  loader:{'.woff2':'dataurl','.woff':'dataurl'},
  plugins:[{name:'fixture',setup(ctx){ctx.onLoad({filter:/[\\/]lib[\\/]backend\.ts$/},()=>({
    contents:fixture,loader:'ts',resolveDir:join(dir,'src','lib')
  }));}}]
});
// The letter finder runs in a worker, bundled on its own.
const worker = (await build({absWorkingDir:dir,entryPoints:['src/lib/liftWorker.ts'],bundle:true,format:'esm',write:false})).outputFiles[0].text;
const screens = process.argv.includes('--screens');
const out = 'test-results/offline';
mkdirSync(out, { recursive:true });
const saved = readdirSync('evaluation/results').find(f=>f.includes('+') && f.includes('2026-12-08'));
const runs = JSON.parse(readFileSync('evaluation/results/' + saved,'utf8')).rows;
const reading = model => runs.find(r=>r.model===model && r.file==='metzger.png' && r.rep===1).reading;
const replay = markDoubts(reading(PRIMARY), reading(CHECKER));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  page.setDefaultTimeout(5000);
  const errors = [], requests = [];
  page.on('pageerror', e=>{ errors.push(e);console.error(e.message); });
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{ if(window.deny)throw Error('denied');window.copied=t; }}}));
  await page.addInitScript(()=>{
    if(!/^\/(card\/|check\/|$)/.test(location.pathname)){
      const ids=['Jean (owner)','Léa (daughter)','Paul (son)'].map((name,i)=>({name,key:'fixture'+i,userId:'demo',demo:true}));
      localStorage.setItem('imh:identities',JSON.stringify(ids));
    }
  });
  const media = new Map(['/hands/uji-w02.json','/hands/index.json','/hands/uji-w11.json','/samples/charcot-1884-fig30.png','/samples/charcot-1879-metzger.png','/samples/tuskegee-1897.jpg','/samples/tuskegee-card.svg']
    .map(p=>[p,readFileSync(join(dir,'public',p))]));
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url()), p=url.pathname;
    if (url.hostname!=='audit.test') return r.abort();
    if(p==='/main.js'||p==='/main.css')return r.fulfill({contentType:p.endsWith('js')?'application/javascript':'text/css',
      body:outputFiles.find(f=>f.path.endsWith(p.slice(1))).text});
    if(p==='/liftWorker.ts')return r.fulfill({contentType:'application/javascript',body:worker});
    if(media.has(p))return r.fulfill({body:media.get(p),contentType:p.endsWith('json')?'application/json':p.endsWith('svg')?'image/svg+xml':p.endsWith('jpg')?'image/jpeg':'image/png'});
    if(p==='/api/read'){
      requests.push(r.request().postDataJSON().image);
      if(page.url().includes('metzger'))return r.fulfill({json:{...replay,checked:true,ms:3508}});
      return r.fulfill({status:503,json:{message:'Reading unavailable'}});
    }
    if(r.request().isNavigationRequest())return r.fulfill({contentType:'text/html; charset=utf-8',body:readFileSync(join(dir,'index.html'),'utf8')
      .replace('</head>','<link rel="stylesheet" href="/main.css"></head>').replace('/src/main.tsx','/main.js')});
    return r.abort();
  });
  const go=async path=>{await page.goto('https://audit.test'+path);await page.evaluate(()=>document.fonts.ready)};
  const box=async loc=>loc.evaluate(el=>{const b=el.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(Math.round)});
  const btn=name=>page.getByRole('button',{name});
  const width=()=>page.evaluate(()=>document.documentElement.scrollWidth);

  const shot = async label=>page.screenshot({path:out+'/'+label+'.png'});
  const draw = async (target) => {
    await target.scrollIntoViewIfNeeded();
    const [x,y,w,h]=await box(target);
    await page.mouse.move(x+w/2-35,y+h/2+15);
    await page.mouse.down();
    for(const [dx,dy] of [[-25,12],[-12,6],[1,-1],[13,-10],[18,-18],[18,-25],[14,-30],[6,-31],[-3,-27],[-14,-16],[-20,-2],[-21,12],[-18,23],[-12,30],[-5,33],[5,33],[17,28],[30,18],[38,11]]) {
      await page.mouse.move(x+w/2+dx,y+h/2+dy);
    }
    await page.mouse.up();
  };
  for (const w of [320,390,1280]) {
    await page.setViewportSize({width:w,height:844});
    await go('/');
    const example=page.locator('img.card-sheet');
    await example.scrollIntoViewIfNeeded();
    assert(await example.evaluate(el=>el.complete && el.naturalWidth>0),'the example card loads');
    assert.equal(await width(),w);
    await shot('landing-'+w);
  }
  // The whole 1897 letter, found in the browser, and a card typed in its hand.
  await btn(/Find the letters/).click();
  const status=page.getByText(/letters in \d+ words found in/);
  await expect(status).toBeVisible({timeout:60000});
  const [,foundLetters,foundWords]=/(\d+) letters in (\d+) words/.exec(await status.textContent());
  assert(+foundLetters>600 && +foundWords>150,`found ${foundLetters} letters, ${foundWords} words`);
  await page.getByLabel('Write something new').fill('Thank you for your letter');
  await expect(page.locator('svg.card-sheet')).toHaveAttribute('aria-label','Thank you for your letter');
  await page.getByLabel(/Show where each piece comes from/).check();
  await expect(page.locator('svg.sources rect').nth(4)).toBeAttached({timeout:15000});
  assert.equal(await width(),1280);
  await shot('landing-found');
  await page.setViewportSize({width:390,height:844});
  await go('/write');
  const sample=btn(/18 November 1877/);
  await sample.waitFor();
  assert((await box(page.locator('.top')))[3] < 135);
  await sample.click();
  const read=btn('Read my writing');
  await expect(read).toBeInViewport();
  await shot('selected');
  await read.click();
  await expect(page.locator('.confirm-line img')).toHaveCount(2);
  await page.getByLabel('Line 1').fill('Keep this');
  await btn('Try reading again').click();
  await expect(btn('Try reading again')).toBeEnabled();
  await expect(page.getByLabel('Line 1')).toHaveValue('Keep this');
  await go('/write');
  await draw(page.locator('canvas'));
  await read.click();
  await btn('Back').click();
  await read.click();
  await expect(btn('Try reading again')).toBeVisible();
  assert.equal(requests.length,4,requests.map(i=>i.length).join(','));
  assert.equal(requests[2],requests[3]);
  await go('/write');
  await page.getByLabel('Type the card').fill('Dear Sam, see you ~Monday~ Sunday.');
  await btn('Use what I typed').click();
  const crossed=page.locator('.word-chips button.crossed');
  assert((await box(page.getByLabel('Line 1')))[2]>=340);
  assert((await box(crossed))[3]>=48);
  await page.getByLabel('Line 1').fill('Dear Sam, I see you Monday Sunday.');
  await expect(crossed).toHaveText('Monday');
  await page.getByLabel('Line 1').fill('très');
  await btn('Write it in my hand').click();
  await expect(btn('Approve this card')).toBeDisabled();
  await draw(page.getByLabel('Draw è'));
  await btn(/Save “è”/).click();
  await expect(btn('Approve this card')).toBeEnabled();
  await expect(page.locator('.ink-details')).toContainText('Captured');
  await expect(page.locator('.ink-details')).toContainText('Sample');
  await go('/write?sample=charcot-1879-metzger');
  await expect(read).toBeInViewport();
  await read.click();
  await expect(btn('Use 1869')).toBeVisible();
  await expect(btn('Write it in my hand')).toBeDisabled();
  assert.equal(await width(),390);
  await shot('review');
  if(screens){
    await page.setViewportSize({width:1280,height:920});
    await page.addStyleTag({content:'.top{position:static}'});
    await page.locator('main').screenshot({path:'docs/screens/confirm.png'});
  }
  await btn('Use 1869').click();
  await btn('Keep Octobre').click();
  await page.getByLabel('Line 1').fill('Catherine Metzger');
  await expect(page.getByLabel('Line 2')).toHaveValue('13 Octobre 1869');
  await btn('Write it in my hand').click();
  await expect(btn('Approve this card')).toBeEnabled();
  await expect(page.locator('.ink-details')).toHaveText('Sample 100% · UJI-W11');
  if(screens)await page.locator('main').screenshot({path:'docs/screens/preview.png'});
  await page.evaluate(()=>localStorage.clear());
  await go('/card/test-card');
  await expect(page.getByText('Open the check page')).toHaveAttribute('href','/check/test-check');
  const grab = async (label) => {
    const [download] = await Promise.all([page.waitForEvent('download'),btn(label).click()]);
    assert(!download.suggestedFilename().includes('test-card'));
    return readFileSync(await download.path(),'latin1');
  };
  const pdf = await grab('Download PDF');
  assert(pdf.startsWith('%PDF'));
  const boxMm = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/.exec(pdf);
  assert(boxMm && Math.abs(+boxMm[1]*25.4/72-148)<0.02 && Math.abs(+boxMm[2]*25.4/72-105)<0.02);
  const svg = await grab(/Pen plotter/);
  assert(svg.includes('width="148mm" height="105mm"') && svg.includes('<path'));
  for(const [action,path] of [['Copy the link to send','/card/test-card'],['Copy the check link','/check/test-check']]){
    await btn(action).click();
    assert.equal(await page.evaluate(()=>window.copied),'https://audit.test'+path);
  }
  await page.evaluate(()=>{window.deny=true});
  await btn('Copy the check link').click();
  await expect(page.getByLabel('Copy this link manually')).toHaveValue('https://audit.test/check/test-check');
  await go('/check/test-card');
  await expect(page).toHaveURL('https://audit.test/check/test-check');
  await expect(page.locator('main')).not.toContainText('Love, Dad');
  await expect(page.locator('main')).toContainText('account approved');
  await go('/card/test-check');
  await expect(page.getByText('This card is not open')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  for(const path of ['/home','/write','/bank','/family','/practice']){
    await go(path+'?fail');
    await expect(btn('Try again')).toBeVisible();
    await page.evaluate(()=>{window.recovered=true;});
    await btn('Try again').click();
    await expect(page.locator('main h1')).toBeVisible();
    assert.equal(await width(),390,path+' overflows');
  }
  assert.deepEqual(errors,[]);
  console.log('Offline Chromium checks passed. No external requests.');
} finally { await browser.close(); }
