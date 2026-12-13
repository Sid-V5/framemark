import { createHash, randomUUID } from 'node:crypto';
import api, { route } from '@forge/api';
import type { APIResponse } from '@forge/api';
import { formatTimecode, msToFrame, STATUSES } from '@framemark/core';
import type { NoteStatus, Version } from '@framemark/core';
import { rows, write } from './store';
import type { StoredNote } from './store';

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const VIDEO_CHUNK_BYTES = 320 * 1024;
export const MAX_PNG_BYTES = 340_000;
export interface JiraRef { id: string; key: string }
export interface JiraProject extends JiraRef { self: string; style?: string; simplified?: boolean }
export interface Attachment { id: string | number; size: number; filename: string; mimeType: string }
interface JiraStatus { id?: string; name: string; statusCategory?: { key: string } }
export interface JiraChange { field: string; fieldId?: string; from?: string | null; to?: string | null }
export interface JiraChangelog { id?: string; items?: JiraChange[]; author?: { accountId?: string } }
export interface JiraIssue extends JiraRef {
  self: string;
  fields: { summary: string; project: JiraProject; attachment?: Attachment[]; labels?: string[];
    creator?: { accountId: string }; status?: JiraStatus; parent?: JiraRef };
}
interface IssueType { id: string; name: string; subtask: boolean; hierarchyLevel?: number }

const json = (method: string, data: unknown) => ({
  method, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});
export class JiraError extends Error {
  constructor(public status: number, message: string) { super(`${message} (Jira ${status}).`); }
}
async function checked<T>(response: APIResponse, message: string): Promise<T> {
  if (!response.ok) throw new JiraError(response.status, message);
  return response.json();
}

export async function getIssue(keyOrId: string, fields = 'summary,project,attachment,labels,creator,status') {
  return checked<JiraIssue>(await api.asUser().requestJira(
    route`/rest/api/3/issue/${keyOrId}?fields=${fields}`),
  'You need access to this Jira work item');
}

export async function getSubtaskStatusAsApp(issueId: string) {
  return checked<JiraIssue & { changelog?: { histories: JiraChangelog[] } }>(await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueId}?fields=parent,project,status,labels&expand=changelog`),
  'FrameMark could not read the Jira sub-task status');
}

export async function getIssueAsApp(issueId: string, fields: string) {
  return checked<JiraIssue>(await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}?fields=${fields}`),
    'FrameMark could not read the Jira work item');
}

export async function getStatusCategoryAsApp(statusId: string) {
  const status = await checked<JiraStatus>(await api.asApp().requestJira(route`/rest/api/3/status/${statusId}`),
    'FrameMark could not read the Jira status');
  return status.statusCategory?.key;
}

export async function getIssueAttachments(keyOrId: string, accountId?: string) {
  const jira = accountId ? api.asUser(accountId) : api.asUser();
  return checked<{ fields: Pick<JiraIssue['fields'], 'attachment'> }>(await jira.requestJira(
    route`/rest/api/3/issue/${keyOrId}?fields=attachment`), 'You need access to this Jira work item');
}

export async function getProject(keyOrId: string) {
  return checked<JiraProject>(await api.asUser().requestJira(route`/rest/api/3/project/${keyOrId}`),
    'You need access to this Jira project');
}

