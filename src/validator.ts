import { isDeepStrictEqual } from 'node:util';
import { decideApproval } from './approval';
import { getIssueAttachments } from './jira';
import { approvalSnapshot, rows } from './store';

export async function validateApproval(event: { issue?: { id?: string; key?: string }; user?: { accountId?: string } }) {
  const issue = event.issue;
  if (!issue?.id || !issue.key) return { result: false, errorMessage: 'FrameMark could not identify the work item.' };
  const actor = event.user?.accountId;
  const denied = { result: false, errorMessage: 'FrameMark could not verify your access to the Jira work item.' };
  if (!actor) return denied;
  try {
    // FrameMark's own note sub-tasks often share the parent's workflow. They are not approval targets,
    // and closing one is governed by the sub-task status sync, so the gate must not block them.
    const [note] = await rows<{ id: string }>('SELECT id FROM note WHERE subtask_id = ? LIMIT 1', issue.id);
    if (note) return { result: true };
    const snapshot = await approvalSnapshot(issue.id);
    // Ordinary Jira work items with no registered FrameMark cut pass through a shared workflow untouched.
    if (!snapshot.cuts.length) return { result: true };
    const visible = await getIssueAttachments(issue.id, actor).catch(() => undefined);
    if (!visible) return denied;
    const current = await approvalSnapshot(issue.id);
    const decision = decideApproval(current, visible);
    if (!decision.allowed) return { result: false, errorMessage: decision.message };
    if (!isDeepStrictEqual(decideApproval(snapshot, visible), decision)) {
      return { result: false, errorMessage: 'FrameMark approval changed during this transition. Check approval and try again.' };
    }
    return { result: true };
  } catch {
    return { result: false, errorMessage: 'FrameMark could not verify approval. Try again when review storage is available.' };
  }
}
