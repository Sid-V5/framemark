import { detectNoteConflicts } from './conflicts.js';
import { needsWork } from './model.js';
import type { Note } from './model.js';
import { formatTimecode, msToFrame } from './timecode.js';
import type { FrameRate } from './timecode.js';

export interface ExportOptions {
  fps: FrameRate;
  dropFrame?: boolean;
  title?: string;
  startFrame?: number;
}

function csvCell(value: string | number) {
  const text = String(value);
  // Prevent formula evaluation when an editor opens the marker sheet in a spreadsheet.
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}
const csv = (rows: (string | number)[][]) => rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
const ordered = (notes: readonly Note[]) => [...notes].sort((a, b) => a.frame - b.frame || a.id.localeCompare(b.id));
const singleLine = (text: string) => text.replace(/[\r\n\t]+/g, ' ').trim();
export const escapeMarkdown = (text: string) => text.replace(/[\\`*_{}\[\]<>&|~]/g, '\\$&');
const markerName = (note: Note) => `[${note.priority}] ${note.category} · ${note.subtaskKey ?? note.id}`;

function markerFrames(note: Note, { fps, startFrame = 0 }: ExportOptions) {
  const duration = msToFrame(note.tOutMs, fps) - note.frame;
  return { start: startFrame + note.frame, duration: Math.max(0, duration) };
}

function formatter({ fps, dropFrame }: ExportOptions) {
  return (frame: number) => formatTimecode(frame, fps, dropFrame);
}

export function exportPremiereCsv(notes: readonly Note[], options: ExportOptions): string {
  const timecode = formatter(options);
  return csv([
    ['Marker Name', 'Description', 'In', 'Out', 'Duration', 'Marker Type'],
    ...ordered(notes.filter(needsWork)).map((note) => {
      const { start, duration } = markerFrames(note, options);
      return [markerName(note), note.body, timecode(start), timecode(start + duration), formatTimecode(duration, options.fps, false), 'Comment'];
    }),
  ]);
}

const resolveColors = { P0: 'Red', P1: 'Yellow', P2: 'Blue', P3: 'Cyan' };

export function exportResolveEdl(notes: readonly Note[], options: ExportOptions): string {
  const timecode = formatter(options);
  const safe = (text: string) => singleLine(text).replaceAll('|', '/');
  const markers = ordered(notes.filter(needsWork)).map((note, index) => {
    const { start, duration } = markerFrames(note, options);
    const span = `${timecode(start)} ${timecode(start + 1)}`;
    return `${String(index + 1).padStart(3, '0')}  001      V     C        ${span} ${span}\r\n` +
      ` |C:ResolveColor${resolveColors[note.priority]} |M:${safe(`[${note.priority}] ${note.body}`)} |D:${Math.max(1, duration)}`;
  });
  return [
    `TITLE: ${safe(options.title ?? 'FrameMark')}`,
    `FCM: ${options.dropFrame ? 'DROP FRAME' : 'NON-DROP FRAME'}`,
    '',
    markers.join('\r\n\r\n'),
  ].join('\r\n') + '\r\n';
}

export function exportReviewCsv(notes: readonly Note[], options: ExportOptions): string {
  const timecode = formatter(options);
  return csv([
    ['ID', 'Version', 'Issue', 'Sub-task', 'In', 'Out', 'Frame', 'Priority', 'Category', 'Status', 'Note'],
    ...ordered(notes).map((note) => {
      const { start, duration } = markerFrames(note, options);
      return [note.id, note.versionId, note.issueKey, note.subtaskKey ?? '', timecode(start),
        timecode(start + duration), note.frame, note.priority, note.category, note.status, note.body];
    }),
  ]);
}

export function exportFixList(notes: readonly Note[], options: ExportOptions): string {
  const timecode = formatter(options);
  const escape = (text: string) => escapeMarkdown(singleLine(text));
  const active = ordered(notes.filter(needsWork)).sort((a, b) => a.priority.localeCompare(b.priority));
  const lines = [`# ${escape(options.title ?? 'FrameMark')} editor fix list`, ''];
  for (const note of active) {
    const { start, duration } = markerFrames(note, options);
    const when = duration ? `${timecode(start)}–${timecode(start + duration)}` : timecode(start);
    lines.push(`- [ ] **${note.priority} · ${when} · ${note.category}** ${escape(note.body)} (${escape(note.subtaskKey ?? note.id)})`);
  }
  if (!active.length) lines.push('No open notes.');
  const conflicts = detectNoteConflicts(active);
  if (conflicts.length) {
    lines.push('', '## Conflicting notes', '');
    for (const conflict of conflicts) {
      lines.push(`- ${conflict.noteIds.map(escape).join(' and ')} overlap at ${timecode(msToFrame(conflict.tInMs, options.fps) + (options.startFrame ?? 0))} (${conflict.opposingKeywords.map(escape).join(' / ')}).`);
    }
  }
  return lines.join('\n') + '\n';
}
