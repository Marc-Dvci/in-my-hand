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

test('the landing page finds the words of an 1897 letter and writes a new card from them', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'In My Hand', level: 1 })).toBeVisible();
  await expect(page.getByRole('img', { name: /A new card in the hand of the 1897 letter/ })).toBeVisible();
  await page.getByRole('button', { name: /Find the letters/ }).click();
  const status = page.getByText(/letters in \d+ words found in/);
  await expect(status).toBeVisible({ timeout: 60_000 });
  await expect(status).toContainText(/words are the writer’s own, whole/);
  await expect(page.locator('svg.card-sheet path')).not.toHaveCount(0);
  await page.getByLabel(/Show where each piece comes from/).check();
  // The outlines on the letter appear once the trail over its ink has been drawn.
  await expect(page.locator('svg.sources rect').nth(8)).toBeAttached({ timeout: 20_000 });
  await page.getByLabel('Write something new').fill('We hope you are well');
  await expect(page.locator('svg.card-sheet')).toHaveAttribute('aria-label', 'We hope you are well');
  // The new card fades in once the trail is drawn: check the colours once it has.
  await expect(page.locator('.reveal.in')).toHaveCSS('opacity', '1');
  await noSeriousA11yIssues(page);
});

test('the family lifts letters and words from an 1897 letter, and the owner writes a card from them', async ({ page }) => {
  await demoFamily(page);
  await page.goto('/family');
  await page.getByRole('button', { name: 'Try a letter from 1897' }).click();
  await page.getByRole('button', { name: 'Use the published transcription' }).click();
  await page.getByRole('button', { name: 'Find the letters' }).click();
  await expect(page.getByText(/words came out clean enough to keep whole/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: /^Add \d+ letters to my hand$/ }).click();
  await expect(page.getByText(/letters and \d+ whole words from this letter are now in your hand/)).toBeVisible({ timeout: 60_000 });
  await page.goto('/bank');
  await expect(page.getByRole('heading', { name: 'Words from old letters' })).toBeVisible();
  await page.goto('/write');
  await page.getByLabel('Type the card').fill('We hope you are all well.');
  await page.getByRole('button', { name: 'Use what I typed' }).click();
  await page.getByRole('button', { name: 'Write it in my hand' }).click();
  await expect(page.getByText(/From old letters/)).toBeVisible();
  // Old ink comes out brown, at the width the writer gave it; the owner can pick another ink.
  await expect(page.getByLabel('Ink')).toHaveValue('sepia');
  await expect(page.locator('svg.card-sheet path[fill="#4a3820"]')).not.toHaveCount(0);
  // The card is read back on Amazon Bedrock without being asked, and says what it saw.
  await expect(page.getByText(/Read back on Amazon Bedrock/)).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('Ink').selectOption('black');
  await expect(page.locator('svg.card-sheet path[fill="#1d1d20"]')).not.toHaveCount(0);
  await page.getByRole('button', { name: 'Approve this card' }).click();
  await expect(page.getByText(/Approved by Jean/)).toBeVisible();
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
  await expect(page.getByText(/account approved this card/)).toBeVisible();
  await expect(page.getByText(/words stay private/)).toBeVisible();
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
  await expect(page.getByText(/database withholds the message/)).toBeVisible();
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
  await expect(page.getByText(/from stored letters/)).toBeVisible();
  await page.getByRole('button', { name: 'Approve this card' }).click();
  await expect(page.getByText(/Approved by Jean/)).toBeVisible();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button',{name:'Copy the link to send'}).click();
  await expect(page.getByText('Card link copied.')).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  const checkLink = await page.getByRole('link',{name:'Open the check page'}).getAttribute('href');
  expect(checkLink).toMatch(/^\/check\/[0-9a-f]{16}$/);
  const visitor = await browser.newPage();
  await visitor.context().grantPermissions(['clipboard-read','clipboard-write']);
  await visitor.goto(url);
  await expect(visitor.getByRole('heading', { name: 'For Sam' })).toBeVisible();
  await expect(visitor.getByRole('img', { name: /From Jean/ })).toBeVisible();
  await visitor.getByRole('button',{name:'Copy the check link'}).click();
  await expect(visitor.getByText('Check link copied.')).toBeVisible();
  expect(await visitor.evaluate(() => navigator.clipboard.readText())).toBe(new URL(url).origin + checkLink);
  await visitor.getByRole('link',{name:'Open the check page'}).click();
  await expect(visitor.locator('main')).toContainText('account approved');
  await expect(visitor.locator('main')).not.toContainText('Dear Sam');
  page.once('dialog', async (dialog) => { await dialog.accept(); });
  await page.getByRole('button',{name:'Replace opening link'}).click();
  await expect(page.getByRole('status')).toContainText('Opening link replaced');
  await visitor.goto(url);
  await expect(visitor.getByText('No card has this code.')).toBeVisible();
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
  // A new photo opens on its own page, ready to read.
  await expect(page.getByRole('heading', { name: 'charcot-1884-fig30' })).toBeVisible({ timeout: 30_000 });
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

test('mobile demo resumes the same family and keeps marks in an editable draft', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await demoFamily(page);
  const tom = await page.getByRole('link',{name:'To Tom'}).first().getAttribute('href');
  if (!tom) throw new Error('Missing demo draft link');
  await page.goto('/start?demo=1&next=%2Fwrite%3Fsample%3Dcharcot-1879-metzger');
  await expect(page.getByRole('button',{name:'Read my writing'})).toBeInViewport();
  await page.goto('/home');
  await expect(page.getByRole('link',{name:'To Tom'}).first()).toHaveAttribute('href',tom);
  await page.goto('/write');
  await page.getByLabel('Type the card').fill('See you ~Monday~ Sunday.');
  await page.getByRole('button',{name:'Use what I typed'}).click();
  await page.getByLabel('Line 1').fill('I see you Monday Sunday.');
  await expect(page.locator('.word-chips .crossed')).toHaveText('Monday');
  await page.getByRole('button',{name:'Write it in my hand'}).click();
  await page.getByRole('button',{name:'Keep as a draft'}).click();
  const edit = page.getByRole('link',{name:'Edit this draft'});
  await edit.waitFor();
  const draft = page.url();
  await edit.click();
  await expect(page.locator('.word-chips .crossed')).toHaveText('Monday');
  await page.getByLabel('Line 1').fill('I see you Sunday.');
  await page.getByRole('button',{name:'Write it in my hand'}).click();
  await page.getByRole('button',{name:'Approve this card'}).click();
  await expect(page.locator('.ink-details')).toContainText('UJI-W11');
  await expect(page).toHaveURL(draft);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  await noSeriousA11yIssues(page);
});
