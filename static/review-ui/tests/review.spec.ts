import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const shots = 'screenshots/';
const browserErrors = new WeakMap<Page, string[]>();

async function expectReadableText(page: Page) {
  const failures = await page.locator([
    '.review-heading h1', '.asset-facts', '.decision-label, .decision-pills span', '.transport .time-display',
    '.track-labels span', '.ruler span', '.composer-heading', '.composer select', '.composer .primary',
    '.filters select', '.note-body', '.note-top time', '.note-bottom', '.note-bottom .status',
  ].join(', ')).evaluateAll((elements) => {
    const channels = (color: string) => color.match(/[\d.]+/g)?.map(Number) ?? [];
    function luminance(rgb: number[]) {
      return rgb.slice(0, 3).reduce((value, channel, index) => {
        const s = channel / 255;
        return value + [0.2126, 0.7152, 0.0722][index]! * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
      }, 0);
    }
    return elements.filter((element) => {
      if (!element.getClientRects().length) return false;
      let surface: number[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        const color = channels(getComputedStyle(node).backgroundColor);
        if (color.length === 3 || color[3] === 1) { surface = color; break; }
      }
      if (!surface.length) return true;
      const foreground = luminance(channels(getComputedStyle(element).color));
      const background = luminance(surface);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05) < 4.5;
    }).map((element) => element.textContent?.trim() || element.tagName);
  });
  expect(failures).toEqual([]);
}

test.beforeEach(({ page }) => {
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
});

test.afterEach(({ page }) => expect(browserErrors.get(page)).toEqual([]));

