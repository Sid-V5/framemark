import { describe, expect, it } from 'vitest';
import {
  FRAME_RATES, captionText, carryTiming, changedWindows, checkApproval, checkCaptions, cutIdentity,
  detectNoteConflicts, exportFixList, frameHash,
  exportPremiereCsv, exportResolveEdl, exportReviewCsv, formatTimecode, frameCenterMs, frameToMs,
  msToFrame, needsWork, noteInputSchema, noteSchema, parseSrt, parseTimecode, parseVtt, shapeRegion,
  shapeSchema, versionSchema,
} from '../src/index.js';
import type { CutSamples, Note, Version } from '../src/index.js';
import seed from '../../../demo-assets/out/notes.json';
import { readFileSync } from 'node:fs';

const region = { x: 0.1, y: 0.2, width: 0.4, height: 0.4 };
const base: Note = {
  id: 'note-a', versionId: 'v1', issueKey: 'DEMO-1', tInMs: 1_000, tOutMs: 2_000, frame: 24, region,
  shape: { kind: 'rect', bounds: region }, body: 'Keep the logo', priority: 'P0', category: 'brand',
  status: 'open', authorAccountId: 'account', createdAt: '2026-12-09T00:00:00Z', history: [],
};
const note = (patch: Partial<Note> = {}): Note => ({ ...base, ...patch });

describe('SMPTE timecode', () => {
  it.each(FRAME_RATES)('round-trips boundaries and frame centers at %s fps', (fps) => {
    for (const frame of [0, 1, 23, 24, 30, 1_799, 1_800, 17_982, 70_001, 1_234_567]) {
      expect(msToFrame(frameToMs(frame, fps), fps)).toBe(frame);
      expect(msToFrame(frameCenterMs(frame, fps), fps)).toBe(frame);
      expect(parseTimecode(formatTimecode(frame, fps), fps)).toBe(frame);
      if (frame) expect(msToFrame(frameToMs(frame, fps) - 0.001, fps)).toBe(frame - 1);
    }
  });
  it('uses exact fractional rates and SMPTE label rollover', () => {
    expect(frameToMs(24_000, 23.976)).toBe(1_001_000);
    expect(frameToMs(30_000, 29.97)).toBe(1_001_000);
    expect(frameCenterMs(0, 25)).toBe(20);
    expect(formatTimecode(24 * 86_400, 24)).toBe('00:00:00:00');
  });
  it.each([
    [0, '00:00:00;00'], [1799, '00:00:59;29'], [1800, '00:01:00;02'], [3598, '00:02:00;02'],
    [17981, '00:09:59;29'], [17982, '00:10:00;00'], [107892, '01:00:00;00'], [2589407, '23:59:59;29'],
  ])('maps DF frame %s to %s', (frame, timecode) => {
    expect(formatTimecode(frame, 29.97, true)).toBe(timecode);
    expect(parseTimecode(timecode, 29.97)).toBe(frame);
  });
  it.each([
    [0, '00:00:00;00'], [3599, '00:00:59;59'], [3600, '00:01:00;04'], [7196, '00:02:00;04'],
    [35963, '00:09:59;59'], [35964, '00:10:00;00'], [215784, '01:00:00;00'], [5178815, '23:59:59;59'],
  ])('maps 59.94 DF frame %s to %s', (frame, timecode) => {
    expect(formatTimecode(frame, 59.94, true)).toBe(timecode);
    expect(parseTimecode(timecode, 59.94)).toBe(frame);
  });
  it('rejects skipped and out-of-range labels', () => {
    for (const timecode of ['1:00:00:00', '24:00:00:00', '00:60:00:00', '00:00:60:00', '00:00:00:30',
      '00:01:00;00', '00:01:00;01']) expect(() => parseTimecode(timecode, 29.97)).toThrow(RangeError);
    for (const timecode of ['00:01:00;00', '00:01:00;03', '00:00:00:60']) {
      expect(() => parseTimecode(timecode, 59.94)).toThrow(RangeError);
    }
    expect(formatTimecode(2_589_408, 29.97, true)).toBe('00:00:00;00');
    expect(formatTimecode(5_178_816, 59.94, true)).toBe('00:00:00;00');
    expect(parseTimecode('00:01:00:00', 29.97)).toBe(1800);
    expect(() => parseTimecode('00:00:00;00', 24)).toThrow('29.97 or 59.94');
    expect(() => formatTimecode(0, 30, true)).toThrow('29.97 or 59.94');
    for (const frame of [-1, Infinity, 0.5]) expect(() => frameToMs(frame, 24)).toThrow(RangeError);
    for (const ms of [-1, Infinity, NaN]) expect(() => msToFrame(ms, 24)).toThrow(RangeError);
  });
});

