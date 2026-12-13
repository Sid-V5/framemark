import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { approvalRecord, checkApproval, compareRegion, cutIdentity, inspectMp4, matchShot, noteSchema } from '../src/index.js';
import type { SignOff, Version } from '../src/index.js';

const cut: Version = { id: 'v1', label: 'Cut v1', assetId: 'a', sourceKind: 'attachment', ref: '100',
  contentSha256: 'e'.repeat(64), fps: 24, durationMs: 30_000 };
const next = { ...cut, id: 'v2', label: 'Cut v2', ref: '101', contentSha256: 'f'.repeat(64) };
const at = '2026-12-09T00:00:00Z';
const note = noteSchema.parse({ id: 'price', issueKey: 'LAUNCH-1', subtaskKey: 'LAUNCH-2', versionId: 'v1',
  tInMs: 22_000, tOutMs: 24_000, frame: 528, priority: 'P0', category: 'legal', region: null, shape: null,
  body: 'Set the price to $24.', status: 'open', authorAccountId: 'reviewer', createdAt: at });
const roles = [{ id: 'brand', name: 'Brand' }, { id: 'legal', name: 'Legal' }];
const signature: SignOff = { versionId: 'v2', identity: cutIdentity(next)!, roleId: 'brand', roleName: 'Brand',
  reviewer: 'Launch Reviewer', signedAt: at };

describe('release record and gate', () => {
  it('blocks a cut with the right role on another hash and names both missing roles and blockers', () => {
    const wrongHash = { ...signature, roleId: 'legal', identity: cutIdentity(cut)! };
    const ready = { ...signature, roleId: 'legal', roleName: 'Legal' };
    const checks = checkApproval([cut, next], [note], [signature, wrongHash], true, roles);
    expect(checks.message).toContain('Still waiting for Legal to sign off on Cut v2 in FrameMark.');
    expect(checks.message).toContain('LAUNCH-2');
    expect(checks.roles.map(({ signed }) => signed)).toEqual([true, false]);
    expect(checkApproval([cut, next], [], [signature, ready], true, roles).allowed).toBe(true);
    expect(checkApproval([cut, next], [], [signature, ready], false, roles).allowed).toBe(false);
    expect(checkApproval([{ ...cut, contentSha256: undefined }], [], [], true, roles).canSign).toBe(false);
  });

  it('writes timecodes, rationale, role sign-offs and cut supersession in Markdown', () => {
    const fixed = { ...note, status: 'fixed' as const, history: [{ result: 'fixed' as const, versionId: 'v2', frame: 480, at }] };
    const rejected = { ...note, id: 'remove', status: 'wontfix' as const, priority: 'P2' as const,
      history: [{ result: 'conflict' as const, versionId: 'v1', at, decision: { keptNoteId: note.id, rationale: 'Use the written price.' } }] };
    const previous = { ...signature, versionId: 'v1', roleName: 'Legal', supersededBy: 'v2' };
    const markdown = approvalRecord(note.issueKey, [cut, next], [fixed, rejected], [signature, previous]);
    expect(markdown).toContain('SHA-256: ' + next.contentSha256);
    expect(markdown).toContain('Before: Cut v1 at 00:00:22:00 (frame 528). After: Cut v2 at 00:00:20:00 (frame 480).');
    expect(markdown).toContain('Rationale: Use the written price.');
    expect(markdown).toContain('Superseded by Cut v2.');
    expect(approvalRecord(note.issueKey, [cut], [], [])).toContain('No P0 blockers were recorded.');
    const selfSigned = approvalRecord(note.issueKey, [cut, next], [], [signature, { ...signature, roleId: 'legal', roleName: 'Legal' }]);
    expect(selfSigned).toContain('One reviewer (Launch Reviewer) signed 2 roles on Cut v2 (Brand, Legal).');
  });
});