async function demo(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Video reviews' })).toBeVisible();
  await page.getByRole('button', { name: 'Load launch demo' }).click();
  await page.getByRole('button', { name: 'Open review' }).click();
  await expect(page.getByRole('heading', { name: 'Coverline Desk launch video' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
}

test('loads the demo, triages a missed price fix and clears the Jira transition on v3', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Load launch demo' })).toBeVisible();
  await page.locator('.launch-visual img').evaluate((image) => (image as HTMLImageElement).decode());
  await page.screenshot({ path: shots + 'project-page.png', fullPage: true });
  await page.getByRole('button', { name: 'Load launch demo' }).click();
  await expect(page.getByRole('button', { name: 'Open review' })).toBeVisible();
  await page.getByText('Set up approval gate', { exact: true }).click();
  await expect(page.getByText('Check the validator in Jira’s workflow editor', { exact: false })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Transitions on VDK-24' })).toHaveValue('31');
  await expect(page.getByText('It moves the work item to', { exact: false })).toContainText('Accepted');
  await expect(page.getByText('new workflow editor', { exact: true })).toBeVisible();
  await page.screenshot({ path: shots + 'project-approval-setup.png', fullPage: true });
  await page.getByText('Set up approval gate', { exact: true }).click();
  await page.getByRole('button', { name: 'Open review' }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await expect(page.getByRole('img', { name: 'Audio waveform' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Seek to dead air at 00:00:24/ })).toBeVisible();
  await page.getByRole('button', { name: /^Jump to 00:00:04:12/ }).click();
  await expect(page.getByTestId('timecode')).toHaveText('00:00:04:12');
  await page.keyboard.press('.');
  await expect(page.getByTestId('timecode')).toHaveText('00:00:04:13');
  await page.keyboard.press(',');
  await expect(page.getByTestId('timecode')).toHaveText('00:00:04:12');
  await expect.poll(() => page.locator('video').first().evaluate((video) => (video as HTMLVideoElement).currentTime)).toBeCloseTo(4.5208, 3);
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const stage = await page.getByTestId('annotation-canvas').boundingBox();
  if (!stage) throw new Error('Annotation canvas is not visible');
  await page.mouse.move(stage.x + stage.width * 0.05, stage.y + stage.height * 0.37);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width * 0.69, stage.y + stage.height * 0.64, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByText('Rectangle attached')).toBeVisible();
  await page.getByRole('textbox', { name: 'New note' }).fill('Keep the feature title inside the safe area.');
  await page.getByRole('combobox', { name: 'Note priority' }).selectOption('P1');
  await page.getByRole('combobox', { name: 'Note category' }).selectOption('brand');
  await page.getByRole('button', { name: 'Create note' }).click();
  const newNote = page.locator('.note-card').filter({ hasText: 'Keep the feature title' });
  await expect(newNote).toContainText('VDK-33');
  await expect(newNote.getByRole('link', { name: 'Frame PNG' })).toHaveAttribute('href', /^data:image\/png;base64,/);
  await expect(page.getByRole('button', { name: 'Notes 8' })).toBeVisible();
  await page.screenshot({ path: shots + 'issue-panel-light.png', fullPage: true });
  const png = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download frame snapshot' }).click();
  expect((await png).suggestedFilename()).toBe('framemark-cut-v1-00-00-04-12.png');
  await page.getByRole('button', { name: /Conflict at 00:00:21:00/ }).click();
  const conflict = page.getByRole('region', { name: 'Note conflict' });
  await expect(conflict.getByRole('img')).toHaveCount(2, { timeout: 12_000 });
  await expect(conflict.getByRole('button', { name: 'Ask Cut Director' })).toHaveCount(0);
  await page.screenshot({ path: shots + 'conflict-decision.png', fullPage: true });
  await conflict.getByRole('radio', { name: /Legal: Keep/ }).check();
  await conflict.getByRole('textbox', { name: 'Decision rationale' }).fill('Keep the disclaimer visible for at least three seconds.');
  await conflict.getByRole('button', { name: 'Record decision' }).click();
  await expect(page.getByRole('button', { name: /Conflict at 00:00:21:00/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Load demo Cut v2', exact: true }).click();
  await expect(page.getByText(/including Cut v1, are superseded/)).toBeVisible();
  const triage = page.getByRole('region', { name: 'Re-cut triage' });
  const price = triage.getByRole('article', { name: 'VDK-30' });
  await expect(price.getByRole('status')).toHaveText(/Region unchanged at 00:00:20:00 \(\d+% match, -2.0 s\)/, { timeout: 30_000 });
  await expect(price.getByRole('img')).toHaveCount(2);
  await expect(triage.getByText('Scanning frames…')).toHaveCount(0, { timeout: 30_000 });
  await page.screenshot({ path: shots + 'recut-triage.png', fullPage: true });
  await price.getByRole('button', { name: 'Confirm carry' }).click();
  await expect(price).toHaveCount(0);
  for (const key of ['VDK-26', 'VDK-28']) {
    await triage.getByRole('article', { name: key }).getByRole('button', { name: 'Mark fixed' }).click();
    await expect(triage.getByRole('article', { name: key })).toHaveCount(0);
  }
  await triage.getByRole('button', { name: 'Close triage' }).click();

  const gate = page.getByRole('region', { name: 'Release decision' });
  await expect(gate.getByText('1 P0', { exact: true })).toBeVisible();
  await expect(gate.getByText('Legal · Pending', { exact: true })).toBeVisible();
  await gate.getByRole('button', { name: /VDK-30 .*Cut v2.*00:00:20:00/ }).click();
  await expect(page.getByTestId('timecode')).toHaveText('00:00:20:00');
  await page.screenshot({ path: shots + 'approval-gate.png', fullPage: true });

  await page.getByRole('button', { name: 'Cut v1', exact: true }).click();
  await page.getByRole('button', { name: 'Compare v1 / v2' }).click();
  await expect(page.getByRole('slider', { name: 'Wipe position' })).toBeVisible();
  await page.getByRole('slider', { name: 'Wipe position' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('slider', { name: 'Wipe position' })).toHaveValue('51');
  await page.getByRole('button', { name: 'Onion skin' }).click();
  await expect(page.getByRole('slider', { name: 'Opacity' })).toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await page.getByRole('button', { name: 'Side by side' }).click();
  await expect(page.locator('.stage')).toHaveClass('stage side');
  await page.screenshot({ path: shots + 'compare-dark.png', fullPage: true });

  await page.getByRole('button', { name: 'Cut v2', exact: true }).click();
  const carried = page.locator('.note-card').filter({ hasText: 'approved launch price' });
  await expect(carried).toContainText('Carried over');
  await expect(carried).toContainText('Originally Cut v1 · 00:00:22:00');
  await page.getByText('Export markers', { exact: true }).click();
  const edl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'DaVinci Resolve EDL' }).click();
  const file = await (await edl).path();
  const content = await readFile(file!, 'utf8');
  expect(content).toContain('00:00:20:00');
  expect(content).toContain('|M:[P0] Product Marketing: Replace $18');
  await page.getByText('Export markers', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Export start timecode' }).selectOption('1h');
  const edlOneHour = page.waitForEvent('download');
  await page.getByRole('button', { name: 'DaVinci Resolve EDL' }).click();
  const oneHourContent = await readFile((await (await edlOneHour).path())!, 'utf8');
  expect(oneHourContent).toContain('01:00:20:00');

  await page.getByRole('button', { name: 'Load demo Cut v3', exact: true }).click();
  await expect(price.getByRole('status')).toHaveText('Region changed. Review the evidence.', { timeout: 30_000 });
  await price.getByRole('button', { name: 'Mark fixed' }).click();
  await expect(price).toHaveCount(0);
  for (const key of ['VDK-26', 'VDK-28']) {
    await triage.getByRole('article', { name: key }).getByRole('button', { name: 'Verify fixed' }).click();
    await expect(triage.getByRole('article', { name: key })).toHaveCount(0);
  }
  await triage.getByRole('article', { name: 'VDK-32' }).getByRole('button', { name: 'Mark fixed' }).click();
  await triage.getByRole('button', { name: 'Close triage' }).click();
  await expect(gate.getByText('0 P0', { exact: true })).toBeVisible();
  for (const name of ['Brand', 'Legal', 'Product Marketing']) {
    await gate.getByRole('button', { name: 'Sign off as ' + name, exact: true }).click();
    await expect(gate.getByText(name + ' · Signed', { exact: true })).toBeVisible();
  }
  await gate.getByRole('button', { name: 'Clear for launch' }).click();
  await expect(gate.getByText('Jira: Accepted', { exact: true })).toBeVisible();
  const attachButton = gate.getByRole('button', { name: 'Attach approval record' });
  await expect(attachButton).toHaveClass(/primary/);
  await attachButton.click();
  await expect(page.getByRole('link', { name: 'framemark-approval-VDK-24.md' })).toBeVisible();
  await expect(gate.locator('.button.primary')).toHaveCount(0);
  await gate.getByText('Approval history', { exact: true }).click();
  await expect(gate.getByText(/Superseded by Cut v2/)).toBeVisible();
  await page.screenshot({ path: shots + 'approval-complete.png', fullPage: true });
});
test('plays and shuttles, filters notes and checks timed captions at a narrow width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await demo(page);
  await page.keyboard.press('l');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
  await expect.poll(() => page.locator('video').first().evaluate((video) => (video as HTMLVideoElement).currentTime)).toBeGreaterThan(0.2);
  await page.keyboard.press('k');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: /^Jump to 00:00:12:00/ }).click();
  await page.keyboard.press('j');
  await expect.poll(() => page.locator('video').first().evaluate((video) => (video as HTMLVideoElement).currentTime)).toBeLessThan(11.9);
  await page.keyboard.press('k');
  await page.getByRole('button', { name: /^Jump to 00:00:12:00/ }).click();
  await page.getByRole('button', { name: 'Closed captions' }).click();
  await expect(page.locator('.caption-overlay')).toContainText('Escalate ticktes');
  await page.getByRole('combobox', { name: 'Filter by category' }).selectOption('caption');
  await expect(page.locator('.note-card')).toHaveCount(1);
  await page.getByRole('button', { name: /^Checks / }).click();
  await expect(page.getByRole('button', { name: /^Reading speed 23\.3 characters/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Dead air [12]\.\d seconds of silence/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: shots + 'issue-panel-mobile.png', fullPage: true });
});

for (const width of [340, 480, 760, 1000]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`issue panel at ${width}px in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 970 });
      await page.goto('/issue-panel.html?issue=VDK-24');
      await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
      await expect(page.getByRole('img', { name: 'Audio waveform' })).toBeVisible();
      await page.getByRole('button', { name: /^Jump to 00:00:04:12/ }).click();
      await expect(page.getByTestId('timecode')).toHaveText('00:00:04:12');
      await expect(page.locator('html')).toHaveAttribute('data-color-mode', colorScheme);
      const playerWidth = (await page.locator('.stage').boundingBox())!.width;
      expect(playerWidth).toBeGreaterThan(width < 839 ? width - 54 : 500);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await expectReadableText(page);
      const timeline = page.locator('.timeline');
      const bounds = await timeline.boundingBox();
      await page.keyboard.press('l');
      await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
      await page.keyboard.press('l');
      expect(await timeline.boundingBox()).toEqual(bounds);
      await page.keyboard.press('k');
      await page.getByRole('button', { name: /^Jump to 00:00:04:12/ }).click();
      await page.screenshot({ path: shots + `issue-panel-${width}-${colorScheme}.png`, fullPage: true });

      if (width === 340) {
        const tools = page.locator('summary[aria-label="Tools"]');
        await tools.click();
        const rectangle = page.getByRole('button', { name: 'Rectangle', exact: true });
        await expect(rectangle).toBeVisible();
        await rectangle.focus();
        await page.keyboard.press('Escape');
        await expect(rectangle).toBeHidden();
        await expect(tools).toBeFocused();
        await page.keyboard.press('i');
        await page.keyboard.press('ArrowRight');
        await expect(page.getByTestId('timecode')).toHaveText('00:00:04:13');
        await page.keyboard.press('o');
        await expect(page.locator('.time-pill')).toHaveText('In 00:00:04:12');
        await expect(page.getByRole('textbox', { name: 'Out time' })).toHaveValue('00:00:04:13');
        await page.getByRole('slider', { name: 'Timeline scrubber' }).focus();
        await page.keyboard.press('ArrowLeft');
        await expect(page.getByTestId('timecode')).toHaveText('00:00:04:12');
      }
    });
  }
}

test('opens local video via drag and drop with a manually selected frame rate', async ({ page }) => {
  await page.goto('/issue-panel.html?issue=VDK-24');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  const transfer = await page.evaluateHandle(async () => {
    const blob = await (await fetch('./demo/coverline-desk-v1.webm')).blob();
    const data = new DataTransfer();
    data.items.add(new File([blob], 'local-cut.webm', { type: 'video/webm' }));
    return data;
  });
  await page.locator('main').dispatchEvent('dragenter', { dataTransfer: transfer });
  await expect(page.getByText('Drop a video to open a local cut')).toBeVisible();
  await page.locator('main').dispatchEvent('drop', { dataTransfer: transfer });
  await page.getByRole('combobox', { name: 'Frame rate' }).selectOption('25');
  await page.getByRole('button', { name: 'Add local cut' }).click();
  await expect(page.getByRole('button', { name: 'local-cut.webm', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
  await expect(page.getByText('25 fps')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next frame' })).toBeEnabled();
  await page.getByRole('button', { name: 'Next frame' }).click();
  await expect.poll(() => page.locator('video').first().evaluate((video) => (video as HTMLVideoElement).currentTime)).toBeCloseTo(0.06, 3);
});


test('matches a fresh note on uploaded MP4s and keeps untracked notes in FrameMark', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/issue-panel.html?issue=VDK-25');
  await expect(page.getByRole('heading', { name: 'Launch review' })).toBeVisible();
  const upload = page.locator('input[accept^="video/"]');
  await upload.setInputFiles('../../demo-assets/out/coverline-desk-v1.mp4');
  await expect(page.getByText(/1280 × 720 · 30\.00 s · 24 fps detected/)).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Frame rate' })).toBeHidden();
  await page.getByRole('button', { name: 'Add local cut' }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();

  const scrubber = page.getByRole('slider', { name: 'Timeline scrubber' });
  await scrubber.fill('528');
  await expect(page.getByTestId('timecode')).toHaveText('00:00:22:00');
  const check = page.getByRole('checkbox', { name: 'Track in Jira' });
  await expect(check).not.toBeChecked();
  await page.getByRole('textbox', { name: 'New note' }).fill('Use the approved seat price.');
  await page.getByRole('button', { name: 'Create note' }).click();
  await expect(page.locator('.note-card').filter({ hasText: 'Use the approved seat price.' })).toContainText('FrameMark note');
  await check.check();
  await page.getByRole('textbox', { name: 'New note' }).fill('Check the price lockup.');
  await page.getByRole('button', { name: 'Create note' }).click();
  await expect(page.locator('.note-card').filter({ hasText: 'Check the price lockup.' })).toContainText(/VDK-\d+/);

  await upload.setInputFiles('../../demo-assets/out/coverline-desk-v2.mp4');
  await page.getByRole('button', { name: 'Add local cut' }).click();
  await page.getByRole('button', { name: 'Review 2 notes on coverline-desk-v2.mp4' }).click({ timeout: 30_000 });
  const triage = page.getByRole('region', { name: 'Re-cut triage' });
  await expect(triage.getByText(/Region unchanged at 00:00:20:00/)).toHaveCount(2, { timeout: 30_000 });
});