export async function requireEdit(issueKey: string) {
  const response = await checked<{ permissions: { EDIT_ISSUES?: { havePermission: boolean } } }>(
    await api.asUser().requestJira(route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=EDIT_ISSUES`),
    'Jira could not verify Edit work items permission');
  if (!response.permissions.EDIT_ISSUES?.havePermission) throw new Error('You need Edit work items permission to make this change.');
}

export async function reviewerNames(ids: string[]) {
  // Jira rejects a bulk lookup that repeats an account ID, and one person often signs several roles.
  const accountIds = [...new Set(ids)];
  const names = new Map<string, string>();
  const batchSize = 24;
  try {
    for (let offset = 0; offset < accountIds.length; offset += batchSize) {
      const batch = accountIds.slice(offset, offset + batchSize);
      for (let startAt = 0; startAt < batch.length;) {
        const params = new URLSearchParams({ startAt: String(startAt), maxResults: String(batchSize) });
        for (const id of batch) params.append('accountId', id);
        const response = await api.asUser().requestJira(route`/rest/api/3/user/bulk?${params}`);
        if (!response.ok) break;
        const page = await response.json() as { values: { accountId: string; displayName: string }[]; isLast?: boolean; total?: number };
        for (const { accountId, displayName } of page.values) names.set(accountId, displayName);
        startAt += page.values.length;
        if (!page.values.length || page.isLast || startAt >= (page.total ?? batch.length)) break;
      }
    }
  } catch { /* Display names are subject to the viewer's Jira permissions. */ }
  return names;
}

export function issueHasAttachment(issue: { fields: Pick<JiraIssue['fields'], 'attachment'> }, attachmentId: string) {
  return !!issue.fields.attachment?.some((item) => String(item.id) === attachmentId);
}

export async function getIssueTypes(projectId: string) {
  const types: IssueType[] = [];
  for (let start = 0; ;) {
    const page = await checked<{ issueTypes?: IssueType[]; values?: IssueType[]; total?: number; isLast?: boolean }>(
      await api.asUser().requestJira(route`/rest/api/3/issue/createmeta/${projectId}/issuetypes?startAt=${start}&maxResults=50`),
      'Jira could not list work item types. Check Create work items permission');
    const batch = page.issueTypes ?? page.values ?? [];
    types.push(...batch);
    start += batch.length;
    if (!batch.length || page.isLast || start >= (page.total ?? start)) return types;
  }
}

export function subtaskType(types: IssueType[]) {
  const type = types.find((item) => item.subtask || item.hierarchyLevel === -1);
  if (!type) throw new Error('Enable a sub-task work item type in this Jira project.');
  return type.id;
}

export function parentType(types: IssueType[]) {
  const standard = types.filter((item) => !item.subtask && (item.hierarchyLevel ?? 0) === 0);
  const type = standard.find((item) => item.name.toLowerCase() === 'task') ?? standard[0];
  if (!type) throw new Error('This project needs a standard work item type for the demo.');
  return type.id;
}

type AdfNode = { type: 'paragraph'; content: { type: 'text'; text: string }[] };
export function description(...lines: string[]) {
  return { type: 'doc', version: 1, content: lines.flatMap((line) => line.split(/\r?\n/))
    .map((text): AdfNode => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })) };
}

export async function searchIssues<T extends JiraRef>(jql: string, fields: string[]) {
  const issues: T[] = [];
  let nextPageToken: string | undefined;
  do {
    const page: { issues: T[]; nextPageToken?: string; isLast?: boolean } = await checked(
      await api.asUser().requestJira(route`/rest/api/3/search/jql`,
        json('POST', { jql, fields, maxResults: 100, nextPageToken })), 'Jira could not search for FrameMark work items');
    issues.push(...page.issues);
    nextPageToken = page.isLast ? undefined : page.nextPageToken;
  } while (nextPageToken);
  return issues;
}

// Jira does not accept an idempotency key for issue creation. Journal the marker before
// the POST so a later caller can find the issue if the returned ID was lost.
export async function createOnce(operation: string, jql: string, fields: Record<string, unknown>,
  properties?: { key: string; value: unknown }[]): Promise<JiraRef & { created?: true }> {
  const journal = (await rows<{ issue_id: string | null; issue_key: string | null; marker: string | null }>(
    'SELECT issue_id, issue_key, marker FROM jira_create WHERE id = ?', operation))[0];
  if (journal?.issue_id && journal.issue_key) return { id: journal.issue_id, key: journal.issue_key };
  let issue: JiraRef;
  let created: true | undefined;
  if (journal) {
    const label = journal.marker ?? 'framemark-' + createHash('sha256').update(operation).digest('hex').slice(0, 32);
    const matches = await searchIssues<JiraRef>(`${jql} AND labels = "${label}"`, ['key']);
    const [match] = matches;
    if (!match || matches.length !== 1) throw new Error('Jira has not confirmed a previous create request. Retry when the created work item is visible to you.');
    issue = match;
  } else {
    const label = `framemark-${randomUUID()}`;
    await write('INSERT INTO jira_create (id, attempted_at, marker) VALUES (?, ?, ?)', operation, Date.now(), label);
    const labels = Array.isArray(fields.labels) ? fields.labels : [];
    const response = await api.asUser().requestJira(route`/rest/api/3/issue`,
      json('POST', { fields: { ...fields, labels: [...labels, label] }, properties }));
    if (!response.ok && [400, 401, 403, 404, 422].includes(response.status)) {
      await write('DELETE FROM jira_create WHERE id = ? AND issue_id IS NULL', operation);
    }
    issue = await checked<JiraRef>(response, 'Jira could not create the work item. Check the work item type, required fields and permissions');
    created = true;
  }
  await write('UPDATE jira_create SET issue_id = ?, issue_key = ? WHERE id = ?', issue.id, issue.key, operation);
  return { ...issue, created };
}

const statusLabel = (status: NoteStatus) => `framemark-${status}`;

const PRIORITY_NAMES: Record<StoredNote['priority'], string[]> = {
  P0: ['highest', 'blocker', 'critical', 'p0'],
  P1: ['high', 'major', 'p1'],
  P2: ['medium', 'normal', 'p2'],
  P3: ['low', 'minor', 'lowest', 'trivial', 'p3'],
};

export async function priorityOptions(issueId: string) {
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}/editmeta`);
    if (!response.ok) return;
    const meta = await response.json() as { fields?: { priority?: { allowedValues?: { id: string; name: string }[] } } };
    return meta.fields?.priority?.allowedValues ?? [];
  } catch { /* The sub-task keeps the project default priority. */ }
}

