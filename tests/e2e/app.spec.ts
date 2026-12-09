import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function noSeriousA11yIssues(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
}

async function demoFamily(page: Page) {
  await page.goto('/start?demo=1');
  await page.waitForURL('**/home', { timeout: 120_000 });
  await expect(page.getByRole('heading', { name: 'Hello, Jean' })).toBeVisible();
}

test('the landing page shows a card written from real strokes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'In My Hand', level: 1 })).toBeVisible();
  await expect(page.getByText(/100% of the ink is their own strokes/)).toBeVisible();
  await noSeriousA11yIssues(page);
});

test('a demo family has an approved card, a sealed card and a draft waiting for the owner', async ({ page }) => {
  await demoFamily(page);
  await expect(page.getByText('Waiting for approval').first()).toBeVisible();
  await expect(page.getByText(/Sealed until 14 March 2034/)).toBeVisible();
  await noSeriousA11yIssues(page);

  await page.getByRole('link', { name: 'To Léa' }).click();
  await expect(page.getByText(/Approved by Jean/)).toBeVisible();
  await expect(page.getByRole('img', { name: /approved card in Jean's hand/ })).toBeVisible();
  await noSeriousA11yIssues(page);

  await page.getByRole('link', { name: 'Open the check page' }).click();
  await expect(page.getByText(/This card was written in Jean's hand and approved by Jean/)).toBeVisible();
  await expect(page.getByText(/never shows the words/)).toBeVisible();
  await noSeriousA11yIssues(page);

  // The check link has its own code: it never opens the card.
  const checkCode = /\/check\/([0-9a-f]{16})/.exec(page.url())![1];
  await page.goto(`/card/${checkCode}`);
  await expect(page.getByText(/This is the link that checks Jean's card/)).toBeVisible();
  await expect(page.locator('svg.card-sheet')).toHaveCount(0);
});

test('the owner sees no words of a card sealed for later', async ({ page }) => {
  await demoFamily(page);
  await page.getByRole('link', { name: /To Emma/ }).click();
  await expect(page.getByText(/Nobody can read this card before then/)).toBeVisible();
  await expect(page.locator('svg.card-sheet')).toHaveCount(0);
});

test('only the owner puts ink on a draft from the family', async ({ page }) => {
  await demoFamily(page);
  await page.selectOption('.who select', { label: 'Léa (daughter)' });
  await page.getByRole('link', { name: 'To Tom' }).first().click();
  await expect(page.getByText(/Only Jean's own session can read Jean's letters/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Write it in my hand' })).toHaveCount(0);

  await page.selectOption('.who select', { label: 'Jean (owner)' });
  await page.getByRole('link', { name: 'To Tom' }).first().click();
  await page.getByRole('button', { name: 'Write it in my hand' }).click();
  await page.getByRole('button', { name: 'Approve this card' }).click();
  await expect(page.getByText(/Approved by Jean/)).toBeVisible();
});

test('a typed card is written, approved and opened by anyone with its link', async ({ page, browser }) => {
  await demoFamily(page);
  await page.goto('/write');
  await page.getByLabel('Type the card').fill('Dear Sam,\nSee you on ~Monday~ Sunday.\n\nGrandpa');
  await page.getByRole('button', { name: 'Use what I typed' }).click();
  await page.getByLabel('Who is it for?').fill('Sam');
  await page.getByRole('button', { name: 'Write it in my hand' }).click();
  await expect(page.getByText(/of the ink is their own strokes/)).toBeVisible();
  await page.getByRole('button', { name: 'Approve this card' }).click();
  await expect(page.getByText(/Approved by Jean/)).toBeVisible();
  const code = /card ([0-9a-f]{16})/.exec(await page.locator('main').innerText())![1];

  const visitor = await browser.newPage();
  await visitor.goto(`/card/${code}`);
  await expect(visitor.getByRole('heading', { name: 'For Sam' })).toBeVisible();
  await expect(visitor.getByRole('img', { name: /handwritten card from Jean/ })).toBeVisible();
  await visitor.close();
});

test('a line corrected key by key keeps the spaces typed at its end', async ({ page }) => {
  await demoFamily(page);
  await page.goto('/write');
  await page.getByLabel('Type the card').fill('Dear Sam,');
  await page.getByRole('button', { name: 'Use what I typed' }).click();
  const line = page.getByLabel('Line 1');
  await line.click();
  await line.press('End');
  await line.pressSequentially(' see you soon');
  await expect(line).toHaveValue('Dear Sam, see you soon');
  await expect(page.locator('.word-chips button')).toHaveText(['Dear', 'Sam,', 'see', 'you', 'soon']);
});

test("a card cannot hold the owner's name", async ({ page }) => {
  await demoFamily(page);
  await page.goto('/write');
  await page.getByLabel('Type the card').fill('Love,\nJean');
  await page.getByRole('button', { name: 'Use what I typed' }).click();
  await expect(page.getByText(/is the owner's name or initials/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Write it in my hand' })).toBeDisabled();
});

test('the writing surfaces pass the accessibility checks', async ({ page }) => {
  await demoFamily(page);
  for (const path of ['/write', '/bank', '/family', '/practice']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await noSeriousA11yIssues(page);
  }
});

test('@live a real sample of Parkinson handwriting is read on Amazon Bedrock', async ({ page }) => {
  await demoFamily(page);
  await page.goto('/write');
  await page.getByRole('button', { name: /18 November 1877/ }).click();
  await page.getByRole('button', { name: 'Read my writing' }).click();
  await expect(page.getByRole('heading', { name: 'Is this what you wrote?' })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/Read on Amazon Bedrock/)).toBeVisible();
  await expect(page.getByLabel('Line 1')).toHaveValue(/changé mon écriture/);
  // Each reading sits next to its own strip of the photo.
  await expect(page.getByRole('img', { name: 'Line 1 as written' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Line 2 as written' })).toBeVisible();
});

test('@live an old letter is read, searched, and its trace view shows the whole line', async ({ page }) => {
  await demoFamily(page);
  await page.selectOption('.who select', { label: 'Léa (daughter)' });
  await page.goto('/family');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('Add a photo of an old letter').click()]);
  await chooser.setFiles('public/samples/charcot-1884-fig30.png');
  await page.getByRole('link', { name: 'charcot-1884-fig30' }).click();
  await page.getByRole('button', { name: 'Read this letter' }).click();
  await expect(page.getByLabel('Search the letter')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/Read on Amazon Bedrock by Kimi K2\.5 and Qwen3-VL/)).toBeVisible();
  await page.locator('section button.btn.ghost').first().click();
  const stage = page.locator('.trace-stage');
  await expect(stage.locator('img')).toBeVisible();
  // The stage is as tall as the photo drawn at its width, so no part of the line is cut off.
  const { stageH, imgH } = await stage.evaluate((el) => ({ stageH: el.getBoundingClientRect().height, imgH: el.querySelector('img')!.getBoundingClientRect().height }));
  expect(Math.abs(stageH - imgH)).toBeLessThan(4);
});
