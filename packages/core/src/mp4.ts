import { FRAME_RATES } from './timecode.js';
import type { FrameRate } from './timecode.js';

type Box = { type: string; start: number; end: number; data: number };
const typeAt = (view: DataView, offset: number) =>
  String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset, 4));

function boxAt(view: DataView, start: number, end: number): Box {
  if (start + 8 > view.byteLength) throw new Error('The video header is incomplete.');
  const size = view.getUint32(start);
  const header = size === 1 ? 16 : 8;
  const length = size === 1 ? Number(view.getBigUint64(start + 8)) : size || end - start;
  if (!Number.isSafeInteger(length) || length < header || length > end - start) throw new Error('The video header is invalid.');
  return { type: typeAt(view, start + 4), start, data: start + header, end: start + length };
}

function* boxes(view: DataView, start: number, end: number) {
  while (start + 8 <= end) {
    const box = boxAt(view, start, end);
    yield box;
    start = box.end;
  }
}

function child(view: DataView, parent: Box | undefined, type: string) {
  if (!parent) return undefined;
  for (const box of boxes(view, parent.data, parent.end)) if (box.type === type) return box;
}

function timing(view: DataView, box: Box | undefined) {
  if (!box) return;
  const long = view.getUint8(box.data) === 1;
  const at = box.data + (long ? 20 : 12);
  if (at + (long ? 12 : 8) > box.end) return;
  const scale = view.getUint32(at);
  const ticks = long ? Number(view.getBigUint64(at + 4)) : view.getUint32(at + 4);
  return { scale, durationMs: scale > 0 ? ticks * 1000 / scale : undefined };
}

export interface Mp4Metadata {
  width?: number;
  height?: number;
  durationMs?: number;
  fps?: FrameRate;
  measuredFps?: number;
  variable: boolean;
  codec?: string;
}

export function parseMovieHeader(view: DataView): Mp4Metadata {
  const movie = boxAt(view, 0, view.byteLength);
  const movieTiming = timing(view, child(view, movie, 'mvhd'));
  for (const track of boxes(view, movie.data, movie.end)) {
    if (track.type !== 'trak') continue;
    const media = child(view, track, 'mdia');
    const handler = child(view, media, 'hdlr');
    if (!handler || handler.end < handler.data + 12 || typeAt(view, handler.data + 8) !== 'vide') continue;
    const mediaTiming = timing(view, child(view, media, 'mdhd'));
    const sampleTable = child(view, child(view, media, 'minf'), 'stbl');
    const samples = child(view, sampleTable, 'stts');
    const description = child(view, sampleTable, 'stsd');
    const codec = description && description.end >= description.data + 16 ? typeAt(view, description.data + 12) : undefined;
    const header = child(view, track, 'tkhd');
    let width: number | undefined;
    let height: number | undefined;
    if (header && header.end - header.data >= (view.getUint8(header.data) === 1 ? 96 : 84)) {
      const widthOffset = header.data + (view.getUint8(header.data) === 1 ? 88 : 76);
      width = Math.round(view.getUint32(widthOffset) / 65536) || undefined;
      height = Math.round(view.getUint32(widthOffset + 4) / 65536) || undefined;
      if (view.getInt32(widthOffset - 36) === 0 && view.getInt32(widthOffset - 20) === 0) [width, height] = [height, width];
    }
    let count = 0;
    let ticks = 0;
    let min = Infinity;
    let max = 0;
    if (samples && samples.data + 8 <= samples.end) {
      const entries = view.getUint32(samples.data + 4);
      if (samples.data + 8 + entries * 8 > samples.end) throw new Error('The frame timing table is incomplete.');
      for (let index = 0; index < entries; index += 1) {
        const at = samples.data + 8 + index * 8;
        const frames = view.getUint32(at);
        const delta = view.getUint32(at + 4);
        if (!frames || !delta) continue;
        count += frames;
        ticks += frames * delta;
        min = Math.min(min, delta);
        max = Math.max(max, delta);
      }
    }
    const measuredFps = count && ticks && mediaTiming?.scale ? count * mediaTiming.scale / ticks : undefined;
    const fps = measuredFps ? FRAME_RATES.find((rate) => Math.abs(rate - measuredFps) / rate < 0.0005) : undefined;
    return { width, height, codec, durationMs: movieTiming?.durationMs || mediaTiming?.durationMs,
      fps, measuredFps, variable: max - min > 1 };
  }
  throw new Error('There is no video track in this file.');
}

export async function inspectMp4(file: Blob) {
  for (let offset = 0; offset + 8 <= file.size;) {
    const view = new DataView(await file.slice(offset, offset + 16).arrayBuffer());
    const box = boxAt(view, 0, file.size - offset);
    if (box.type === 'moov') {
      if (box.end > 32 * 1024 * 1024) throw new Error('The MP4 or MOV header is too large to inspect.');
      return parseMovieHeader(new DataView(await file.slice(offset, offset + box.end).arrayBuffer()));
    }
    offset += box.end;
  }
  throw new Error('The MP4 or MOV file is missing its movie header.');
}
