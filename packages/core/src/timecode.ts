export const FRAME_RATES = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60] as const;
export type FrameRate = (typeof FRAME_RATES)[number];

const rates = {
  23.976: [24_000, 1_001, 24],
  24: [24, 1, 24],
  25: [25, 1, 25],
  29.97: [30_000, 1_001, 30],
  30: [30, 1, 30],
  50: [50, 1, 50],
  59.94: [60_000, 1_001, 60],
  60: [60, 1, 60],
} as const;

export function frameToMs(frame: number, fps: FrameRate): number {
  if (!Number.isSafeInteger(frame) || frame < 0) throw new RangeError('Expected a nonnegative frame index');
  const [numerator, denominator] = rates[fps];
  return (frame * denominator * 1_000) / numerator;
}

export function frameCenterMs(frame: number, fps: FrameRate): number {
  return (frameToMs(frame, fps) + frameToMs(frame + 1, fps)) / 2;
}

export function msToFrame(ms: number, fps: FrameRate): number {
  if (!Number.isFinite(ms) || ms < 0) throw new RangeError('Expected nonnegative milliseconds');
  const [numerator, denominator] = rates[fps];
  const index = (ms * numerator) / (denominator * 1_000);
  return Math.floor(index + Number.EPSILON * index * 2);
}

function dropCount(fps: FrameRate): number {
  if (fps === 29.97) return 2;
  if (fps === 59.94) return 4;
  return 0;
}

function checkDropFrame(fps: FrameRate, dropFrame: boolean) {
  if (dropFrame && !dropCount(fps)) throw new RangeError('Drop-frame requires 29.97 or 59.94 fps');
}

export function formatTimecode(frame: number, fps: FrameRate, dropFrame = false): string {
  frameToMs(frame, fps);
  checkDropFrame(fps, dropFrame);
  const nominal = rates[fps][2];
  const drops = dropFrame ? dropCount(fps) : 0;
  const tenMinuteActual = nominal * 600 - drops * 9;
  const dayFrames = drops ? 144 * tenMinuteActual : nominal * 86_400;
  let numbered = frame % dayFrames;
  if (drops) {
    const tenMinuteBlocks = Math.floor(numbered / tenMinuteActual);
    const remaining = numbered % tenMinuteActual;
    numbered += drops * 9 * tenMinuteBlocks + drops * Math.max(0, Math.floor((remaining - drops) / (nominal * 60 - drops)));
  }
  const time = [
    Math.floor(numbered / (nominal * 3_600)),
    Math.floor(numbered / (nominal * 60)) % 60,
    Math.floor(numbered / nominal) % 60,
    numbered % nominal,
  ].map((part) => String(part).padStart(2, '0'));
  return time.slice(0, 3).join(':') + (dropFrame ? ';' : ':') + time[3];
}

export function parseTimecode(timecode: string, fps: FrameRate): number {
  const match = /^(\d{2}):(\d{2}):(\d{2})([:;])(\d{2})$/.exec(timecode);
  if (!match) throw new RangeError('Expected SMPTE timecode HH:MM:SS:FF or HH:MM:SS;FF');
  const [, hh, mm, ss, separator, ff] = match;
  const [h, m, s, f] = [Number(hh), Number(mm), Number(ss), Number(ff)];
  const nominal = rates[fps][2];
  const drop = separator === ';';
  checkDropFrame(fps, drop);
  const drops = drop ? dropCount(fps) : 0;
  if (h > 23 || m > 59 || s > 59 || f >= nominal || (drops && m % 10 !== 0 && s === 0 && f < drops)) {
    throw new RangeError('Invalid SMPTE frame label');
  }
  const minutes = h * 60 + m;
  return (minutes * 60 + s) * nominal + f - (drops ? drops * (minutes - Math.floor(minutes / 10)) : 0);
}
