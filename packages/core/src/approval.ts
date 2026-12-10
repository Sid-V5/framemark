import { needsWork } from './model.js';
import type { Note, Version } from './model.js';
import { WINDOW_MS } from './revisions.js';
import { frameToMs } from './timecode.js';

export type ApprovalNote = Pick<Note, 'id' | 'versionId' | 'subtaskKey' | 'parentNoteId' | 'priority' | 'status' | 'history' | 'tInMs' | 'tOutMs'> & { issueKey?: string };
export interface SignOff {
  versionId: string;
  identity: string;
  signedAt: string;
  reviewer?: string;
  roleId?: string;
  roleName?: string;
  supersededBy?: string;
}

export interface ReviewRole { id: string; name: string; accountId?: string }
export type RoleReadiness = ReviewRole & { signed: boolean; canSign?: boolean; assignee?: string };
export const defaultRoles: ReviewRole[] = [{ id: 'review', name: 'Review owner' }];
export const demoRoleNames = ['Brand', 'Legal', 'Product Marketing'];
const roleList = new Intl.ListFormat('en', { type: 'conjunction' });

function roleName(id: string | undefined, name: string | undefined) {
  return (id === 'review' && name === 'Review') || (!id && !name) ? defaultRoles[0]!.name : name;
}

export const fingerprintPattern = /^sha256:[0-9a-f]{64}$/;

export function cutIdentity(version: Pick<Version, 'sourceKind' | 'ref' | 'contentSha256'>): string | undefined {
  if (version.sourceKind === 'local') return fingerprintPattern.test(version.ref) ? version.ref : undefined;
  return version.contentSha256 ? `sha256:${version.contentSha256}` : undefined;
}

export interface ApprovalBlocker {
  noteId: string;
  key: string;
  reason: 'open' | 'changed' | 'unavailable';
}

export interface ApprovalDecision {
  allowed: boolean;
  blockingNoteIds: string[];
  blockers: ApprovalBlocker[];
  latestVersionId?: string;
  signOff?: SignOff;
  superseded?: SignOff;
  signOffHistory: SignOff[];
  roles: RoleReadiness[];
  message?: string;
  canSign: boolean;
}

function p0Blockers(versions: readonly Version[], notes: readonly ApprovalNote[]): ApprovalBlocker[] {
  const positions = new Map(versions.map(({ id }, position) => [id, position]));
  const carriedForward = new Set(notes.map((note) => note.parentNoteId));
  const blockers: ApprovalBlocker[] = [];
  for (const note of notes) {
    if (note.priority !== 'P0' || carriedForward.has(note.id)) continue;
    const blocker = { noteId: note.id, key: note.subtaskKey ?? note.issueKey ?? note.id };
    if (needsWork(note)) {
      blockers.push({ ...blocker, reason: 'open' });
      continue;
    }
    const origin = positions.get(note.versionId) ?? -1;
    let checked = origin;
    let interval: Pick<Note, 'tInMs' | 'tOutMs'> | undefined = note;
    for (const change of note.history) {
      if (change.result === 'reopened') {
        checked = origin;
        interval = note;
      } else if (change.result === 'fixed' || change.result === 'verified') {
        const position = positions.get(change.versionId);
        if (position === undefined || position < checked) continue;
        checked = position;
        const cut = versions[position]!;
        const tInMs = change.frame === undefined ? cut.durationMs : frameToMs(change.frame, cut.fps);
        interval = tInMs < cut.durationMs
          ? { tInMs, tOutMs: Math.min(cut.durationMs, tInMs + note.tOutMs - note.tInMs) } : undefined;
      }
    }
    const sinceCheck = versions.slice(checked + 1);
    if (!sinceCheck.length) continue;
    if (!interval) {
      blockers.push({ ...blocker, reason: 'unavailable' });
      continue;
    }
    const firstWindow = Math.floor(interval.tInMs / WINDOW_MS);
    const lastWindow = Math.max(firstWindow, Math.ceil(interval.tOutMs / WINDOW_MS) - 1);
    const reason = sinceCheck.some((cut) => !cut.changeWindows) ? 'unavailable'
      : sinceCheck.some((cut) => cut.changeWindows!.some((window) => window >= firstWindow && window <= lastWindow)) ? 'changed'
        : undefined;
    if (reason) blockers.push({ ...blocker, reason });
  }
  return blockers;
}

export function checkApproval(versions: readonly Version[], notes: readonly ApprovalNote[], signOffs: readonly SignOff[],
  attachmentAvailable = true, requiredRoles?: readonly ReviewRole[]): ApprovalDecision {
  const latest = versions.at(-1);
  const blockers = p0Blockers(versions, notes);
  const identity = latest && cutIdentity(latest);
  const current = signOffs.filter((sign) => sign.versionId === latest?.id && sign.identity === identity);
  const signOff = current[0];
  const signOffHistory = signOffs.map((sign) => {
    const position = versions.findIndex(({ id }) => id === sign.versionId);
    return { ...sign, roleName: roleName(sign.roleId, sign.roleName),
      supersededBy: position < 0 ? undefined : versions[position + 1]?.id };
  }).sort((a, b) => b.signedAt.localeCompare(a.signedAt) || a.versionId.localeCompare(b.versionId) ||
    (a.roleId ?? '').localeCompare(b.roleId ?? ''));
  const superseded = signOffHistory.find((sign) => sign.supersededBy);
  const roles = (requiredRoles ?? defaultRoles).map((role) => ({
    ...role, name: roleName(role.id, role.name)!,
    signed: current.some((sign) => sign.roleId === role.id || (!requiredRoles && !sign.roleId)),
  }));
  const missing = roles.filter((role) => !role.signed).map((role) =>
    role.id === 'review' && role.name === defaultRoles[0]!.name ? 'the review owner' : role.name);
  const canSign = !!identity && attachmentAvailable && !blockers.length && !!missing.length;
  const messages: string[] = [];
  if (!latest) messages.push('Register a cut in FrameMark before approving.');
  else if (!attachmentAvailable) messages.push('The Jira attachment for the latest registered cut is unavailable.');
  else if (!identity) messages.push('Register the latest video with a content fingerprint before signing off.');
  if (latest && missing.length) {
    messages.push(`Still waiting for ${roleList.format(missing)} to sign off on ${latest.label} in FrameMark.`);
  }
  const open = blockers.filter((blocker) => blocker.reason === 'open').map((blocker) => blocker.key);
  const stale = blockers.filter((blocker) => blocker.reason !== 'open').map((blocker) => blocker.key);
  if (open.length) messages.push(`Resolve open P0 notes (${open.join(', ')}).`);
  if (stale.length) {
    const label = latest?.label ?? 'the latest registered cut';
    messages.push(`Re-check P0 notes on ${label} (${stale.join(', ')}).`);
  }
  return {
    allowed: !messages.length, canSign, latestVersionId: latest?.id, signOff, superseded, signOffHistory, roles,
    blockers, blockingNoteIds: blockers.map((blocker) => blocker.noteId), message: messages.join(' ') || undefined,
  };
}
