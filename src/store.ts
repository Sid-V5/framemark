import { randomUUID } from 'node:crypto';
import sql from '@forge/sql';
import { defaultRoles, noteSchema, versionSchema } from '@framemark/core';
import type { ApprovalNote, Note, ReviewRole, SignOff, Version } from '@framemark/core';
import fingerprints from '../demo-assets/out/fingerprints.json';

export const ANONYMOUS = 'anonymous';
export const DEMO_AUTHOR = 'demo-reviewer';
type Bind = string | number | boolean | null;
export async function rows<T>(statement: string, ...params: Bind[]): Promise<T[]> {
  const query = sql.prepare<T>(statement);
  const { rows } = await (params.length ? query.bindParams(...params) : query).execute();
  if (!Array.isArray(rows)) throw new Error('Forge SQL returned an unexpected query result.');
  return rows;
}
export async function write(statement: string, ...params: Bind[]) {
  await sql.prepare(statement).bindParams(...params).execute();
}

export interface AssetRow {
  id: string; issue_key: string; project_id: string; title: string;
  jira_url: string; demo: number | boolean; demo_ready: number | boolean; created_at: string;
  owner_account_id?: string | null;
  role_policy?: unknown;
}
interface VersionRow {
  id: string; asset_id: string; label: string; source_kind: string; ref: string;
  fps: number; duration_ms: number; drop_frame: number | boolean;
  change_windows: unknown; captions_vtt: string | null;
  sha256?: string | null; width?: number | null; height?: number | null;
}
interface NoteRow {
  id: string; version_id: string; subtask_id: string | null; subtask_key: string | null;
  snapshot_id: string | null; parent_note_id: string | null;
  t_in_ms: number; t_out_ms: number; frame: number; region_json: unknown; shape_json: unknown;
  body: string; priority: string; category: string; status: string;
  author_account_id: string | null; created_at: string; history_json: unknown;
  jira_tracking: Tracking | null;
}
export type Tracking = 'pending' | 'comment' | 'comment-pending' | 'subtask' | 'local';
export interface StoredNote extends Note { subtaskId?: string; snapshotId?: string; tracking?: Tracking }
export type ReviewNote = Note & { snapshotUrl?: string; tracking?: Tracking; canRetryEvidence?: boolean };
const jsonValue = (value: unknown) => typeof value === 'string' ? JSON.parse(value) : value;

export async function getAsset(issueId: string) {
  return (await rows<AssetRow>('SELECT * FROM asset WHERE id = ?', issueId))[0];
}
export function listAssets(projectId: string) {
  return rows<AssetRow>('SELECT * FROM asset WHERE project_id = ? ORDER BY created_at DESC, id', projectId);
}
export async function saveAsset(asset: AssetRow) {
  await write(`INSERT INTO asset (id, issue_key, project_id, title, jira_url, demo, created_at, owner_account_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE
    issue_key = VALUES(issue_key), project_id = VALUES(project_id), title = VALUES(title), jira_url = VALUES(jira_url)`,
    asset.id, asset.issue_key, asset.project_id, asset.title, asset.jira_url, asset.demo, asset.created_at, asset.owner_account_id ?? null);
}