describe('Note and version schemas', () => {
  it('validates demo notes, defaults history and trims a new body', () => {
    expect(seed.map((item) => noteSchema.parse(item))).toHaveLength(8);
    expect(noteSchema.parse({ ...base, history: undefined }).history).toEqual([]);
    expect(noteInputSchema.parse({ ...base, body: '  Extend the hold  ' }).body).toBe('Extend the hold');
    expect(noteInputSchema.safeParse({ ...base, body: '\t ' }).success).toBe(false);
    expect(noteInputSchema.safeParse({ ...base, tOutMs: 0 }).success).toBe(false);
    expect(noteInputSchema.safeParse({ ...base, region: { ...region, x: 0.9 } }).success).toBe(false);
    expect(noteInputSchema.safeParse({ ...base, region: { ...region, y: 0.9 } }).success).toBe(false);
    expect(noteInputSchema.safeParse({ ...base, region: null, shape: null }).success).toBe(true);
    expect(shapeSchema.safeParse({ kind: 'freehand', points: [] }).success).toBe(false);
    expect(shapeSchema.safeParse({ kind: 'pin', at: { x: -1, y: 0 } }).success).toBe(false);
  });
  it('computes normalized bounds for all tools', () => {
    expect(shapeRegion({ kind: 'rect', bounds: region })).toEqual(region);
    expect(shapeRegion({ kind: 'ellipse', bounds: region })).toEqual(region);
    expect(shapeRegion({ kind: 'pin', at: { x: 0.25, y: 0.5 } })).toEqual({ x: 0.25, y: 0.5, width: 0, height: 0 });
    expect(shapeRegion({ kind: 'arrow', from: { x: 0.75, y: 0.25 }, to: { x: 0.25, y: 0.75 } }))
      .toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(shapeRegion({ kind: 'freehand', points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }, { x: 0.5, y: 0 }] }))
      .toEqual({ x: 0.25, y: 0, width: 0.5, height: 0.5 });
  });
  it('requires a compatible version rate for drop-frame', () => {
    const version = { id: 'v1', assetId: 'a', sourceKind: 'bundled', label: 'Cut v1', ref: 'test', fps: 24, durationMs: 100 };
    expect(versionSchema.safeParse(version).success).toBe(true);
    expect(versionSchema.safeParse({ ...version, dropFrame: true }).success).toBe(false);
    expect(versionSchema.safeParse({ ...version, fps: 29.97, dropFrame: true }).success).toBe(true);
    expect(versionSchema.safeParse({ ...version, fps: 59.94, dropFrame: true }).success).toBe(true);
    expect(versionSchema.safeParse({ ...version, fps: 60 }).success).toBe(true);
    expect(versionSchema.safeParse({ ...version, fps: 48 }).success).toBe(false);
  });
});

