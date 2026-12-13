import { cutIdentity } from './approval.js';
import type { SignOff } from './approval.js';
import { needsWork } from './model.js';
import type { Note, Version } from './model.js';
import { formatTimecode } from './timecode.js';

const line = (value: string) => value.replace(/[\r\n]+/g, ' ').replace(/[\\`*_<>\[\]]/g, '\\$&');

export function approvalRecord(issueKey: string, cuts: Version[], notes: Note[], signatures: SignOff[]) {
  const latest = cuts.at(-1);
  if (!latest) throw new Error('Add a cut before attaching an approval record.');
  const byId = new Map(cuts.map((cut) => [cut.id, cut]));
  function reference(id: string, frame?: number) {
    const cut = byId.get(id);
    return cut ? `${line(cut.label)}${frame === undefined ? ' (frame not recorded)' :
      ` at ${formatTimecode(frame, cut.fps, cut.dropFrame)} (frame ${frame})`}` : line(id);
  }
  const parents = new Set(notes.map((note) => note.parentNoteId));
  const notesById = new Map(notes.map((note) => [note.id, note]));
  const blockers = notes.filter((note) => note.priority === 'P0' && !needsWork(note) && !parents.has(note.id));
  const decisions = notes.flatMap((note) => note.history.flatMap((event) => {
    if (!event.decision) return [];
    const kept = notesById.get(event.decision.keptNoteId);
    return [`- ${reference(note.versionId, note.frame)}: kept ${line(kept?.body ?? event.decision.keptNoteId)}. Closed ${line(note.body)}. Rationale: ${line(event.decision.rationale)} (${event.at}).`];
  }));
  const activeByReviewer = new Map<string, string[]>();
  for (const sign of signatures) {
    if (sign.supersededBy || sign.versionId !== latest.id || !sign.reviewer) continue;
    const roles = activeByReviewer.get(sign.reviewer) ?? [];
    roles.push(sign.roleName ?? 'Legacy sign-off');
    activeByReviewer.set(sign.reviewer, roles);
  }
  const sharedRoleNotes = [...activeByReviewer.entries()]
    .filter(([, roles]) => roles.length > 1)
    .map(([reviewer, roles]) => `Note: One reviewer (${line(reviewer)}) signed ${roles.length} roles on ${line(latest.label)} (${roles.map(line).join(', ')}). Assign distinct reviewers in Edit required roles for separation of duties.`);
  return [
    `# FrameMark approval record for ${line(issueKey)}`, '',
    `Cut: ${line(latest.label)} (${line(latest.id)})`, `SHA-256: ${cutIdentity(latest)?.replace('sha256:', '')}`, '',
    '## Resolved P0 blockers', '',
    ...(blockers.length ? blockers.map((note) => {
      const change = [...note.history].reverse().find(({ result }) => ['fixed', 'verified', 'conflict'].includes(result));
      const original = note.origin ?? note;
      return `- ${line(note.subtaskKey ?? note.issueKey)}: ${line(note.body).replace(/[.!?]+$/, '')}. Before: ${reference(original.versionId, original.frame)}. After: ${change ?
        reference(change.versionId, change.frame ?? (change.versionId === note.versionId ? note.frame : undefined)) : reference(note.versionId, note.frame)}.`;
    }) : ['No P0 blockers were recorded.']), '',
    '## Conflict decisions', '', ...(decisions.length ? decisions : ['No conflict decisions were recorded.']), '',
    '## Sign-off history', '',
    ...signatures.map((sign) => `- ${line(sign.roleName ?? 'Legacy sign-off')}: ${line(sign.reviewer ?? 'Former reviewer')}, ${line(byId.get(sign.versionId)?.label ?? sign.versionId)}, ${sign.signedAt}, \`${sign.identity}\`${sign.supersededBy ?
      `. Superseded by ${line(byId.get(sign.supersededBy)?.label ?? sign.supersededBy)}` : ''}.`),
    ...(sharedRoleNotes.length ? ['', ...sharedRoleNotes] : []),
    '',
  ].join('\n');
}