/** Best effort: maps FrameMark P0 to P3 onto the site's Jira priorities without blocking note creation. */
export async function applyPriority(issueId: string, priority: StoredNote['priority'], options = priorityOptions) {
  try {
    const values = await options(issueId) ?? [];
    const match = PRIORITY_NAMES[priority].map((name) => values.find((value) => value.name.toLowerCase() === name)).find(Boolean);
    if (!match) return;
    await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}`, json('PUT', { fields: { priority: { id: match.id } } }));
  } catch { /* The sub-task keeps the project default priority. */ }
}

export async function getLinkedSubtask(parent: JiraIssue, issueId: string) {
  const issue = await getIssue(issueId, 'summary,project,parent,attachment,labels');
  if (issue.fields.parent?.id === parent.id && issue.fields.project.id === parent.fields.project.id) return issue;
}

export async function createSubtask(parent: JiraIssue, type: string, note: StoredNote, version: Version,
  options = priorityOptions, includeDescription = true) {
  const issue = await createSubtaskIssue(parent, type, note, version, includeDescription);
  if (!issue.created && !await getLinkedSubtask(parent, issue.id)) return;
  await applyPriority(issue.id, note.priority, options);
  return issue;
}

function createSubtaskIssue(parent: JiraIssue, type: string, note: StoredNote, version: Version, includeDescription: boolean) {
  const start = formatTimecode(note.frame, version.fps, version.dropFrame);
  const end = formatTimecode(msToFrame(note.tOutMs, version.fps), version.fps, version.dropFrame);
  const summary = `[${note.priority}] ${start} ${note.body.replace(/\s+/g, ' ')}`;
  const region = note.region;
  const percent = (value: number) => `${Number((value * 100).toFixed(1))}%`;
  const regionDescription = region
    ? [`Frame region · x ${percent(region.x)}, y ${percent(region.y)}, width ${percent(region.width)}, height ${percent(region.height)}`]
    : [];
  return createOnce(`note:${parent.id}:${note.id}`, `parent = "${parent.key}"`, {
    project: { id: parent.fields.project.id }, issuetype: { id: type }, parent: { id: parent.id },
    summary: Array.from(summary).slice(0, 240).join(''),
    description: includeDescription ? description(note.body, `FrameMark · ${version.label} · ${start}–${end} · frame ${note.frame}`,
      `${note.category} · ${note.priority}`, ...regionDescription) : undefined,
    labels: ['framemark-note', statusLabel(note.status)],
  }, [{ key: 'framemark.note', value: {
    id: note.id, cutId: version.id, cut: version.label, frame: note.frame, timecode: start, tInMs: note.tInMs,
    tOutMs: note.tOutMs, region: note.region, shape: note.shape, parentNoteId: note.parentNoteId,
  } }]);
}

async function transitionSubtask(issueId: string, target: 'done' | 'open') {
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}/transitions`);
    if (!response.ok) return;
    const data = await response.json() as { transitions?: { id: string; hasScreen?: boolean; to?: { statusCategory?: { key?: string } } }[] };
    const match = data.transitions?.find((item) => !item.hasScreen && (target === 'done'
      ? item.to?.statusCategory?.key === 'done'
      : item.to?.statusCategory?.key !== 'done'));
    if (!match) return;
    await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}/transitions`, json('POST', { transition: { id: match.id } }));
  } catch { /* Best effort: label and FrameMark SQL state still reflect the decision. */ }
}

export async function syncSubtaskLabelAsApp(issueId: string, existing: string[] | undefined, status: NoteStatus) {
  try {
    const labels = existing ?? [];
    const desired = statusLabel(status);
    const statuses = STATUSES.map(statusLabel);
    const operations: Array<{ add: string } | { remove: string }> = labels
      .filter((label) => label !== desired && statuses.includes(label)).map((label) => ({ remove: label }));
    if (!labels.includes(desired)) operations.push({ add: desired });
    if (!operations.length) return;
    await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}`, json('PUT', { update: { labels: operations } }));
  } catch { /* Best effort: Jira sub-task labels remain non-blocking for status sync. */ }
}

