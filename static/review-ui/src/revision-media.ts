import { captionSamples, compareRegion, cutSamplesSchema, frameCenterMs, frameDistance, frameHash, frameToMs, indexShotHashes, matchIndexedShot, MAX_WINDOWS, msToFrame, parseVtt, WINDOW_MS } from '@framemark/core';
import type { CutSamples, Note, Version } from '@framemark/core';
import { draw } from './annotation';
import { categoryColors } from './ui';
import type { Media } from './media';

export { inspectMp4 } from '@framemark/core';

function mediaEvent(video: HTMLVideoElement, event: 'loadedmetadata' | 'loadeddata' | 'seeked', signal: AbortSignal, start: () => void) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    function cleanup() {
      video.removeEventListener(event, ready);
      video.removeEventListener('error', fail);
      signal.removeEventListener('abort', fail);
    }
    function ready() { cleanup(); resolve(); }
    function fail() { cleanup(); reject(signal.aborted ? signal.reason : new Error(
      'This browser cannot play the video codec. Export an H.264 MP4 with a constant frame rate.')); }
    video.addEventListener(event, ready);
    video.addEventListener('error', fail);
    signal.addEventListener('abort', fail);
    try { start(); } catch { fail(); }
  });
}

async function comparisonBlob(media: Media, signal: AbortSignal): Promise<Blob> {
  if (media.blob) return media.blob;
  const response = await fetch(media.url, { signal });
  if (!response.ok) throw new Error('This cut could not be loaded for frame comparison.');
  return response.blob();
}

async function reader(media: Media, signal: AbortSignal) {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;
  video.setAttribute('aria-hidden', 'true');
  video.style.cssText = 'position: fixed; width: 1px; height: 1px; pointer-events: none; opacity: 0';
  // Each decoder owns its URL so closing another player cannot interrupt an active seek.
  const blob = await comparisonBlob(media, signal);
  const url = URL.createObjectURL(blob);
  document.body.append(video);
  const loadSignal = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
  function close() {
    release(video);
    video.remove();
    URL.revokeObjectURL(url);
  }
  try {
    await mediaEvent(video, 'loadeddata', loadSignal, () => { video.src = url; });
    return {
      async seek(timeMs: number) {
        const time = Math.max(0, Math.min(timeMs / 1000, video.duration - 0.002));
        if (Math.abs(time - video.currentTime) > 0.0001 || video.readyState < 2) {
          await mediaEvent(video, 'seeked', AbortSignal.any([signal, AbortSignal.timeout(3_000)]), () => { video.currentTime = time; });
        }
      },
      paint(context: CanvasRenderingContext2D) {
        context.drawImage(video, 0, 0, context.canvas.width, context.canvas.height);
      },
      close,
    };
  } catch (failure) { close(); throw failure; }
}

type Reader = Awaited<ReturnType<typeof reader>>;

// Both decoders must finish their current work before another source uses the target decoder.
async function finishBoth<A, B>(before: Promise<A>, after: Promise<B>): Promise<[A, B]> {
  const [first, second] = await Promise.allSettled([before, after]);
  if (first.status === 'rejected') throw first.reason;
  if (second.status === 'rejected') throw second.reason;
  return [first.value, second.value];
}

function context(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const rendering = canvas.getContext('2d', { willReadFrequently: true });
  if (!rendering) throw new Error('Frame sampling is unavailable.');
  return rendering;
}

function preview(rendering: CanvasRenderingContext2D, note: Note) {
  if (note.shape) draw(rendering, note.shape, categoryColors[note.category], 1, 1);
  return rendering.canvas.toDataURL('image/jpeg', 0.82);
}

export async function notePreviews(media: Media, cut: Version, notes: Note[], signal: AbortSignal) {
  const video = await reader(media, signal);
  try {
    const rendering = context(384, 216);
    const previews = [];
    for (const note of notes) {
      await video.seek(frameCenterMs(note.frame, cut.fps));
      video.paint(rendering);
      previews.push(preview(rendering, note));
    }
    return previews;
  } finally { video.close(); }
}