describe('Caption parsing and QC', () => {
  it('reads a VTT header, settings, cue IDs and comments', () => {
    const result = parseVtt('\uFEFFWEBVTT example\r\nKind: captions\r\n\r\nNOTE comment\r\nignored\r\n\r\nSTYLE\r\n::cue {color:white}\r\n\r\nREGION\r\nid:main\r\n\r\nintro\r\n00:00.500 --> 00:01.500 align:start\r\n<i>Hello &amp; hi!</i>\r\nagain\r\n\r\n01:00:00.500 --> 01:00:01.500\r\nBye');
    expect(result.errors).toEqual([]);
    expect(result.cues).toEqual([
      { id: 'intro', startMs: 500, endMs: 1500, text: '<i>Hello &amp; hi!</i>\nagain' },
      { id: '6', startMs: 3_600_500, endMs: 3_601_500, text: 'Bye' },
    ]);
    expect(captionText('<i>Hello</i>&nbsp;&lt;&gt;&lrm;&rlm;&unknown;')).toBe('Hello <>&unknown;');
    expect(parseVtt('')).toEqual({ cues: [], errors: [{ block: 1, message: 'Missing WEBVTT header' }] });
  });
  it('reads SRT and reports malformed blocks while keeping valid cues', () => {
    const result = parseSrt('1\n00:00:01,000 --> 00:00:02,000\nLine 1\nLine 2\n\n2\n00:03,000 --> 00:04,000\nShort form\n\n3\n00:00:04.000 --> 00:00:05.000\nBad separator\n\n4\n00:00:05,000 --> 00:00:04,000\nBackwards\n\n5\n00:00:05,000 --> 00:00:06,000\n\nBad row\n\n6\n999999999999999999:00:00,000 --> 999999999999999999:00:01,000\nOverflow');
    expect(result.cues).toEqual([{ id: '1', startMs: 1000, endMs: 2000, text: 'Line 1\nLine 2' }]);
    expect(result.errors.map((error) => error.block)).toEqual([2, 3, 4, 5, 6, 7]);
  });
  it('flags speed, line length, short duration, nesting, gaps and legal appearances', () => {
    const cues = [
      { id: '1', startMs: 0, endMs: 500, text: '<i>abcdefghijklmnopqrstuvwxyz 0123456789 abcdef</i>' },
      { id: '2', startMs: 100, endMs: 200, text: 'Terms apply' },
      { id: '3', startMs: 400, endMs: 2_000, text: 'first\nsecond' },
      { id: '4', startMs: 5_000, endMs: 6_000, text: 'terms apply' },
      { id: '5', startMs: 6_000, endMs: 7_000, text: 'Terms  apply' },
    ];
    const issues = checkCaptions(cues.toReversed(), { legalSupers: [
      { text: 'Terms apply', minDurationMs: 2_000 }, { text: 'Other offer', minDurationMs: 1_500 },
    ] });
    expect(issues.map((issue) => issue.rule)).toEqual([
      'reading-speed', 'min-duration', 'line-length', 'reading-speed', 'min-duration', 'overlap', 'overlap', 'gap', 'legal-super', 'legal-super',
    ]);
    expect(issues.find((issue) => issue.rule === 'gap')).toMatchObject({ startMs: 2_000, endMs: 5_000 });
    expect(issues.filter((issue) => issue.rule === 'legal-super').map((issue) => issue.cueId)).toEqual(['2', undefined]);
    expect(checkCaptions(cues.slice(0, 1), { maxCps: 100, minDurationMs: 300, maxLineLength: 50, maxGapMs: 500 })).toEqual([]);
    expect(checkCaptions([])).toEqual([]);
  });
  it('detects the planted v1 caption and legal issues and clears them in v2', () => {
    const load = (version: number) => parseVtt(readFileSync(new URL(`../../../demo-assets/out/coverline-desk-v${version}.vtt`, import.meta.url), 'utf8'));
    const legalSupers = [{ text: 'Beta', minDurationMs: 3_000 }];
    const first = load(1);
    expect(first.errors).toEqual([]);
    expect(checkCaptions(first.cues, { legalSupers, maxCps: 20 })).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: 'reading-speed', startMs: 12_000, message: expect.stringContaining('23.3') }),
      expect.objectContaining({ rule: 'legal-super', startMs: 21_000, endMs: 21_750 }),
    ]));
    expect(checkCaptions(load(2).cues, { legalSupers, maxCps: 20 })).toEqual([]);
  });
});