export async function versions(issueId: string): Promise<Version[]> {
  return (await rows<VersionRow>('SELECT * FROM version WHERE asset_id = ? ORDER BY position', issueId)).map(decodeVersion);
}
export async function versionsByAsset(assetIds: string[]) {
  const byAsset = new Map<string, Version[]>();
  if (!assetIds.length) return byAsset;
  const found = await rows<VersionRow>(`SELECT * FROM version WHERE asset_id IN (${assetIds.map(() => '?').join(', ')})
    ORDER BY asset_id, position`, ...assetIds);
  for (const row of found) {
    const cuts = byAsset.get(row.asset_id) ?? [];
    cuts.push(decodeVersion(row));
    byAsset.set(row.asset_id, cuts);
  }
  return byAsset;
}
function decodeVersion(row: VersionRow): Version {
  return versionSchema.parse({
    id: row.id, assetId: row.asset_id, label: row.label, sourceKind: row.source_kind,
    ref: row.ref, fps: row.fps, durationMs: row.duration_ms, dropFrame: Boolean(row.drop_frame),
    contentSha256: row.sha256 ?? (row.source_kind === 'bundled' ? (fingerprints as Record<string, string>)[row.ref] : undefined),
    width: row.width ?? undefined, height: row.height ?? undefined,
    changeWindows: jsonValue(row.change_windows), captionsVtt: row.captions_vtt ?? undefined,
  });
}
export async function insertVersion(version: Version, position: number) {
  await write(`INSERT INTO version
    (asset_id, id, position, label, source_kind, ref, fps, duration_ms, drop_frame, change_windows, captions_vtt, sha256, width, height)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = id`,
    version.assetId, version.id, position, version.label, version.sourceKind, version.ref,
    version.fps, version.durationMs, version.dropFrame ?? false,
    version.changeWindows ? JSON.stringify(version.changeWindows) : null, version.captionsVtt ?? null,
    version.contentSha256 ?? null, version.width ?? null, version.height ?? null);
}

type NoteAsset = Pick<AssetRow, 'id' | 'issue_key'>;
function decodeNotes(asset: NoteAsset, found: NoteRow[]): StoredNote[] {
  return found.map((row) => ({
    ...noteSchema.parse({
      id: row.id, issueKey: asset.issue_key, versionId: row.version_id, subtaskKey: row.subtask_key ?? undefined,
      parentNoteId: row.parent_note_id ?? undefined, tInMs: row.t_in_ms, tOutMs: row.t_out_ms, frame: row.frame,
      region: jsonValue(row.region_json), shape: jsonValue(row.shape_json), body: row.body,
      priority: row.priority, category: row.category, status: row.status,
      authorAccountId: row.author_account_id ?? ANONYMOUS, createdAt: row.created_at, history: jsonValue(row.history_json),
    }),
    subtaskId: row.subtask_id ?? undefined, snapshotId: row.snapshot_id ?? undefined,
    tracking: row.jira_tracking ?? (row.subtask_id ? 'subtask' : undefined),
  }));
}
export async function notes(asset: NoteAsset) {
  const found = decodeNotes(asset, await rows<NoteRow>('SELECT * FROM note WHERE asset_id = ? ORDER BY frame, id', asset.id));
  return annotateNoteOrigins(found);
}

export async function noteById(asset: NoteAsset, id: string) {
  return decodeNotes(asset, await rows<NoteRow>('SELECT * FROM note WHERE asset_id = ? AND id = ?', asset.id, id))[0];
}

export function annotateNoteOrigins(found: StoredNote[]) {
  const byId = new Map(found.map((note) => [note.id, note]));
  for (const note of found) {
    if (!note.parentNoteId) continue;
    let origin = note;
    while (origin.parentNoteId && byId.has(origin.parentNoteId)) origin = byId.get(origin.parentNoteId)!;
    note.origin = { versionId: origin.versionId, frame: origin.frame, tInMs: origin.tInMs };
  }
  return found;
}

type GateRow = VersionRow & {
  note_id: string | null; note_status: ApprovalNote['status'] | null; history_json: unknown;
  parent_note_id: string | null; subtask_key: string | null; t_in_ms: number; t_out_ms: number;
  identity: string | null; account_id: string | null; signed_at: string | null;
  role_id: string | null; role_name: string | null; role_policy: unknown; issue_key: string;
};

type SignatureRow = Pick<GateRow, 'identity' | 'account_id' | 'signed_at' | 'role_id' | 'role_name'> & { version_id: string };
const signatures = `SELECT asset_id, version_id, identity, account_id, signed_at, role_id, role_name FROM role_signature
  UNION ALL SELECT asset_id, version_id, identity, account_id, signed_at, NULL, NULL FROM sign_off`;

function decodeSignature(row: SignatureRow): SignOff | undefined {
  if (!row.identity || !row.signed_at) return;
  return { versionId: row.version_id, identity: row.identity, signedAt: row.signed_at,
    reviewer: row.account_id ?? undefined, roleId: row.role_id ?? undefined, roleName: row.role_name ?? undefined };
}

