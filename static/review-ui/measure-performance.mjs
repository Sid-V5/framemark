import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium, expect } from '@playwright/test';
import { build, preview } from 'vite';

const phase = process.argv[2];
assert(['before', 'after', 'current'].includes(phase), 'Pass before, after or current');
const root = fileURLToPath(new URL('../../', import.meta.url));
const output = resolve(root, 'test-results/perf', phase);
const instrumented = resolve(output, 'instrumented');
const review = JSON.parse(await readFile(resolve(output, 'review.json'), 'utf8'));
process.chdir(resolve(root, 'static/review-ui'));

async function files(directory) {
  return (await Promise.all((await readdir(directory, { withFileTypes: true })).map(async (entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? files(path) : path;
  }))).flat();
}

const assets = Object.fromEntries(await Promise.all((await files('dist')).sort().map(async (path) => {
  const bytes = await readFile(path);
  return [path.slice(resolve('dist').length + 1).replaceAll('\\', '/'), { raw: bytes.length, gzip: gzipSync(bytes).length }];
})));
const components = ['ReviewSession', 'NotesPanel', 'Timeline'];
const probes = new Set();
await build({ mode: 'forge', plugins: [{
  name: 'test-only-render-counters', enforce: 'pre',
  transform(code, id) {
    for (const name of components) {
      if (!code.includes(`function ${name}(`) || !id.endsWith('.tsx')) continue;
      const signature = new RegExp(`function ${name}\\([\\s\\S]+?\\) \\{`);
      assert(signature.test(code), `No render probe for ${name}`);
      probes.add(name);
      return code.replace(signature, `$&\n  globalThis.__perf?.render('${name}');`);
    }
  },
}], build: { outDir: instrumented, emptyOutDir: true } });
assert.deepEqual(probes, new Set(components));
const server = await preview({ preview: { host: '127.0.0.1', port: 4174, strictPort: true } });
const probed = await preview({ build: { outDir: instrumented }, preview: { host: '127.0.0.1', port: 4175, strictPort: true } });
const browser = await chromium.launch();
const sizes = {};
const screenshots = {};
const standaloneShots = resolve(output, 'standalone');
await mkdir(standaloneShots, { recursive: true });

async function pageFor(entry, width, scheme, port, { attachment, forceFallback } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 970 }, colorScheme: scheme, reducedMotion: 'reduce' });
  const errors = [];
  const scripts = new Set();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfinished', (request) => {
    const path = new URL(request.url()).pathname.slice(1);
    if (request.resourceType() === 'script' && path in assets) scripts.add(path);
  });
  const fixture = attachment ? {
    ...review, versions: [{ ...review.versions[0], sourceKind: 'attachment', ref: '414' }],
    attachments: [{ id: '414', name: 'test.webm', mimeType: 'video/webm', size: attachment.length, playable: true }],
  } : review;
  if (attachment) await page.exposeFunction('readChunk', (offset) => attachment.subarray(offset, offset + 320 * 1024).toString('base64'));
  await page.addInitScript(({ entry, scheme, review, forceFallback }) => {
    if (forceFallback) Object.defineProperty(Uint8Array, 'fromBase64', { value: undefined });
    const calls = {};
    const renders = {};
    let active = false;
    let registrations = 0;
    const add = window.addEventListener;
    window.addEventListener = function (event, ...args) {
      if (this === window && event === 'keydown' && active) registrations++;
      return add.call(this, event, ...args);
    };
    globalThis.__perf = {
      calls,
      render: (name) => { if (active) renders[name] = (renders[name] ?? 0) + 1; },
      setActive: (value) => { active = value; },
      read: () => ({ renders, registrations }),
    };
    globalThis.__bridge = { async callBridge(method, args) {
      const call = method === 'invoke' ? args.functionKey : method;
      calls[call] = (calls[call] ?? 0) + 1;
      if (method === 'enableTheming') document.documentElement.dataset.colorMode = scheme;
      if (method === 'getContext') return { extension: { project: { key: 'DEMO' }, issue: entry === 'issue' ? { key: review.issueKey } : undefined } };
      if (call === 'listReviews') return [];
      if (call === 'preflight') return { workflowSupported: true, checks: [] };
      if (call === 'getReview') return structuredClone(review);
      if (call === 'getAttachmentChunk') return globalThis.readChunk(args.payload.offset);
      return false;
    } };
  }, { entry, scheme, review: fixture, forceFallback });
  await page.goto(`http://127.0.0.1:${port}/${entry === 'issue' ? 'issue-panel.html' : ''}`);
  if (entry === 'project') {
    await page.getByRole('button', { name: 'Load launch demo' }).waitFor();
    await page.locator('.launch-visual img').evaluate((img) => img.decode());
  } else {
    await page.waitForFunction(() => !document.querySelector('button[aria-label="Play"]')?.disabled && document.querySelector('video')?.readyState >= 2);
    await page.getByRole('img', { name: 'Audio waveform' }).waitFor();
  }
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('html').getAttribute('data-color-mode'), scheme);
  assert.deepEqual(errors, []);
  return { page, scripts, errors };
}

