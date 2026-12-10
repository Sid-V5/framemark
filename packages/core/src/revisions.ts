import { z } from 'zod';
import { frameToMs, msToFrame } from './timecode.js';
import type { CaptionCue } from './captions.js';
import type { Note, Version } from './model.js';

export const WINDOW_MS = 1_000;
export const MAX_WINDOWS = 90;
export const SAMPLES_PER_WINDOW = 3;
const hash = z.string().regex(/^[0-9a-f]{22}$/);
export const cutSamplesSchema = z.object({
  frames: z.array(z.tuple([hash, hash, hash])).min(1).max(MAX_WINDOWS),
  captions: z.array(z.tuple([z.number().nonnegative(), z.number().positive(), z.string().max(2_000)])).max(400),
});
export type CutSamples = z.infer<typeof cutSamplesSchema>;

export function captionSamples(cues: CaptionCue[]): CutSamples['captions'] {
  return cues.map(({ startMs, endMs, text }) => [startMs, endMs, text.replace(/\s+/g, ' ').trim()]);
}

// 64 horizontal luma comparisons and mean RGB. The mean also catches solid-color edits.
export function frameHash(pixels: Uint8ClampedArray): string {
  const luma = (index: number) => 3 * pixels[index]! + 6 * pixels[index + 1]! + pixels[index + 2]!;
  let bits = '';
  let nibble = 0;
  const rgb = [0, 0, 0];
  for (let pixel = 0; pixel < 72; pixel++) {
    for (let channel = 0; channel < 3; channel++) rgb[channel]! += pixels[pixel * 4 + channel]!;
    if (pixel % 9 === 8) continue;
    nibble = (nibble << 1) | Number(luma(pixel * 4) > luma(pixel * 4 + 4));
    if (pixel % 9 === 3 || pixel % 9 === 7) {
      bits += nibble.toString(16);
      nibble = 0;
    }
  }
  return bits + rgb.map((sum) => Math.round(sum / 72).toString(16).padStart(2, '0')).join('');
}

type FrameHash = [high: number, low: number, red: number, green: number, blue: number];
const popcount = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

function decodeHash(hash: string): FrameHash {
  return [parseInt(hash.slice(0, 8), 16), parseInt(hash.slice(8, 16), 16),
    parseInt(hash.slice(16, 18), 16), parseInt(hash.slice(18, 20), 16), parseInt(hash.slice(20, 22), 16)];
}

function hashBits(before: FrameHash, after: FrameHash) {
  const high = before[0] ^ after[0];
  const low = before[1] ^ after[1];
  let bits = 0;
  for (let shift = 0; shift < 32; shift += 4) bits += popcount[(high >>> shift) & 15]! + popcount[(low >>> shift) & 15]!;
  return bits;
}

export function frameDistance(before: string, after: string) {
  return distance(decodeHash(before), decodeHash(after));
}

function distance(before: FrameHash, after: FrameHash) {
  const color = Math.abs(before[2] - after[2]) + Math.abs(before[3] - after[3]) + Math.abs(before[4] - after[4]);
  return hashBits(before, after) / 64 * 0.7 + color / 765 * 0.3;
}

function frameChanged(before: string, after: string) {
  const a = decodeHash(before);
  const b = decodeHash(after);
  return hashBits(a, b) >= 6 || Math.max(Math.abs(a[2] - b[2]), Math.abs(a[3] - b[3]), Math.abs(a[4] - b[4])) >= 12;
}

const MAX_FRAME_DISTANCE = 0.23;
const SHOT_CUT_DISTANCE = 0.18;

export function indexShotHashes(samples: readonly string[]) {
  const hashes = samples.map(decodeHash);
  const cuts: number[] = [];
  for (let index = 1; index < hashes.length; index++) {
    if (distance(hashes[index - 1]!, hashes[index]!) >= SHOT_CUT_DISTANCE) cuts.push(index);
  }
  return { hashes, cuts };
}

interface ShotMatch {
  index: number;
  boundary?: { before: number; after: number };
}

export function matchShot(before: readonly string[], after: readonly string[], anchor: number, stepMs: number): ShotMatch | undefined {
  return matchIndexedShot(indexShotHashes(before), indexShotHashes(after), anchor, stepMs);
}