export async function reviewSignOffs(assetId: string) {
  const found = await rows<SignatureRow>(`SELECT s.* FROM (${signatures}) s
    JOIN version v ON s.asset_id = v.asset_id AND s.version_id = v.id
    WHERE s.asset_id = ? ORDER BY v.position`, assetId);
  return found.flatMap((row) => decodeSignature(row) ?? []);
}

export function decodeRoles(value: unknown): ReviewRole[] | undefined {
  if (value == null) return;
  return (jsonValue(value) as ReviewRole[]).map((role) => role.id === 'review' && role.name === 'Review'
    ? { ...role, name: defaultRoles[0]!.name } : role);
}

export async function saveRoles(assetId: string, roles: ReviewRole[]) {
  const subjects = [...new Set(roles.flatMap((role) => role.accountId ? [role.accountId] : []))];
  for (const account of subjects) {
    await write(`INSERT INTO role_subject (asset_id, account_id, created_at) VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE created_at = created_at`, assetId, account, new Date().toISOString());
  }
  await write('UPDATE asset SET role_policy = ? WHERE id = ?', JSON.stringify(roles), assetId);
}

export async function approvalSnapshot(assetId: string) {
  // One statement keeps the latest cut, blockers, and signatures on the same SQL snapshot.
  const found = await rows<GateRow & { owner_account_id: string | null }>(`SELECT v.id, v.asset_id, v.label, v.source_kind, v.ref,
    v.fps, v.duration_ms, v.drop_frame, v.change_windows, v.sha256, v.width, v.height, NULL AS captions_vtt,
    n.id AS note_id, n.status AS note_status,
    n.history_json, n.parent_note_id, n.subtask_key, n.t_in_ms, n.t_out_ms,
    s.identity, s.account_id, s.signed_at, s.role_id, s.role_name, a.role_policy, a.issue_key, a.owner_account_id FROM asset a
    LEFT JOIN version v ON a.id = v.asset_id
    LEFT JOIN note n ON n.asset_id = v.asset_id AND n.version_id = v.id AND n.priority = 'P0'
    LEFT JOIN (${signatures}) s ON s.asset_id = v.asset_id AND s.version_id = v.id
    WHERE a.id = ? ORDER BY v.position, n.frame, n.id`, assetId);
  const cuts = new Map<string, Version>();
  const signOffs = new Map<string, SignOff>();
  const p0 = new Map<string, ApprovalNote>();
  for (const row of found) {
    if (!row.id) continue;
    if (!cuts.has(row.id)) cuts.set(row.id, decodeVersion(row));
    const sign = decodeSignature({ ...row, version_id: row.id });
    if (sign) signOffs.set(JSON.stringify([row.id, row.role_id]), sign);
    if (row.note_id && row.note_status) p0.set(row.note_id, {
      id: row.note_id, versionId: row.id, priority: 'P0', status: row.note_status, history: jsonValue(row.history_json),
      parentNoteId: row.parent_note_id ?? undefined, subtaskKey: row.subtask_key ?? undefined,
      tInMs: row.t_in_ms, tOutMs: row.t_out_ms, issueKey: row.issue_key,
    });
  }
  const asset = found[0];
  return { cuts: [...cuts.values()], signOffs: [...signOffs.values()], p0: [...p0.values()],
    roles: cuts.size ? decodeRoles(asset?.role_policy) : undefined,
    asset: asset && { id: assetId, issue_key: asset.issue_key, owner_account_id: asset.owner_account_id } };
}

