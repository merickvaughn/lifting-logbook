import { test, expect } from './fixtures';

// #2096: at phone size the Javorek program's details keep its Core Lifts and weekly sets near the
// top, with one sentence of progression text and the rest behind "More about progression".
test('at 375 by 812 the Javorek details show Core Lifts and the weekly sets on the screen that starts at Progression', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/programs');
  await page.getByRole('button', { name: 'Browse Programs' }).click();
  const card = page.locator(`[id="program-detail-javorek-complexes"]`);
  await page.getByRole('button', { name: 'View Details', description: 'Javorek Barbell Complexes' }).click();
  await expect(card).toBeVisible();

  const progression = card.getByRole('heading', { name: 'Progression' });
  await progression.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const top = (await progression.boundingBox())!.y;

  const lead = card.getByText('Rounds build from 2 to 4 over the four weeks, as Javorek has a newcomer build up.');
  await expect(lead).toBeVisible();
  await expect(card.getByText(/^The weight rises across a day’s rounds/)).toBeHidden();

  const coreLifts = (await card.getByRole('heading', { name: 'Core Lifts' }).boundingBox())!;
  const weeklySets = (await card.getByRole('table').first().boundingBox())!;
  // Both start on the screen whose top is the Progression heading.
  expect(coreLifts.y + coreLifts.height).toBeLessThanOrEqual(top + 812);
  expect(weeklySets.y).toBeLessThanOrEqual(top + 812);

  const leadHeight = Math.round((await lead.boundingBox())!.height);
  test.info().annotations.push({
    type: 'measurement',
    description: `progression lead: ${leadHeight} px tall; Core Lifts bottom ${Math.round(coreLifts.y + coreLifts.height - top)} px and weekly sets top ${Math.round(weeklySets.y - top)} px below the Progression heading`,
  });

  // From the keyboard: the summary takes focus and Enter opens it.
  await page.getByText('More about progression').focus();
  await page.keyboard.press('Enter');
  await expect(card.getByText(/^The weight rises across a day’s rounds/)).toBeVisible();
});