async function checkAttachmentAndDrawing() {
  const attachment = await readFile('dist/demo/coverline-desk-v1.webm');
  const sha256 = createHash('sha256').update(attachment).digest('hex');
  for (const forceFallback of [false, true]) {
    const { page, errors } = await pageFor('issue', 1000, 'light', 4174, { attachment, forceFallback });
    const video = await page.locator('video').elementHandle();
    const fingerprint = await video.evaluate(async ({ currentSrc }) => {
      const bytes = await (await fetch(currentSrc)).arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    });
    assert.equal(fingerprint, sha256);
    if (!forceFallback) {
      assert.equal(await page.evaluate(() => typeof Uint8Array.fromBase64), 'function');
      await page.getByRole('button', { name: /^Jump to 00:00:04:12/ }).click();
      await expect(page.getByTestId('timecode')).toHaveText('00:00:04:12');
      const draft = page.getByRole('textbox', { name: 'New note' });
      await draft.fill('Keep this unsaved draft.');
      const refresh = page.getByRole('button', { name: 'Check approval' });
      await refresh.click();
      await expect.poll(() => page.evaluate(() => globalThis.__perf.calls.getReview)).toBe(2);
      await expect(refresh).toBeEnabled();
      assert(await video.evaluate((element) => element === document.querySelector('video')));
      await expect(page.getByTestId('timecode')).toHaveText('00:00:04:12');
      await expect(draft).toHaveValue('Keep this unsaved draft.');
      const canvas = page.getByTestId('annotation-canvas');
      for (const tool of ['Rectangle', 'Ellipse', 'Arrow', 'Freehand', 'Pin']) {
        await page.getByRole('button', { name: tool, exact: true }).click();
        await canvas.scrollIntoViewIfNeeded();
        const stage = await canvas.boundingBox();
        assert(stage);
        await page.mouse.move(stage.x + stage.width * 0.2, stage.y + stage.height * 0.2);
        await page.mouse.down();
        if (tool !== 'Pin') await page.mouse.move(stage.x + stage.width * 0.43, stage.y + stage.height * 0.5, { steps: 12 });
        await page.mouse.up();
        await expect(page.getByText(`${tool} attached`)).toBeVisible();
        await page.getByRole('button', { name: 'Clear annotation' }).click();
      }
      await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
      await canvas.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.getByText('Rectangle attached')).toBeVisible();
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
}

async function compare(page, before, after) {
  const pngs = await Promise.all([before, after].map(async (path) => (await readFile(path)).toString('base64')));
  return page.evaluate(async (pngs) => {
    const [a, b] = await Promise.all(pngs.map(async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return { width: img.width, height: img.height, pixels: ctx.getImageData(0, 0, img.width, img.height).data };
    }));
    if (a.width !== b.width || a.height !== b.height) return { before: [a.width, a.height], after: [b.width, b.height] };
    let changed = 0;
    let aboveNoise = 0;
    let maxDelta = 0;
    let maxVisibleDelta = 0;
    let left = a.width, top = a.height, right = 0, bottom = 0;
    for (let i = 0; i < a.pixels.length; i += 4) {
      const delta = Math.max(...[0, 1, 2, 3].map((channel) => Math.abs(a.pixels[i + channel] - b.pixels[i + channel])));
      if (!delta) continue;
      changed++;
      const x = i / 4 % a.width;
      const y = Math.floor(i / 4 / a.width);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      maxDelta = Math.max(maxDelta, delta);
      for (let channel = 0; channel < 3; channel++) {
        const visible = (pixels) => 255 + (pixels[i + channel] - 255) * pixels[i + 3] / 255;
        maxVisibleDelta = Math.max(maxVisibleDelta, Math.abs(visible(a.pixels) - visible(b.pixels)));
      }
      if (delta > 2) aboveNoise++;
    }
    const singleRasterEdge = changed <= 32 && (left === right || top === bottom) && maxDelta <= 24 && maxVisibleDelta <= 12;
    return { changed, aboveNoise, pixels: a.width * a.height, bounds: changed ? [left, top, right, bottom] : undefined,
      maxDelta, maxVisibleDelta, matches: aboveNoise === 0 || singleRasterEdge };
  }, pngs);
}