export interface TriageMatch { frame?: number; before: string; after?: string; changed?: boolean; match?: number }

interface FrameSample { frame: number; hash: string }

async function indexFrames(video: Reader, cut: Version, step: number, signal: AbortSignal) {
  const rendering = context(9, 8);
  const frames: FrameSample[] = [];
  const boundaries = new Map<number, number>();
  async function hashAt(frame: number) {
    signal.throwIfAborted();
    await video.seek(frameCenterMs(frame, cut.fps));
    video.paint(rendering);
    return frameHash(rendering.getImageData(0, 0, 9, 8).data);
  }
  for (let time = 0; time < cut.durationMs; time += step) {
    const frame = msToFrame(time, cut.fps);
    frames.push({ frame, hash: await hashAt(frame) });
  }
  return {
    shots: indexShotHashes(frames.map(({ hash }) => hash)),
    async boundaryTime(index: number) {
      const cached = boundaries.get(index);
      if (cached !== undefined) return cached;
      const outgoing = frames[index - 1]!;
      const incoming = frames[index]!;
      let low = outgoing.frame;
      let high = incoming.frame;
      // The coarse samples bracket the cut. Find the first frame of the incoming shot.
      while (low + 1 < high) {
        const middle = Math.floor((low + high) / 2);
        const hash = await hashAt(middle);
        if (frameDistance(hash, incoming.hash) < frameDistance(hash, outgoing.hash)) high = middle;
        else low = middle;
      }
      const time = frameToMs(high, cut.fps);
      boundaries.set(index, time);
      return time;
    },
  };
}

export async function startTriageScan(afterMedia: Media, target: Version, signal: AbortSignal) {
  const after = await reader(afterMedia, signal);
  const targetIndexes = new Map<number, Awaited<ReturnType<typeof indexFrames>>>();
  async function targetIndex(step: number) {
    const cached = targetIndexes.get(step);
    if (cached) return cached;
    const index = await indexFrames(after, target, step, signal);
    targetIndexes.set(step, index);
    return index;
  }

  async function scan(beforeMedia: Media, source: Version, notes: Note[], onMatch: (id: string, match: TriageMatch) => void) {
    const before = await reader(beforeMedia, signal);
    try {
      const step = Math.max(500, Math.ceil(Math.max(source.durationMs, target.durationMs) / 360 / 250) * 250);
      const [oldIndex, newIndex] = await finishBoth(indexFrames(before, source, step, signal), targetIndex(step));
      const shots = new Map<number, ReturnType<typeof matchIndexedShot>>();
      const left = context(384, 216);
      const right = context(384, 216);
      const width = left.canvas.width;
      const height = left.canvas.height;
      for (const note of notes) {
        signal.throwIfAborted();
        const anchor = Math.min(oldIndex.shots.hashes.length - 1, Math.floor(note.tInMs / step));
        if (!shots.has(anchor)) shots.set(anchor, matchIndexedShot(oldIndex.shots, newIndex.shots, anchor, step));
        const shot = shots.get(anchor);
        let shift = shot ? (shot.index - anchor) * step : 0;
        if (shot?.boundary) {
          const [from, to] = await finishBoth(
            oldIndex.boundaryTime(shot.boundary.before), newIndex.boundaryTime(shot.boundary.after),
          );
          shift = to - from;
        }
        if (!shot) {
          await before.seek(frameCenterMs(note.frame, source.fps));
          before.paint(left);
          onMatch(note.id, { before: preview(left, note) });
          continue;
        }
        const frame = Math.min(Math.ceil(target.durationMs / frameToMs(1, target.fps)) - 1,
          msToFrame(Math.max(0, frameCenterMs(note.frame, source.fps) + shift), target.fps));
        await finishBoth(before.seek(frameCenterMs(note.frame, source.fps)), after.seek(frameCenterMs(frame, target.fps)));
        before.paint(left);
        after.paint(right);
        const region = note.region;
        const x = region ? Math.max(0, Math.min(width - 2, Math.floor(region.x * width) - (region.width ? 0 : 8))) : 0;
        const y = region ? Math.max(0, Math.min(height - 2, Math.floor(region.y * height) - (region.height ? 0 : 8))) : 0;
        const w = region ? Math.max(2, Math.min(width - x, Math.ceil(region.width * width) || 16)) : width;
        const h = region ? Math.max(2, Math.min(height - y, Math.ceil(region.height * height) || 16)) : height;
        const inside = note.shape?.kind === 'ellipse' ? (pixel: number) =>
          ((pixel % w + 0.5 - w / 2) / (w / 2)) ** 2 + ((Math.floor(pixel / w) + 0.5 - h / 2) / (h / 2)) ** 2 <= 1 : undefined;
        const difference = compareRegion(left.getImageData(x, y, w, h).data, right.getImageData(x, y, w, h).data, inside);
        onMatch(note.id, { frame, ...difference, before: preview(left, note), after: preview(right, note) });
      }
    } finally { before.close(); }
  }
  return { scan, close: after.close };
}

