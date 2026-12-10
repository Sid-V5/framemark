export const FRAME_RATES = [23.976, 24, 25, 29.97, 30] as const;
export type FrameRate = (typeof FRAME_RATES)[number];

const rates = {
  23.976: [24_000, 1_001, 24],
  24: [24, 1, 24],
  25: [25, 1, 25],
  29.97: [30_000, 1_001, 30],
  30: [30, 1, 30],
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

function checkDropFrame(fps: FrameRate, dropFrame: boolean) {
  if (dropFrame && fps !== 29.97) throw new RangeError('Drop-frame requires 29.97 fps');
}

export function formatTimecode(frame: number, fps: FrameRate, dropFrame = false): string {
  frameToMs(frame, fps);
  checkDropFrame(fps, dropFrame);
  const nominal = rates[fps][2];
  const dayFrames = dropFrame ? 2_589_408 : nominal * 86_400;
  let numbered = frame % dayFrames;
  if (dropFrame) {
    const tenMinuteBlocks = Math.floor(numbered / 17_982);
    const remaining = numbered % 17_982;
    numbered += 18 * tenMinuteBlocks + 2 * Math.max(0, Math.floor((remaining - 2) / 1_798));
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
  if (h > 23 || m > 59 || s > 59 || f >= nominal || (drop && m % 10 !== 0 && s === 0 && f < 2)) {
    throw new RangeError('Invalid SMPTE frame label');
  }
  const minutes = h * 60 + m;
  return (minutes * 60 + s) * nominal + f - (drop ? 2 * (minutes - Math.floor(minutes / 10)) : 0);
}