try {
  for (const entry of ['project', 'issue']) {
    for (const width of [340, 480, 760, 1000]) {
      for (const scheme of ['light', 'dark']) {
        const { page, scripts } = await pageFor(entry, width, scheme, 4174);
        if (entry === 'issue') {
          await page.getByRole('button', { name: /^Jump to 00:00:04:12/ }).click();
          await page.waitForFunction(() => document.querySelector('video').currentTime > 4.5 && !document.querySelector('video').seeking);
        }
        const name = `${entry}-${width}-${scheme}.png`;
        const path = resolve(output, name);
        await page.screenshot({ path, fullPage: true, animations: 'disabled' });
        sizes[entry] = { scripts: [...scripts].sort(), calls: await page.evaluate(() => globalThis.__perf.calls) };
        if (entry === 'issue') {
          const standalone = `issue-panel-${width}-${scheme}.png`;
          await copyFile(resolve('screenshots', standalone), resolve(standaloneShots, standalone));
        }
        if (phase === 'after') {
          screenshots[name] = await compare(page, resolve(output, '../before', name), path);
          if (entry === 'issue') {
            const standalone = `issue-panel-${width}-${scheme}.png`;
            screenshots[`standalone/${standalone}`] = await compare(page, resolve(output, '../before/standalone', standalone), resolve(standaloneShots, standalone));
          }
        }
        await page.close();
      }
    }
  }
  const { page } = await pageFor('issue', 1000, 'light', 4175);
  await page.keyboard.press('l');
  const playback = await page.evaluate(async () => {
    const video = document.querySelector('video');
    if (video.paused) await new Promise((done) => video.addEventListener('playing', done, { once: true }));
    const before = video.currentTime;
    const start = performance.now();
    globalThis.__perf.setActive(true);
    await new Promise((done) => setTimeout(done, 3000));
    globalThis.__perf.setActive(false);
    return { ...globalThis.__perf.read(), elapsedMs: performance.now() - start, playedSeconds: video.currentTime - before };
  });
  assert(playback.playedSeconds > 2.8, 'Video did not play for the measurement window');
  await writeFile(resolve(output, 'browser.json'), JSON.stringify({ assets, initial: sizes, playback, screenshots }, null, 2));
  console.log(JSON.stringify({ initial: sizes, playback, screenshots }, null, 2));
  assert(Object.values(screenshots).every((shot) => shot.matches), 'Screenshot difference exceeded raster noise');
  if (phase !== 'before') {
    await checkAttachmentAndDrawing();
    console.log('Attachment hashes, review refresh, and pointer and keyboard drawing passed.');
  }
} finally {
  await browser.close();
  await Promise.all([server.close(), probed.close()]);
}