export function matchIndexedShot(source: ReturnType<typeof indexShotHashes>, target: ReturnType<typeof indexShotHashes>,
  anchor: number, stepMs: number): ShotMatch | undefined {
  const { hashes: before, cuts: sourceCuts } = source;
  const { hashes: after, cuts: targetCuts } = target;
  const reference = before[anchor];
  if (!reference) return undefined;
  const offsets = [-4000, -3000, -2000, -1250, -750, -250, 0, 250, 750, 1250, 2000, 3000]
    .map((ms) => Math.round(ms / stepMs)).filter((offset, index, all) => all.indexOf(offset) === index);
  let best: { index: number; score: number; distance: number } | undefined;
  const scores = new Map<number, { score: number; distance: number }>();
  for (let index = 0; index < after.length; index++) {
    const frameDelta = distance(reference, after[index]!);
    if (frameDelta > MAX_FRAME_DISTANCE) continue;
    let total = frameDelta * 2;
    let weight = 2;
    for (const offset of offsets) {
      if (!offset || !before[anchor + offset]) continue;
      const neighbor = after[index + offset];
      total += neighbor ? distance(before[anchor + offset]!, neighbor) : 0.22;
      weight++;
    }
    const score = total / weight + Math.min(0.003, Math.abs(index - anchor) * 0.00005);
    scores.set(index, { score, distance: frameDelta });
    if (!best || score < best.score) best = { index, score, distance: frameDelta };
  }
  if (!best || best.score > 0.24) return undefined;

  const leading = sourceCuts.filter((index) => index <= anchor).at(-1);
  const trailing = sourceCuts.find((index) => index > anchor);
  // When a shot was shortened, its end can stay put while its start moves.
  // Preserve the note's position relative to the start whenever it can be matched.
  for (const sourceCut of [leading, trailing]) {
    if (sourceCut === undefined) continue;
    let aligned: { index: number; cut: number; score: number } | undefined;
    for (const cut of targetCuts) {
      const index = anchor + cut - sourceCut;
      const candidate = scores.get(index);
      if (!candidate || candidate.distance > best.distance + 0.055 || candidate.score > best.score + 0.065) continue;
      if (targetCuts.some((edge) => edge > Math.min(index, cut) && edge < Math.max(index, cut))) continue;
      const outgoing = distance(before[sourceCut - 1]!, after[cut - 1]!);
      const incoming = distance(before[sourceCut]!, after[cut]!);
      if (Math.max(outgoing, incoming) > 0.16) continue;
      const score = (outgoing + incoming) / 2 + candidate.score / 3;
      if (!aligned || score < aligned.score) aligned = { index, cut, score };
    }
    if (aligned) return { index: aligned.index, boundary: { before: sourceCut, after: aligned.cut } };
  }
  return { index: best.index };
}

export function compareRegion(before: Uint8ClampedArray, after: Uint8ClampedArray, include?: (index: number) => boolean) {
  let significant = 0;
  let pixels = 0;
  for (let offset = 0; offset < before.length; offset += 4) {
    if (include && !include(offset / 4)) continue;
    pixels++;
    const difference = Math.max(Math.abs(before[offset]! - after[offset]!),
      Math.abs(before[offset + 1]! - after[offset + 1]!), Math.abs(before[offset + 2]! - after[offset + 2]!));
    if (difference >= 26) significant++;
  }
  const changed = pixels ? significant / pixels : 0;
  return { changed: changed >= 0.025, match: Math.round(100 * (1 - changed)) };
}

export function changedWindows(before: CutSamples, after: CutSamples, beforeMs: number, afterMs: number): number[] | null {
  if (before.frames.length !== Math.ceil(beforeMs / WINDOW_MS) || after.frames.length !== Math.ceil(afterMs / WINDOW_MS)) return null;
  const windows = Math.max(before.frames.length, after.frames.length);
  const changed: number[] = [];
  for (let index = 0; index < windows; index++) {
    const start = index * WINDOW_MS;
    const end = start + WINDOW_MS;
    const captions = (cut: CutSamples) => JSON.stringify(cut.captions.filter(([from, to]) => from < end && to > start)
      .map(([from, to, text]) => [Math.max(from, start), Math.min(to, end), text]).sort());
    const left = before.frames[index];
    const right = after.frames[index];
    if (!left || !right || Math.min(end, beforeMs) !== Math.min(end, afterMs)
      || left.some((hash, sample) => frameChanged(hash, right[sample]!)) || captions(before) !== captions(after)) {
      changed.push(index);
    }
  }
  return changed;
}

export function carryTiming(source: Note, target: Version, requestedFrame?: number) {
  const frame = requestedFrame ?? msToFrame(source.tInMs, target.fps);
  const tInMs = frameToMs(frame, target.fps);
  if (frame > 0xffff_ffff || tInMs >= target.durationMs) throw new Error('Choose a timecode inside the comparison cut.');
  return { frame, tInMs, tOutMs: Math.min(tInMs + source.tOutMs - source.tInMs, target.durationMs) };
}
