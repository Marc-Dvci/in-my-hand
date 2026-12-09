// Renders the architecture diagram and captures the README screenshots and the Open Graph card
// from a deployed environment, at 2x.
//
//   PLAYWRIGHT_BROWSERS_PATH=<dir> node scripts/capture.mjs https://in-my-hand.amplify.app
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv[2] ?? 'https://in-my-hand.amplify.app';
const docs = join(root, 'docs');
mkdirSync(join(docs, 'screens'), { recursive: true });
const browser = await chromium.launch();

// Architecture diagram
{
  const page = await browser.newPage({ viewport: { width: 888, height: 800 }, deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(join(docs, 'architecture.html')).href);
  await page.locator('.wrap').screenshot({ path: join(docs, 'architecture.png') });
  await page.close();
}

const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
// The header stays at the top of the page in captures, so it never covers a page's title.
const main = async (name) => {
  await page.addStyleTag({ content: '.top{position:static!important}' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('main').screenshot({ path: join(docs, 'screens', `${name}.png`) });
};

await page.goto(base, { waitUntil: 'networkidle' });
await page.locator('.hero').screenshot({ path: join(docs, 'screens', 'landing.png') });

await page.goto(`${base}/start?demo=1`);
await page.waitForURL('**/home', { timeout: 120_000 });
await page.getByRole('heading', { name: /Hello, Jean/ }).waitFor();
await page.waitForTimeout(800);
await main('home');

await page.goto(`${base}/write`);
await page.getByRole('button', { name: /18 November 1877/ }).click();
await page.getByRole('button', { name: 'Read my writing' }).click();
await page.getByRole('heading', { name: 'Is this what you wrote?' }).waitFor({ timeout: 90_000 });
await main('confirm');
// The writer corrects what the readers got wrong: the card carries the words as written in 1877.
await page.getByLabel('Line 1').fill("J'ai changé mon écriture depuis quelques mois au point");
await page.getByLabel('Line 2').fill("qu'il m'est devenu très pénible d'écrire mes lettres. -");
await page.getByLabel('Who is it for?').fill('Emma');
await page.getByRole('button', { name: 'Write it in my hand' }).click();
await page.getByRole('button', { name: 'Approve this card' }).waitFor();
await page.getByRole('button', { name: 'Approve this card' }).click();
await page.getByText(/Approved by Jean/).waitFor();
await page.evaluate(() => window.scrollTo(0, 0));
await main('card');
const code = /card ([0-9a-f]{16})/.exec(await page.locator('main').innerText())[1];

await page.goto(`${base}/check/${code}`);
await page.getByText(/This card was written in/).waitFor();
await main('check');

await page.goto(`${base}/home`);
await page.getByRole('link', { name: /To Emma, on her 18th birthday/ }).click();
await page.getByText(/Nobody can read this card before then/).waitFor();
await main('sealed');

await page.selectOption('.who select', { label: 'Léa (daughter)' });
await page.getByRole('link', { name: 'To Tom' }).first().click();
await page.getByText(/Waiting for Jean/).waitFor();
await main('helper-draft');

await page.goto(`${base}/bank`);
await page.waitForLoadState('networkidle');
await main('bank-helper');

// Open Graph card: the hero, 1200 x 630
const og = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await og.goto(base, { waitUntil: 'networkidle' });
await og.addStyleTag({ content: '.top,.foot,section:not(.hero){display:none!important} main{padding:28px 0 0!important} .hero{padding:0!important} .hero p.small, .hero .row{display:none!important}' });
await og.screenshot({ path: join(root, 'public', 'og.png') });
await browser.close();
console.log('captured', code);
