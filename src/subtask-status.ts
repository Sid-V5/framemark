import { InvocationError, InvocationErrorCode } from '@forge/events';
import { needsWork } from '@framemark/core';
import { commentOnDeniedP0, getIssueAsApp, getStatusCategoryAsApp, getSubtaskStatusAsApp, JiraError, syncSubtaskLabelAsApp } from './jira';
import type { JiraChangelog } from './jira';
import { canResolveP0 } from './reviews';
import { decodeRoles, getAsset, notes, rows, withLock, write } from './store';

interface IssueUpdate {
  selfGenerated?: boolean;
  issue?: { id?: string };
  atlassianId?: string;
  changelog?: JiraChangelog;
  retryContext?: { retryCount?: number };
}

const statusChange = (entry?: JiraChangelog) => entry?.items?.find(({ field, fieldId }) => (fieldId ?? field) === 'status');

export async function syncSubtaskStatus(event: IssueUpdate) {
  const subtaskId = event.issue?.id;
  const changeId = event.changelog?.id;
  const change = statusChange(event.changelog);
  if (event.selfGenerated || !subtaskId || !changeId || !/^\d{1,32}$/.test(changeId) || !change?.to) return;
  const destination = change.to;

  try {
    const [link] = await rows<{ asset_id: string }>('SELECT asset_id FROM note WHERE subtask_id = ? LIMIT 1', subtaskId);
    if (!link) return;
    await withLock(`asset:${link.asset_id}`, async () => {
      const asset = await getAsset(link.asset_id);
      if (!asset) return;
      const seen = await rows<{ jira_status_event: string }>(
        'SELECT jira_status_event FROM note WHERE asset_id = ? AND subtask_id = ? AND jira_status_event IS NOT NULL',
        asset.id, subtaskId);
      if (seen.some(({ jira_status_event }) => BigInt(jira_status_event) >= BigInt(changeId))) return;

      const stored = await notes(asset);
      const parents = new Set(stored.map(({ parentNoteId }) => parentNoteId));
      const note = stored.find(({ subtaskId: id, id: noteId }) => id === subtaskId && !parents.has(noteId));
      if (!note) return;
      const subtask = await getSubtaskStatusAsApp(subtaskId);
      const status = subtask.fields.status;
      if (subtask.fields.parent?.id !== asset.id || subtask.fields.project.id !== asset.project_id ||
        status?.id !== destination || !status.statusCategory?.key) return;
      // A delayed event can have the same destination as a more recent transition by another actor.
      const latestChange = subtask.changelog?.histories.find(statusChange);
      if (!latestChange) throw new Error('Jira has not returned the sub-task status change yet.');
      if (latestChange.id !== changeId) return;

      const done = status.statusCategory.key === 'done';
      if (!done && (!change.from || await getStatusCategoryAsApp(change.from) !== 'done')) return;

      const roles = decodeRoles(asset.role_policy);
      const next = done ? 'fixed' : 'open';
      if (done && note.priority === 'P0') {
        const actor = event.atlassianId ?? latestChange.author?.accountId;
        const owner = asset.owner_account_id ?? (roles || !actor || actor === note.authorAccountId ? undefined :
          (await getIssueAsApp(asset.id, 'creator')).fields.creator?.accountId);
        if (!canResolveP0(note, actor, roles, owner)) {
          if (needsWork(note)) await commentOnDeniedP0(subtaskId, changeId);
          await write('UPDATE note SET jira_status_event = ? WHERE asset_id = ? AND id = ?', changeId, asset.id, note.id);
          return;
        }
      }
      const history = note.status === next ? note.history : [...note.history, {
        versionId: note.versionId, frame: note.frame, result: done ? 'fixed' : 'reopened', at: new Date().toISOString(),
      }];
      await write('UPDATE note SET status = ?, history_json = ?, jira_status_event = ? WHERE asset_id = ? AND id = ?',
        next, JSON.stringify(history), changeId, asset.id, note.id);
      await syncSubtaskLabelAsApp(subtaskId, subtask.fields.labels, next);
    });
  } catch (error) {
    if (error instanceof JiraError && error.status === 404) return;
    const attempt = event.retryContext?.retryCount ?? 0;
    if (attempt >= 4) throw error;
    return new InvocationError({ retryAfter: 5 * 2 ** attempt, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
  }
}
