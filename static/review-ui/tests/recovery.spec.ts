import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { checkApproval, noteSchema } from '@framemark/core';
import type { Version } from '@framemark/core';
import type { Review } from '../src/api';
import type { Note } from '@framemark/core';

const issue = 'http://127.0.0.1:4176/issue-panel.html';
const bundled: Version = { id: 'cut-v1', assetId: '501', label: 'Cut v1', sourceKind: 'bundled',
  ref: 'coverline-desk-v1', fps: 24, durationMs: 30_000 };
const attachment: Version = { ...bundled, id: 'jira-cut', label: 'Jira cut', sourceKind: 'attachment', ref: '414' };

const chunkBytes = 320 * 1024;

async function issueFixture(page: Page, versions: Version[], scheme: 'light' | 'dark', video?: {
  bytes: Buffer; name: string; mimeType: string; onChunk: (offset: number) => Promise<void>;
}) {
  await page.emulateMedia({ colorScheme: scheme });
  const bytes = video?.bytes ?? await readFile('../../demo-assets/out/coverline-desk-v1.webm');
  const contentSha256 = createHash('sha256').update(bytes).digest('hex');
  versions = versions.map((cut) => ({ ...cut, contentSha256 }));
  const data: Review = { id: '501', issueKey: 'DEMO-1', title: 'Launch review', versions, notes: [],
    attachments: [{ id: attachment.ref, name: video?.name ?? 'take.webm', mimeType: video?.mimeType ?? 'video/webm',
      size: bytes.length, playable: true }],
    approval: checkApproval(versions, [], []),
  };
  let failures = 0;
  let offsetZero = 0;
  await page.exposeFunction('invokeFixture', async (name: string, payload: { offset: number }) => {
    if (name === 'getReview') return data;
    if (name === 'getAttachmentChunk') {
      if (payload.offset === 0) {
        offsetZero++;
        if (failures > 0) {
          failures--;
          throw new Error('Jira video is temporarily unavailable.');
        }
      }
      await video?.onChunk(payload.offset);
      return bytes.subarray(payload.offset, payload.offset + chunkBytes).toString('base64');
    }
    throw new Error(`Unexpected operation ${name}`);
  });
  await page.addInitScript((scheme) => {
    const host = window as typeof window & {
      __bridge: { callBridge: (method: string, args: { functionKey: string; payload: unknown }) => Promise<unknown> };
      invokeFixture: (name: string, payload: unknown) => Promise<unknown>;
    };
    host.__bridge = { async callBridge(method, args) {
      if (method === 'enableTheming') document.documentElement.dataset.colorMode = scheme;
      if (method === 'getContext') return { extension: { issue: { key: 'DEMO-1' }, project: { key: 'DEMO' } } };
      if (method === 'invoke') return host.invokeFixture(args.functionKey, args.payload);
      return false;
    } };
  }, scheme);
  return { data, fail: (count: number) => { failures = count; }, requests: () => offsetZero };
}

