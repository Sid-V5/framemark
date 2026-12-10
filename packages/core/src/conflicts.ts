import { needsWork } from './model.js';
import type { Note, Region } from './model.js';

const opposingIntents = [
  [/\b(?:add|insert|include|show|unmute)\b/i, /\b(?:remove|delete|omit|hide|mute|cut)\b/i],
  [/\b(?:keep|retain|preserve|leave)\b/i, /\b(?:remove|delete|omit|hide|replace|cut)\b/i],
  [/\b(?:increase|raise|boost|louder|brighter|larger|bigger|longer)\b/i, /\b(?:reduce|lower|decrease|quieter|darker|smaller|shorter)\b/i],
  [/\b(?:speed up|faster)\b/i, /\b(?:slow down|slower)\b/i],
];

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  if (aStart === bStart) return true;
  return aStart < bEnd && bStart < aEnd;
}

function regionOverlap(a: Region | null, b: Region | null) {
  if (!a || !b) return true;
  return overlap(a.x, a.x + a.width, b.x, b.x + b.width)
    && overlap(a.y, a.y + a.height, b.y, b.y + b.height);
}

export interface NoteConflict {
  noteIds: [string, string];
  tInMs: number;
  tOutMs: number;
  opposingKeywords: [string, string];
}

export function detectNoteConflicts(notes: readonly Note[]): NoteConflict[] {
  const active = notes.filter(needsWork).sort((a, b) => a.tInMs - b.tInMs || a.id.localeCompare(b.id));
  const conflicts: NoteConflict[] = [];
  for (const [index, first] of active.entries()) {
    for (const second of active.slice(index + 1)) {
      if (second.tInMs > first.tOutMs) break;
      if (first.versionId !== second.versionId || first.issueKey !== second.issueKey
        || !overlap(first.tInMs, first.tOutMs, second.tInMs, second.tOutMs)
        || !regionOverlap(first.region, second.region)) continue;
      for (const [positive, negative] of opposingIntents) {
        const left = positive!.exec(first.body)?.[0];
        const right = negative!.exec(second.body)?.[0];
        const reverseLeft = negative!.exec(first.body)?.[0];
        const reverseRight = positive!.exec(second.body)?.[0];
        const keywords = left && right ? [left, right] : reverseLeft && reverseRight ? [reverseLeft, reverseRight] : null;
        if (!keywords) continue;
        conflicts.push({
          noteIds: [first.id, second.id],
          tInMs: Math.max(first.tInMs, second.tInMs),
          tOutMs: Math.min(first.tOutMs, second.tOutMs),
          opposingKeywords: [keywords[0]!, keywords[1]!],
        });
        break;
      }
    }
  }
  return conflicts;
}
