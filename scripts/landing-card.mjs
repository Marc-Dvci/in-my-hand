// Writes the landing page's example card from the page itself: opens the site, finds the 1897 letter's words, and
// saves the card it lays out. Run after changing the finder, the layout or the example text.
//
//   node scripts/landing-card.mjs http://localhost:5199
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
page.on('pageerror', (e) => console.error(e.message));
await page.goto(process.argv[2] ?? 'http://localhost:5173');
await page.getByRole('button', { name: /Find the letters/ }).click();
const status = page.getByText(/letters in \d+ words found in/);
await status.waitFor({ timeout: 120_000 });
const svg = await page.locator('svg.card-sheet').evaluate((el) => {
  const { width, height } = el.viewBox.baseVal;
  const by = new Map();
  for (const p of el.querySelectorAll('path')) by.set(p.getAttribute('fill'), (by.get(p.getAttribute('fill')) ?? '') + p.getAttribute('d').replace(/(\d+\.\d\d)\d+/g, '$1'));
  const paths = [...by].map(([fill, d]) => `<path fill="${fill}" d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><title>${el.getAttribute('aria-label')}</title><rect width="${width}" height="${height}" fill="#fff"/>${paths}</svg>\n`;
});
writeFileSync('public/samples/tuskegee-card.svg', svg);
console.log(await status.textContent(), `${Math.round(svg.length / 1024)} kB`);
await browser.close();