export async function saveSignOff(assetId: string, signOff: SignOff & { roleId: string; roleName: string }) {
  await write(`INSERT INTO role_signature (asset_id, version_id, role_id, role_name, identity, account_id, signed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE signed_at = signed_at`, assetId,
  signOff.versionId, signOff.roleId, signOff.roleName, signOff.identity, signOff.reviewer ?? null, signOff.signedAt);
}
export function presentNote(note: StoredNote, jiraUrl: string, viewer?: string): ReviewNote {
  const { subtaskId: _subtaskId, snapshotId, ...data } = note;
  const canRetryEvidence = viewer === note.authorAccountId && !note.parentNoteId && (
    note.tracking === 'pending' || note.tracking === 'comment-pending' || (note.tracking === 'subtask' && !snapshotId)
  );
  return { ...data, authorAccountId: note.authorAccountId === DEMO_AUTHOR ? DEMO_AUTHOR : ANONYMOUS,
    canRetryEvidence: canRetryEvidence || undefined,
    snapshotUrl: snapshotId ? `${jiraUrl}/rest/api/3/attachment/content/${snapshotId}` : undefined };
}

export async function writeNotes(assetId: string, notes: StoredNote[], mode: 'create' | 'resolve') {
  const fields = `asset_id, id, version_id, subtask_id, subtask_key, snapshot_id, parent_note_id,
    t_in_ms, t_out_ms, frame, region_json, shape_json, body, priority, category, status, author_account_id, created_at, history_json, jira_tracking`;
  const tuples = notes.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
  const update = mode === 'create' ? 'id = id' :
    'status = VALUES(status), history_json = VALUES(history_json), frame = VALUES(frame), t_in_ms = VALUES(t_in_ms), t_out_ms = VALUES(t_out_ms)';
  await write(`INSERT INTO note (${fields}) VALUES ${tuples} ON DUPLICATE KEY UPDATE ${update}`,
    ...notes.flatMap((note) => [
      assetId, note.id, note.versionId, note.subtaskId ?? null, note.subtaskKey ?? null, note.snapshotId ?? null,
      note.parentNoteId ?? null, note.tInMs, note.tOutMs, note.frame, JSON.stringify(note.region), JSON.stringify(note.shape),
      note.body, note.priority, note.category, note.status, note.authorAccountId === ANONYMOUS ? null : note.authorAccountId,
      note.createdAt, JSON.stringify(note.history), note.tracking ?? null,
    ]));
}

export async function linkSubtask(assetId: string, noteId: string, issue: { id: string; key: string }) {
  await write("UPDATE note SET subtask_id = ?, subtask_key = ?, jira_tracking = 'subtask' WHERE asset_id = ? AND id = ?", issue.id, issue.key, assetId, noteId);
}
export async function unlinkSubtask(assetId: string, subtaskId: string) {
  await write(`UPDATE note SET subtask_id = NULL, subtask_key = NULL, snapshot_id = NULL, jira_tracking = 'comment-pending'
    WHERE asset_id = ? AND subtask_id = ?`, assetId, subtaskId);
}
export async function linkSnapshot(assetId: string, noteId: string, id: string) {
  await write('UPDATE note SET snapshot_id = ? WHERE asset_id = ? AND id = ?', id, assetId, noteId);
}
export async function audit(assetId: string, noteId: string, event: string, detail: Record<string, string>) {
  await write('INSERT INTO audit (id, asset_id, note_id, event_type, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    randomUUID(), assetId, noteId, event, JSON.stringify(detail), new Date().toISOString());
}

export async function withLock<T>(id: string, run: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const token = randomUUID();
  // The lease outlasts a user invocation and expires if Forge terminates the worker.
  await write(`INSERT INTO operation_lock (id, token, expires_at) VALUES (?, ?, ?)
    ON DUPLICATE KEY UPDATE token = IF(expires_at <= ?, VALUES(token), token),
    expires_at = IF(expires_at <= ?, VALUES(expires_at), expires_at)`, id, token, now + 75_000, now, now);
  const lock = (await rows<{ token: string }>('SELECT token FROM operation_lock WHERE id = ?', id))[0];
  if (lock?.token !== token) throw new Error('FrameMark is saving another change. Try again in a moment.');
  try {
    return await run();
  } finally {
    try {
      await write('DELETE FROM operation_lock WHERE id = ? AND token = ?', id, token);
    } catch {
      console.warn('Could not release FrameMark operation lease');
    }
  }
}