for (const scheme of ['light', 'dark'] as const) {
  test(`reloads the issue panel after a failed lazy chunk in ${scheme}`, async ({ page }) => {
    await issueFixture(page, [bundled], scheme);
    const chunk = '**/src/review.tsx';
    await page.route(chunk, (route) => route.abort());
    await page.goto(issue);
    await expect(page.getByRole('alert')).toContainText('Reload FrameMark to try again.');
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', scheme);
    await page.unroute(chunk);
    await page.getByRole('button', { name: 'Reload FrameMark' }).click();
    await expect(page.getByRole('heading', { name: 'Launch review' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  });
}

test('retries a failed Jira video with unchanged attachment metadata', async ({ page }) => {
  const fixture = await issueFixture(page, [attachment], 'dark');
  fixture.fail(2);
  await page.goto(issue);
  const retry = page.getByRole('button', { name: 'Retry Jira video' });
  await expect(retry).toBeVisible();
  await page.getByRole('button', { name: 'Check approval' }).click();
  await expect.poll(fixture.requests).toBe(2);
  await retry.click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  expect(fixture.requests()).toBe(3);
});

test('reports exact cold-download progress for a 50 MiB CFR H.264 MP4 and plays after assembly', async ({ page }) => {
  test.setTimeout(90_000);
  const size = 50 * 1024 ** 2;
  const input = await readFile('../../demo-assets/out/coverline-desk-v1.mp4');
  const bytes = Buffer.alloc(size);
  input.copy(bytes);
  bytes.writeUInt32BE(size - input.length, input.length);
  bytes.write('free', input.length + 4, 'ascii');
  const offsets: number[] = [];
  let finishDownload!: () => void;
  const pauseDownload = new Promise<void>((resolve) => { finishDownload = resolve; });
  await issueFixture(page, [attachment], 'light', { bytes, name: 'take.mp4', mimeType: 'video/mp4',
    onChunk: async (offset) => {
      offsets.push(offset);
      if (offset >= size / 2) await pauseDownload;
    } });
  try {
    await page.goto(issue);
    const progress = page.getByRole('progressbar', { name: 'Downloading Jira video' });
    await expect(progress).toHaveAttribute('max', String(size));
    await expect(progress).toHaveAttribute('value', String(size / 2), { timeout: 35_000 });
    await expect(page.getByText('Downloading Jira video · 25.00 of 50.00 MiB (50%)')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(0);
  } finally { finishDownload(); }
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeEnabled({ timeout: 35_000 });
  expect(offsets.sort((a, b) => a - b)).toEqual(Array.from({ length: 160 }, (_, index) => index * chunkBytes));
  await play.click();
  await expect.poll(() => page.locator('video').evaluate((video) => (video as HTMLVideoElement).currentTime)).toBeGreaterThan(0.2);
});

for (const width of [340, 480]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`puts P0 evidence first in Forge triage at ${width} px in ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 850 });
      const v2: Version = { ...bundled, id: 'cut-v2', label: 'Cut v2', ref: 'coverline-desk-v2' };
      const { data } = await issueFixture(page, [bundled, v2], scheme);
      const seed = JSON.parse(await readFile('../../demo-assets/out/notes.json', 'utf8')) as Note[];
      data.notes = seed.filter(({ id }) => id === 'privacy' || id === 'brand' || id === 'caption')
        .map((note) => noteSchema.parse({ ...note, issueKey: data.issueKey }));
      data.approval = checkApproval(data.versions, data.notes, []);
      await page.goto(issue);
      await page.getByRole('button', { name: 'Review 3 notes on Cut v2' }).click();
      const triage = page.getByRole('region', { name: 'Re-cut triage' });
      const first = triage.getByRole('article').first();
      await expect(first).toHaveAccessibleName('VDK-26');
      await expect(first.getByRole('img')).toHaveCount(2, { timeout: 20_000 });
      await expect(first.getByRole('status')).toHaveText('Region changed. Review the evidence.');
      await expect(triage.getByRole('heading')).toBeFocused();
      const decision = page.getByRole('region', { name: 'Release decision' });
      expect((await first.boundingBox())!.y).toBeLessThan((await decision.boundingBox())!.y);
      const ordinary = triage.getByText('2 other notes', { exact: true });
      await expect(ordinary).toBeVisible();
      await expect(triage.getByRole('article')).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.screenshot({ path: `screenshots/recut-triage-${width}-${scheme}.png`, animations: 'disabled' });
      await ordinary.focus();
      await page.keyboard.press('Enter');
      await expect(triage.getByRole('article')).toHaveCount(3);
      await expect(triage.getByRole('article', { name: 'VDK-25' }).getByRole('img')).toHaveCount(2, { timeout: 20_000 });
      await page.keyboard.press('Enter');
      await expect(triage.getByRole('article')).toHaveCount(1);
    });
  }
}

test('preserves healthy staged playback and clears removed footage from the player and triage', async ({ page }) => {
  const { data } = await issueFixture(page, [bundled, attachment], 'light');
  data.notes = [noteSchema.parse({ id: 'origin', issueKey: data.issueKey, versionId: bundled.id, frame: 108,
    tInMs: 4500, tOutMs: 5500, body: 'Keep the title clear.', priority: 'P1', category: 'brand', status: 'open',
    authorAccountId: 'reviewer', createdAt: '2026-01-01T00:00:00Z', region: null, shape: null })];
  await page.goto(issue);
  await page.getByRole('button', { name: 'Add cut' }).click();
  await page.getByRole('combobox', { name: 'Add Jira attachment' }).selectOption(attachment.ref);
  await page.getByRole('button', { name: 'Add attachment cut' }).click();
  await expect(page.getByRole('button', { name: 'Jira cut', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeEnabled();
  const video = await page.locator('video').elementHandle();
  const draft = page.getByRole('textbox', { name: 'New note' });
  await draft.fill('Keep my draft.');
  const refresh = page.getByRole('button', { name: 'Check approval' });
  await refresh.click();
  await expect(refresh).toBeEnabled();
  expect(await video.evaluate((element) => element === document.querySelector('video'))).toBe(true);
  await expect(draft).toHaveValue('Keep my draft.');

  await page.getByRole('button', { name: 'Review 1 note on Jira cut' }).click();
  const triage = page.getByRole('region', { name: 'Re-cut triage' });
  await expect(triage.getByRole('img')).toHaveCount(2, { timeout: 15_000 });
  data.attachments = [];
  await refresh.click();
  await expect(page.getByText('This Jira attachment was removed.', { exact: false })).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
  await expect(triage.getByRole('img')).toHaveCount(0);
  await expect(triage.getByRole('button', { name: 'Mark fixed' })).toHaveCount(0);
});

test('distinguishes Jira Done status from an unapproved newer cut at 340 px', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 850 });
  const v2: Version = { ...bundled, id: 'cut-v2', label: 'Cut v2', ref: 'coverline-desk-v2' };
  const { data } = await issueFixture(page, [bundled, v2], 'light');
  data.status = 'Accepted';
  data.statusCategory = 'done';
  await page.goto(issue);
  await expect(page.getByText('Jira: Accepted', { exact: true })).toBeVisible();
  await expect(page.getByText('Jira status is Accepted, but Cut v2 is not approved yet. New cuts require fresh sign-offs.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(340);
});