describe('shot matching and region change', () => {
  const bright = 'ffffffffffffffffe0e0e0';
  const dark = '0000000000000000010101';
  it('uses neighbouring samples to find a retimed static shot and rejects a missing shot', () => {
    expect(matchShot([bright, bright, bright, dark, dark, dark], [bright, dark, dark, dark, bright], 4, 1000))
      .toEqual({ index: 2, boundary: { before: 3, after: 1 } });
    expect(matchShot([bright], [dark, dark], 0, 1000)).toBeUndefined();
  });
  it('keeps the time from the start of a static shot when its end stays at the old time', () => {
    const cardWithNotice = '000000000000000012171f';
    const endCard = '5555555555555555b1b1b1';
    const before = [bright, bright, bright, bright, bright, cardWithNotice, dark, dark, dark, endCard];
    const after = [bright, bright, bright, cardWithNotice, cardWithNotice, cardWithNotice, dark, dark, dark, endCard];
    expect(matchShot(before, after, 7, 500)).toEqual({ index: 5, boundary: { before: 5, after: 3 } });
  });
  it('uses neighbouring frames for a match when there are no sharp cuts', () => {
    expect(matchShot([dark, dark], [dark, dark, dark], 1, 500)).toEqual({ index: 1 });
    expect(matchShot([], [dark], 0, 500)).toBeUndefined();
  });
  it('counts significant changes only inside the mask', () => {
    const before = Uint8ClampedArray.of(0, 0, 0, 255, 4, 4, 4, 255);
    const after = Uint8ClampedArray.of(70, 0, 0, 255, 5, 9, 8, 255);
    expect(compareRegion(before, after)).toEqual({ match: 50, changed: true });
    expect(compareRegion(before, after, (index) => index === 1)).toEqual({ match: 100, changed: false });
    expect(compareRegion(before, after, () => false)).toEqual({ match: 100, changed: false });
  });
});

function box(type: string, ...parts: Buffer[]) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + parts.reduce((total, part) => total + part.length, 0));
  header.write(type, 4, 4, 'ascii');
  return Buffer.concat([header, ...parts]);
}

function movie(codec: string, deltas: number[]) {
  const timing = Buffer.alloc(32);
  timing[0] = 1;
  timing.writeUInt32BE(24000, 20);
  timing.writeBigUInt64BE(720000n, 24);
  const handler = Buffer.alloc(12);
  handler.write('vide', 8);
  const frames = Buffer.alloc(8 + 8 * deltas.length);
  frames.writeUInt32BE(deltas.length, 4);
  deltas.forEach((delta, index) => {
    frames.writeUInt32BE(360, 8 + index * 8);
    frames.writeUInt32BE(delta, 12 + index * 8);
  });
  const codecHeader = Buffer.alloc(16);
  codecHeader.write(codec, 12);
  return box('moov', box('mvhd', timing), box('trak',
    box('mdia', box('hdlr', handler), box('mdhd', timing),
      box('minf', box('stbl', box('stsd', codecHeader), box('stts', frames))))));
}

describe('MP4 and MOV metadata', () => {
  it('reads the generated release video including its actual resolution, rate, codec and duration', async () => {
    const bytes = await readFile(new URL('../../../demo-assets/out/coverline-desk-v3.mp4', import.meta.url));
    expect(await inspectMp4(new Blob([Uint8Array.from(bytes)]))).toMatchObject({
      width: 1280, height: 720, fps: 24, codec: 'avc1', durationMs: 30_000, variable: false,
    });
  });

  it('distinguishes VFR and HEVC from an MP4 with a supported constant rate', async () => {
    const header = (codec: string, deltas: number[]) => new Blob([Uint8Array.from(movie(codec, deltas))]);
    expect(await inspectMp4(header('hev1', [1000, 2000]))).toMatchObject({ variable: true, codec: 'hev1', measuredFps: 16 });
    expect(await inspectMp4(header('avc1', [1001]))).toMatchObject({ variable: false, fps: 23.976 });
    expect(await inspectMp4(header('avc1', [400]))).toMatchObject({ variable: false, fps: 60 });
    expect(await inspectMp4(header('avc1', [1000, 1001]))).toMatchObject({ variable: false });
  });

  it('reports broken metadata without reading the video payload', async () => {
    await expect(inspectMp4(new Blob([Uint8Array.from(box('mdat', Buffer.alloc(32)))]))).rejects.toThrow('missing its movie header');
    await expect(inspectMp4(new Blob([Uint8Array.from(box('moov'))]))).rejects.toThrow('no video track');
    await expect(inspectMp4(new Blob([Uint8Array.of(0, 0, 0, 20, 109, 111, 111, 118)]))).rejects.toThrow('header is invalid');
  });
});
