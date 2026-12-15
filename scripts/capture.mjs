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
  await page.locator('main').screenshot({ path: join(docs, 'screens', name + '.png'), mask: [page.locator('input[readonly]')] });
};


await page.goto(`${base}/start?demo=1`);
await page.waitForURL('**/home', { timeout: 120_000 });
await page.getByRole('heading', { name: /Hello, Jean/ }).waitFor();
await page.waitForTimeout(800);
await main('home');

await page.goto(`${base}/write`);
await page.getByRole('button', { name: /13 October 1869/ }).click();
await page.getByRole('button', { name: 'Read my writing' }).click();
await page.getByRole('heading', { name: 'Is this what you wrote?' }).waitFor({ timeout: 90_000 });
await page.getByText(/Read on Amazon Bedrock/).waitFor();
await main('confirm-live');
// Use the published transcript, regardless of which alternatives were just returned.
await page.getByLabel('Line 1').fill('Catherine Metzger');
await page.getByLabel('Line 2').fill('13 Octobre 1869');
const choices = page.locator('.reading-choice button').filter({ hasText: /^Keep / });
for (let i=0;i<20 && await choices.count();i++) await choices.first().click();
await page.getByRole('button', { name: 'Write it in my hand' }).waitFor();
await page.getByRole('button', { name: 'Write it in my hand' }).click();
await page.getByRole('button', { name: 'Approve this card' }).waitFor();
await page.getByRole('button', { name: 'Approve this card' }).click();
await page.getByText(/Approved by Jean/).waitFor();
await page.evaluate(() => window.scrollTo(0, 0));
await main('card');
await page.getByRole('link', { name: 'Open the check page' }).click();
await page.getByText(/account approved/).waitFor();
await main('check');

await page.goto(`${base}/home`);
await page.getByRole('link', { name: /To Emma, on her 18th birthday/ }).click();
await page.getByText(/database withholds the message/).waitFor();
await page.locator('input[readonly]').evaluateAll(inputs=>inputs.forEach(input=>{ input.value='Opening link hidden'; }));
await main('sealed');

await page.selectOption('.who select', { label: 'Léa (daughter)' });
await page.getByRole('link', { name: 'To Tom' }).first().click();
await page.getByText(/Waiting for Jean/).waitFor();
await main('helper-draft');

await page.goto(`${base}/bank`);
await page.waitForLoadState('networkidle');
await main('bank-helper');

// Use npm run test:offline -- --screens for the no-account hero and Open Graph images.
await browser.close();
console.log('Screenshots saved.');
