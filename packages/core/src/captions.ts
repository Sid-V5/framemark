export interface CaptionCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface CaptionParseResult {
  cues: CaptionCue[];
  errors: { block: number; message: string }[];
}

function timestamp(value: string, separator: ',' | '.'): number | null {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)([.,])(\d{3})$/.exec(value);
  if (!match || match[4] !== separator || (separator === ',' && !match[1])) return null;
  const ms = ((Number(match[1] ?? 0) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1_000 + Number(match[5]);
  return Number.isSafeInteger(ms) ? ms : null;
}

function parseCaptions(input: string, format: 'vtt' | 'srt'): CaptionParseResult {
  const blocks = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n(?:[ \t]*\n)+/);
  const result: CaptionParseResult = { cues: [], errors: [] };
  if (format === 'vtt' && !/^WEBVTT(?:[ \t].*)?(?:\n|$)/.test(blocks[0] ?? '')) {
    result.errors.push({ block: 1, message: 'Missing WEBVTT header' });
  }
  for (const [i, block] of blocks.entries()) {
    if (!block || (format === 'vtt' && /^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(block))) continue;
    const lines = block.split('\n');
    const timingIndex = lines[0]?.includes('-->') ? 0 : 1;
    const timing = /^\s*(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/.exec(lines[timingIndex] ?? '');
    const separator = format === 'vtt' ? '.' : ',';
    const startMs = timing ? timestamp(timing[1]!, separator) : null;
    const endMs = timing ? timestamp(timing[2]!, separator) : null;
    const text = lines.slice(timingIndex + 1).join('\n').trim();
    if (startMs === null || endMs === null || endMs <= startMs || !text) {
      result.errors.push({ block: i + 1, message: 'Expected valid cue timing and text' });
      continue;
    }
    result.cues.push({ id: timingIndex === 1 ? lines[0]!.trim() : String(i + 1), startMs, endMs, text });
  }
  return result;
}

export const parseVtt = (input: string) => parseCaptions(input, 'vtt');
export const parseSrt = (input: string) => parseCaptions(input, 'srt');

const captionEntities: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', nbsp: ' ', lrm: '', rlm: '',
};

export function captionText(text: string): string {
  return text.replace(/<[^>]*>/g, '').replace(/&([a-z]+);/gi, (entity, name: string) => captionEntities[name] ?? entity);
}

export interface CaptionQcOptions {
  maxCps?: number;
  minDurationMs?: number;
  maxLineLength?: number;
  maxGapMs?: number;
  legalSupers?: readonly { text: string; minDurationMs: number }[];
}

export interface CaptionIssue {
  rule: 'reading-speed' | 'min-duration' | 'line-length' | 'overlap' | 'gap' | 'legal-super';
  cueId?: string;
  startMs: number;
  endMs: number;
  message: string;
}

const length = (text: string) => [...text].length;

export function checkCaptions(cues: readonly CaptionCue[], options: CaptionQcOptions = {}): CaptionIssue[] {
  const { maxCps = 17, minDurationMs = 1_000, maxLineLength = 42, maxGapMs = 2_000, legalSupers = [] } = options;
  const issues: CaptionIssue[] = [];
  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  let coveredUntil: number | undefined;
  for (const cue of sorted) {
    const { id: cueId, startMs, endMs } = cue;
    const duration = endMs - startMs;
    const lines = captionText(cue.text).split('\n');
    const cps = length(lines.join(' ')) * 1_000 / duration;
    const longestLine = Math.max(...lines.map(length));
    const add = (rule: CaptionIssue['rule'], message: string) => issues.push({ rule, cueId, startMs, endMs, message });
    if (cps > maxCps) add('reading-speed', `${cps.toFixed(1)} characters/s exceeds ${maxCps}.`);
    if (duration < minDurationMs) add('min-duration', `${duration} ms is shorter than ${minDurationMs} ms.`);
    if (longestLine > maxLineLength) add('line-length', `${longestLine} characters exceeds ${maxLineLength} per line.`);
    if (coveredUntil !== undefined) {
      if (startMs < coveredUntil) add('overlap', 'Caption overlaps a previous cue.');
      if (startMs - coveredUntil > maxGapMs) {
        issues.push({ rule: 'gap', cueId, startMs: coveredUntil, endMs: startMs, message: 'Gap between captions exceeds the configured limit.' });
      }
    }
    coveredUntil = Math.max(coveredUntil ?? 0, endMs);
  }
  const normalize = (text: string) => captionText(text).toLowerCase().replace(/\s+/g, ' ').trim();
  for (const legal of legalSupers) {
    const matches = sorted.filter((cue) => normalize(cue.text).includes(normalize(legal.text)));
    if (matches.length === 0) {
      issues.push({ rule: 'legal-super', startMs: 0, endMs: 0, message: `Required legal super “${legal.text}” is missing.` });
      continue;
    }
    // Consecutive matching cues form one uninterrupted display interval.
    let span: CaptionCue | undefined;
    for (const cue of matches) {
      if (span && cue.startMs <= span.endMs) span.endMs = Math.max(span.endMs, cue.endMs);
      else {
        if (span) checkLegal(span);
        span = { ...cue };
      }
    }
    if (span) checkLegal(span);

    function checkLegal(cue: CaptionCue) {
      if (cue.endMs - cue.startMs >= legal.minDurationMs) return;
      issues.push({ rule: 'legal-super', cueId: cue.id, startMs: cue.startMs, endMs: cue.endMs,
        message: `“${legal.text}” must be visible for at least ${legal.minDurationMs} ms.` });
    }
  }
  return issues;
}