export async function syncStatus(issue: JiraIssue, status: NoteStatus, carried?: { note: StoredNote; target: Version }) {
  const issueId = issue.id;
  const existing = issue.fields.labels ?? [];
  const desired = statusLabel(status);
  const statuses = STATUSES.map(statusLabel);
  const operations: Array<{ add: string } | { remove: string }> = existing
    .filter((label) => label !== desired && statuses.includes(label)).map((label) => ({ remove: label }));
  if (!existing.includes(desired)) operations.push({ add: desired });
  if (!operations.length && !carried) {
    await requireEdit(issueId);
  } else {
    const patch: Record<string, unknown> = operations.length ? { update: { labels: operations } } : {};
    if (carried) {
      const { note, target } = carried;
      const timecode = formatTimecode(note.frame, target.fps, target.dropFrame);
      const currentSummary = /^\[P[0-3]\] \d{2}:\d{2}:\d{2}[:;]\d{2}/;
      if (currentSummary.test(issue.fields.summary)) {
        patch.fields = { summary: issue.fields.summary.replace(/^(\[P[0-3]\]) \S+/, `$1 ${timecode}`) };
      }
      patch.properties = [{ key: 'framemark.current-frame', value: {
        cutId: target.id, cut: target.label, frame: note.frame, timecode, tInMs: note.tInMs, tOutMs: note.tOutMs,
      } }];
    }
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}`, json('PUT', patch));
    if (!response.ok) throw new JiraError(response.status, 'Jira could not update the note sub-task label. Check Edit work items permission');
  }
  if (!carried && (status === 'fixed' || status === 'wontfix')) {
    await transitionSubtask(issueId, 'done');
  } else if (!carried && status === 'open') {
    await transitionSubtask(issueId, 'open');
  }
}

export function decodePng(snapshot: string) {
  if (snapshot.length > Math.ceil(MAX_PNG_BYTES / 3) * 4 + 22 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(snapshot)) {
    throw new Error('Supply a PNG snapshot under 340 KB.');
  }
  const png = Buffer.from(snapshot.slice(22), 'base64');
  if (png.length > MAX_PNG_BYTES || png.length < 33
    || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
    || png.toString('ascii', 12, 16) !== 'IHDR') throw new Error('The snapshot is not a valid PNG.');
  return png;
}

export async function uploadSnapshot(issueId: string, noteId: string, png: Buffer, existingAttachments?: Attachment[]) {
  const filename = `framemark-${createHash('sha256').update(noteId).digest('hex').slice(0, 16)}.png`;
  return uploadFile(issueId, filename, 'image/png', png, existingAttachments);
}

export async function uploadFile(issueId: string, filename: string, mimeType: string, bytes: Buffer, existingAttachments?: Attachment[]) {
  const attachments = existingAttachments ?? (await getIssueAttachments(issueId)).fields.attachment;
  const existing = attachments?.find((item) => item.filename === filename);
  if (existing) return String(existing.id);
  const boundary = randomUUID();
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const [attachment] = await checked<Attachment[]>(await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}/attachments`, {
    method: 'POST',
    headers: { 'X-Atlassian-Token': 'no-check', 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body: Uint8Array.from(body).buffer,
  }), 'Jira could not attach the file. Check Create attachments permission');
  if (!attachment) throw new Error('Jira did not return the attachment.');
  return String(attachment.id);
}

export async function hashAttachment(issue: JiraIssue, ref: string) {
  const file = videoAttachment(issue, ref);
  const response = await api.asUser().requestJira(route`/rest/api/3/attachment/content/${ref}?redirect=false`);
  if (!response.ok) throw new JiraError(response.status, 'Jira could not read the cut for its SHA-256 fingerprint');
  const hash = createHash('sha256');
  let length = 0;
  const { body } = response as APIResponse & { body?: AsyncIterable<Uint8Array> | null };
  if (body?.[Symbol.asyncIterator]) {
    for await (const chunk of body) {
      length += chunk.byteLength;
      if (length > file.size) break;
      hash.update(chunk);
    }
  } else {
    const bytes = new Uint8Array(await response.arrayBuffer());
    length = bytes.byteLength;
    hash.update(bytes);
  }
  if (length !== file.size) throw new Error('Jira returned an incomplete video attachment.');
  return hash.digest('hex');
}

