import { privacy } from '@forge/api';
import { migrate } from './schema';
import { ANONYMOUS, decodeRoles, DEMO_AUTHOR, rows, write } from './store';

export async function cleanupPersonalData() {
  const now = Date.now();
  const due = await rows<{ account_id: string; updated_at: string }>(`
    SELECT subjects.account_id, MIN(subjects.created_at) AS updated_at
    FROM (
      SELECT author_account_id AS account_id, created_at FROM note
      UNION ALL
      SELECT author_account_id AS account_id, created_at FROM reply
      UNION ALL
      SELECT account_id, signed_at AS created_at FROM sign_off
      UNION ALL
      SELECT account_id, signed_at AS created_at FROM role_signature
      UNION ALL
      SELECT account_id, created_at FROM role_subject
      UNION ALL
      SELECT owner_account_id AS account_id, created_at FROM asset
    ) subjects LEFT JOIN privacy_report report ON report.account_id = subjects.account_id
    WHERE subjects.account_id NOT IN (?, ?) AND (report.report_after IS NULL OR report.report_after <= ?)
    GROUP BY subjects.account_id ORDER BY MIN(subjects.created_at), subjects.account_id LIMIT 90`,
    DEMO_AUTHOR, ANONYMOUS, now);
  if (!due.length) return;
  const results = await privacy.reportPersonalData(due.map(({ account_id, updated_at }) => ({
    accountId: account_id, updatedAt: updated_at,
  })));
  const flagged = new Set(results.filter(({ status }) => status === 'closed' || status === 'updated').map(({ accountId }) => accountId));
  const accounts = due.map(({ account_id }) => account_id);
  const remove = accounts.filter((account) => flagged.has(account));
  const retain = accounts.filter((account) => !flagged.has(account));
  if (remove.length) {
    const removed = new Set(remove);
    const placeholders = remove.map(() => '?').join(', ');
    await write(`UPDATE note SET author_account_id = NULL WHERE author_account_id IN (${placeholders})`, ...remove);
    await write(`UPDATE reply SET author_account_id = NULL WHERE author_account_id IN (${placeholders})`, ...remove);
    await write(`UPDATE sign_off SET account_id = NULL WHERE account_id IN (${placeholders})`, ...remove);
    await write(`UPDATE role_signature SET account_id = NULL WHERE account_id IN (${placeholders})`, ...remove);
    for (const asset of await rows<{ id: string; role_policy: unknown }>(`SELECT a.id, a.role_policy FROM asset a
      WHERE EXISTS (SELECT 1 FROM role_subject s WHERE s.asset_id = a.id AND s.account_id IN (${placeholders}))`, ...remove)) {
      const policy = decodeRoles(asset.role_policy);
      if (policy?.some((role) => role.accountId && removed.has(role.accountId))) {
        await write('UPDATE asset SET role_policy = ? WHERE id = ?', JSON.stringify(policy.map((role) =>
          role.accountId && removed.has(role.accountId) ? { ...role, accountId: undefined } : role)), asset.id);
      }
    }
    await write(`DELETE FROM role_subject WHERE account_id IN (${placeholders})`, ...remove);
    await write(`UPDATE asset SET owner_account_id = NULL WHERE owner_account_id IN (${placeholders})`, ...remove);
    await write(`DELETE FROM privacy_report WHERE account_id IN (${placeholders})`, ...remove);
  }
  if (retain.length) {
    const nextReport = now + 6 * 86_400_000;
    await write(`INSERT INTO privacy_report (account_id, report_after) VALUES ${retain.map(() => '(?, ?)').join(', ')}
      ON DUPLICATE KEY UPDATE report_after = VALUES(report_after)`, ...retain.flatMap((account) => [account, nextReport]));
  }
}

export async function maintain() {
  await migrate();
  await cleanupPersonalData();
}

export async function retireDeletedDemo(event: { eventType?: string; issue?: { id?: string } }) {
  if (event.eventType !== 'avi:jira:deleted:issue' || !event.issue?.id) return;
  await write("DELETE FROM jira_create WHERE issue_id = ? AND id LIKE 'demo:coverline-desk:%'", event.issue.id);
}