describe('Review decisions', () => {
  it('matches opposing keywords only when time, frame region and review scope coincide', () => {
    const conflicts = detectNoteConflicts([
      base,
      note({ id: 'b', tInMs: 1_250, body: 'Replace the logo' }),
      note({ id: 'c', tInMs: 2_000, tOutMs: 2_500, body: 'Remove the logo' }),
      note({ id: 'd', tInMs: 1_300, body: 'Remove the logo', region: { x: 0.51, y: 0, width: 0.2, height: 0.2 } }),
      note({ id: 'f', tInMs: 1_300, body: 'Remove the logo', region: { x: 0.2, y: 0.8, width: 0.2, height: 0.1 } }),
      note({ id: 'g', tInMs: 1_500, body: 'Remove the logo', versionId: 'v2' }),
      note({ id: 'h', tInMs: 1_500, body: 'Remove the logo', issueKey: 'OTHER-1' }),
      note({ id: 'i', tInMs: 1_500, body: 'Remove the logo', status: 'fixed' }),
      note({ id: 'j', tInMs: 2_750, tOutMs: 3_000, body: 'Remove the logo' }),
    ]);
    expect(conflicts).toEqual([{ noteIds: ['note-a', 'b'], tInMs: 1250, tOutMs: 2000, opposingKeywords: ['Keep', 'Replace'] }]);
    expect(detectNoteConflicts([
      note({ id: 'a', body: 'Mute the line', region: null, tOutMs: 1000 }),
      note({ id: 'b', body: 'Unmute the line', status: 'carried', tOutMs: 1000 }),
    ])[0]?.opposingKeywords).toEqual(['Mute', 'Unmute']);
    expect(detectNoteConflicts([note({ id: 'z', body: 'Slow down' }), note({ id: 'a', body: 'Speed up' })])).toHaveLength(1);
  });
});