function release(video: HTMLVideoElement) {
  video.removeAttribute('src');
  video.load();
}

export async function readLocalDuration(url: string, signal: AbortSignal) {
  const video = document.createElement('video');
  video.preload = 'metadata';
  try {
    await mediaEvent(video, 'loadedmetadata', AbortSignal.any([signal, AbortSignal.timeout(8_000)]), () => { video.src = url; });
    if (!video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0) {
      throw new Error('This video has no readable video track. Export it as an H.264 MP4.');
    }
    return { durationMs: video.duration * 1000, width: video.videoWidth, height: video.videoHeight };
  } finally { release(video); }
}

export async function fingerprint(blob: Blob) {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return 'sha256:' + Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sampleVideo(url: string, version: Version, signal: AbortSignal) {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  const rendering = context(9, 8);
  const { width, height } = rendering.canvas;
  try {
    await mediaEvent(video, 'loadedmetadata', signal, () => { video.src = url; });
    if (!video.videoWidth || !Number.isFinite(video.duration) || Math.abs(video.duration * 1000 - version.durationMs) > 50) {
      throw new Error('The cut duration could not be verified.');
    }
    const frames: CutSamples['frames'] = [];
    for (let start = 0; start < version.durationMs; start += WINDOW_MS) {
      const length = Math.min(WINDOW_MS, version.durationMs - start);
      const hashes: [string, string, string] = ['', '', ''];
      for (const [index, fraction] of [0.15, 0.5, 0.85].entries()) {
        const time = Math.min((start + fraction * length) / 1000, video.duration - 0.001);
        await mediaEvent(video, 'seeked', signal, () => { video.currentTime = Math.max(0, time); });
        if (video.readyState < 2) throw new Error('A sample frame could not be decoded.');
        rendering.drawImage(video, 0, 0, width, height);
        hashes[index] = frameHash(rendering.getImageData(0, 0, width, height).data);
      }
      frames.push(hashes);
    }
    return frames;
  } finally { release(video); }
}

export async function sampleCut(media: Media, version: Version, signal: AbortSignal): Promise<CutSamples> {
  if (version.durationMs > MAX_WINDOWS * WINDOW_MS) throw new Error('This cut is too long for change detection.');
  let vtt = version.captionsVtt;
  if (media.captions) {
    const response = await fetch(media.captions, { signal });
    if (!response.ok) throw new Error('Caption track could not be loaded.');
    vtt = await response.text();
  }
  const parsed = vtt ? parseVtt(vtt) : undefined;
  if (parsed?.errors.length) throw new Error('Caption track could not be compared.');
  const frames = await sampleVideo(media.url, version, AbortSignal.any([signal, AbortSignal.timeout(8_000)]));
  return cutSamplesSchema.parse({ frames, captions: captionSamples(parsed?.cues ?? []) });
}