export async function addEvidenceComment(issue: JiraIssue, note: StoredNote, version: Version, snapshotId: string) {
  const marker = `FrameMark note ${note.id}`;
  for (let startAt = 0; ;) {
    const page = await checked<{ comments: { body: unknown }[]; total: number }>(
      await api.asUser().requestJira(route`/rest/api/3/issue/${issue.id}/comment?startAt=${startAt}&maxResults=50&orderBy=-created`),
      'Jira could not check for the frame note comment');
    if (page.comments.some(({ body }) => JSON.stringify(body).includes(JSON.stringify(marker)))) return;
    startAt += page.comments.length;
    if (!page.comments.length || startAt >= page.total) break;
  }
  const time = formatTimecode(note.frame, version.fps, version.dropFrame);
  const body = description(`[${note.priority}] ${version.label} at ${time}`, note.body, marker);
  const attachment = `${new URL(issue.self).origin}/rest/api/3/attachment/content/${snapshotId}`;
  body.content.splice(2, 0, { type: 'paragraph', content: [
    { type: 'text', text: 'Frame PNG', marks: [{ type: 'link', attrs: { href: attachment } }] } as AdfNode['content'][number],
  ] });
  await checked(await api.asUser().requestJira(route`/rest/api/3/issue/${issue.id}/comment`, json('POST', { body })),
    'Jira could not add the frame note to the parent. Check Add comments permission');
}

export async function commentOnDeniedP0(issueId: string, changeId: string) {
  const jira = api.asApp();
  const key = 'framemark.p0-status-event';
  for (let startAt = 0; ;) {
    const page = await checked<{ comments: { properties?: { key: string; value: unknown }[] }[]; total: number }>(
      await jira.requestJira(route`/rest/api/3/issue/${issueId}/comment?startAt=${startAt}&maxResults=50&orderBy=-created&expand=properties`),
      'FrameMark could not check for a P0 status comment');
    if (page.comments.some(({ properties }) => properties?.some((property) =>
      property.key === key && property.value === changeId))) return;
    startAt += page.comments.length;
    if (!page.comments.length || startAt >= page.total) break;
  }
  await checked(await jira.requestJira(route`/rest/api/3/issue/${issueId}/comment`, json('POST', {
    body: description('The FrameMark P0 remains open. Only the note author or an assigned reviewer can mark it fixed.'),
    properties: [{ key, value: changeId }],
  })), 'FrameMark could not add a P0 status comment');
}

export async function findReviewers(query: string) {
  return checked<{ accountId: string; displayName: string; active: boolean }[]>(
    await api.asUser().requestJira(route`/rest/api/3/user/search?query=${query}&maxResults=8`),
    'Jira could not search for reviewers');
}

export async function transitionIssue(issue: JiraIssue, transitionId: string) {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issue.id}/transitions`,
    json('POST', { transition: { id: transitionId } }));
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { errorMessages?: string[]; errors?: Record<string, string> };
    throw new Error([...data.errorMessages ?? [], ...Object.values(data.errors ?? {})].join(' ') ||
      'Jira could not run this transition. Open the work item to check the workflow and any required fields.');
  }
}

export const isVideo = (file: Attachment) => /^video\//i.test(file.mimeType) || /\.(mp4|webm|mov|m4v)$/i.test(file.filename);
export function videoAttachment(issue: { fields: Pick<JiraIssue['fields'], 'attachment'> }, ref: string) {
  const file = issue.fields.attachment?.find((item) => String(item.id) === ref && isVideo(item));
  if (!file) throw new Error('This video attachment is unavailable. Open a local copy to continue.');
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_VIDEO_BYTES) {
    throw new Error('Choose a Jira video attachment of 50 MiB or less, or open a local copy.');
  }
  return file;
}

export async function readVideoChunk(issue: { fields: Pick<JiraIssue['fields'], 'attachment'> }, ref: string, offset: number) {
  const file = videoAttachment(issue, ref);
  if (offset >= file.size) throw new Error('The attachment offset is outside the video.');
  const end = Math.min(file.size, offset + VIDEO_CHUNK_BYTES) - 1;
  const response = await api.asUser().requestJira(route`/rest/api/3/attachment/content/${ref}?redirect=false`,
    { headers: { Range: `bytes=${offset}-${end}` } });
  const fullFile = offset === 0 && end === file.size - 1;
  if (response.status !== 206 && !(fullFile && response.status === 200)) {
    throw new Error('Jira could not stream this video attachment. Open a local copy to continue.');
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== end - offset + 1 || (response.status === 206
    && response.headers.get('content-range') !== `bytes ${offset}-${end}/${file.size}`)) {
    throw new Error('Jira returned an incomplete video attachment. Open a local copy to continue.');
  }
  return Buffer.from(bytes).toString('base64');
}