describe('Revision-bound approval', () => {
  const v1: Version = { id: 'v1', assetId: 'asset', label: 'Opening cut', sourceKind: 'attachment',
    ref: '123', fps: 24, durationMs: 3_000, contentSha256: 'a'.repeat(64) };
  const v2: Version = { ...v1, id: 'v2', label: 'New cut', ref: '124', changeWindows: [1] };
  const v3: Version = { ...v2, id: 'v3', label: 'Latest cut', ref: '125', changeWindows: [] };
  const signed = { versionId: 'v1', identity: 'sha256:' + 'a'.repeat(64), signedAt: '2026-12-09T00:00:00Z' };

  it('requires an explicit matching signature even with zero notes', () => {
    expect(checkApproval([], [], []).allowed).toBe(false);
    expect(checkApproval([v1], [], [])).toMatchObject({ allowed: false, canSign: true });
    expect(checkApproval([v1], [], [{ ...signed, identity: 'jira-attachment:456' }]).allowed).toBe(false);
    expect(checkApproval([v1], [], [signed])).toMatchObject({ allowed: true, signOff: signed, canSign: false });
    expect(checkApproval([v1], [], [signed], false).allowed).toBe(false);
    expect(checkApproval([v1, v2], [], [signed])).toMatchObject({ allowed: false, canSign: true, superseded: { ...signed, supersededBy: 'v2' } });
    expect(cutIdentity({ sourceKind: 'local', ref: 'legacy:filename' })).toBeUndefined();
    expect(cutIdentity({ sourceKind: 'local', ref: 'sha256:' + 'a'.repeat(64) })).toMatch(/^sha256:/);
    expect(cutIdentity({ sourceKind: 'bundled', ref: 'demo', contentSha256: 'a'.repeat(64) })).toMatch(/^sha256:/);
  });

  it('blocks older open P0s and checks only the active copy of a carried note', () => {
    const carried = note({ id: 'carry', versionId: 'v2', status: 'carried', parentNoteId: base.id });
    const other = note({ id: 'minor', versionId: 'v2', priority: 'P1' });
    expect(checkApproval([v1, v2], [base, other], []).blockingNoteIds).toEqual([base.id]);
    expect(checkApproval([v1, v2], [base, other, carried], []).blockingNoteIds).toEqual([carried.id]);
    expect(checkApproval([v1, v2], [base, other, { ...carried, status: 'fixed' }], []).canSign).toBe(true);
    expect(needsWork(note({ status: 'fixed' }))).toBe(false);
  });

  it('selectively re-checks resolved P0s and carries stale checks through later cuts', () => {
    const fixed = note({ status: 'fixed' });
    const unaffected = note({ id: 'untouched', status: 'wontfix', tInMs: 0, tOutMs: 1_000 });
    expect(checkApproval([v1, v2, v3], [fixed, unaffected], []).blockers)
      .toEqual([{ noteId: fixed.id, key: fixed.subtaskKey ?? fixed.issueKey, reason: 'changed' }]);
    expect(checkApproval([v1, v2, { ...v3, changeWindows: null }], [fixed, unaffected], []).blockers)
      .toMatchObject([{ reason: 'unavailable' }, { reason: 'unavailable' }]);
    const verified = { ...fixed, history: [{ versionId: 'v3', result: 'verified' as const, at: signed.signedAt }] };
    expect(checkApproval([v1, v2, v3], [verified, unaffected], []).canSign).toBe(true);
    expect(checkApproval([v1, v2, v3], [{ ...verified,
      history: [...verified.history, { versionId: 'v1', result: 'reopened', at: signed.signedAt }] }], []).blockingNoteIds)
      .toEqual([fixed.id]);
  });

  it('compares sampled frame hashes and caption text or timing per window', () => {
    const flat = frameHash(new Uint8ClampedArray(72 * 4));
    const bright = frameHash(new Uint8ClampedArray(72 * 4).fill(180));
    expect(flat).toBe('0'.repeat(22));
    expect(bright).toBe('0'.repeat(16) + 'b4b4b4');
    const gradient = new Uint8ClampedArray(72 * 4);
    for (let i = 0; i < 72; i++) gradient.fill((8 - i % 9) * 20, i * 4, i * 4 + 3);
    expect(frameHash(gradient)).toBe('f'.repeat(16) + '505050');
    const before: CutSamples = { frames: [[flat, flat, flat], [flat, flat, flat], [flat, flat, flat]],
      captions: [[100, 500, 'Terms apply']] };
    const after: CutSamples = { frames: [[flat, flat, flat], [flat, bright, flat], [flat, flat, flat]],
      captions: [[100, 500, 'Terms and conditions apply']] };
    expect(changedWindows(before, after, 3_000, 3_000)).toEqual([0, 1]);
    expect(changedWindows(before, before, 3_000, 2_900)).toEqual([2]);
    expect(changedWindows(before, { ...after, frames: [] }, 3_000, 3_000)).toBeNull();
  });

  it('re-checks the latest verified P0 interval at the checked cut frame rate', () => {
    const cuts = [{ ...v1, durationMs: 20_000 }, { ...v2, fps: 25 as const, durationMs: 20_000 },
      { ...v3, durationMs: 20_000, changeWindows: [11] }];
    const fixed = note({ tInMs: 4_000, tOutMs: 6_000, status: 'fixed', history: [
      { versionId: 'v2', result: 'fixed', frame: 250, at: signed.signedAt },
    ] });
    expect(checkApproval(cuts, [fixed], []).blockers).toMatchObject([{ noteId: fixed.id, reason: 'changed' }]);
    const verified = { ...fixed, history: [...fixed.history, { versionId: 'v2', result: 'verified' as const, at: signed.signedAt }] };
    expect(checkApproval(cuts, [verified], []).blockers).toMatchObject([{ noteId: fixed.id, reason: 'unavailable' }]);
  });

  it('moves the selected timecode and preserves the note length up to the end of a shorter cut', () => {
    const shortened = { ...v2, fps: 25 as const, durationMs: 700 };
    expect(carryTiming(base, shortened, 10)).toEqual({ frame: 10, tInMs: 400, tOutMs: 700 });
    expect(() => carryTiming(base, shortened)).toThrow('inside the comparison cut');
  });
});

describe('Marker and fix-list exports', () => {
  const options = { fps: 24, title: 'Coverline Desk launch' } as const;
  const second = note({ id: 'later', body: '=SUM(A1:A2), "quoted"\nline', priority: 'P2', subtaskKey: 'DEMO-2', frame: 48, tInMs: 2_000, tOutMs: 2_000 });
  const closed = note({ id: 'closed', body: 'Done', status: 'fixed' });
  it('exports Premiere marker headers, ranges, point markers, escaped text and active notes', () => {
    const csv = exportPremiereCsv([second, closed, base], options);
    expect(csv.split('\r\n')[0]).toBe('Marker Name,Description,In,Out,Duration,Marker Type');
    expect(csv).toContain('[P0] brand · note-a,Keep the logo,00:00:01:00,00:00:02:00,00:00:01:00,Comment');
    expect(csv).toContain('"\'=SUM(A1:A2), ""quoted""\nline",00:00:02:00,00:00:02:00,00:00:00:00,Comment');
    expect(csv).not.toContain('Done');
    const dfCsv = exportPremiereCsv([note({ frame: 1800, tInMs: 60_060, tOutMs: 61_061 })], { fps: 29.97, dropFrame: true });
    expect(dfCsv).toContain('00:01:00;02,00:01:01;02,00:00:01:00,Comment');
  });
  it('exports CMX3600 one-frame records and Resolve duration/color metadata', () => {
    const edl = exportResolveEdl([second, base, closed], options);
    expect(edl).toContain('TITLE: Coverline Desk launch\r\nFCM: NON-DROP FRAME');
    expect(edl).toContain('001  001      V     C        00:00:01:00 00:00:01:01 00:00:01:00 00:00:01:01');
    expect(edl).toContain('|C:ResolveColorRed |M:[P0] Keep the logo |D:24');
    expect(edl).toContain('|C:ResolveColorBlue |M:[P2] =SUM(A1:A2), "quoted" line |D:1');
    expect(edl).not.toContain('Done');
    const drop = exportResolveEdl([note({ body: 'Test | inject', frame: 0, tInMs: 0, tOutMs: 0 })], { fps: 29.97, dropFrame: true, startFrame: 1800 });
    expect(drop).toContain('TITLE: FrameMark\r\nFCM: DROP FRAME');
    expect(drop).toContain('00:01:00;02 00:01:00;03');
    expect(drop).toContain('Test / inject');
  });
  it('includes closed notes in generic CSV and limits Markdown to actionable work', () => {
    expect(exportReviewCsv([closed, base], options)).toContain('closed,v1,DEMO-1,,00:00:01:00,00:00:02:00,24,P0,brand,fixed,Done');
    const opposite = note({ id: 'b', body: 'Remove [logo] <tag>', priority: 'P1' });
    const markdown = exportFixList([second, base, opposite, closed], { ...options, startFrame: 24 });
    expect(markdown).toContain('P0 · 00:00:02:00–00:00:03:00 · brand');
    expect(markdown).toContain('P2 · 00:00:03:00 · brand');
    expect(markdown).toContain('Remove \\[logo\\] \\<tag\\>');
    expect(markdown).toContain('overlap at 00:00:02:00');
    expect(markdown).not.toContain('Done');
    expect(exportFixList([closed], { fps: 24 })).toBe('# FrameMark editor fix list\n\nNo open notes.\n');
    expect(exportFixList([base], options)).not.toContain('Conflicting notes');
    expect(exportFixList([base, opposite], options)).toContain('overlap at 00:00:01:00');
    expect(exportReviewCsv([second], options)).toContain('DEMO-2');
  });
});
