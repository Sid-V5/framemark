import { checkApproval, cutIdentity, defaultRoles } from '@framemark/core';
import { issueHasAttachment } from './jira';
import type { JiraIssue } from './jira';
import type { approvalSnapshot } from './store';

type GateData = Pick<Awaited<ReturnType<typeof approvalSnapshot>>, 'cuts' | 'p0' | 'signOffs' | 'roles'>;

export function decideApproval({ cuts, p0, signOffs, roles }: GateData, issue: { fields: Pick<JiraIssue['fields'], 'attachment'> }) {
  const latest = cuts.at(-1);
  const available = latest?.sourceKind !== 'attachment' || issueHasAttachment(issue, latest.ref);
  const evidence = cuts.map((cut, index) => {
    const previous = cuts[index - 1];
    if (!previous || (cut.sourceKind === 'bundled' && previous.sourceKind === 'bundled')) return cut;
    const identity = cutIdentity(cut);
    // Browser samples guide triage. Only matching content fingerprints can clear a non-bundled comparison.
    const verifiedMatch = cut.sourceKind !== 'local' && previous.sourceKind !== 'local' && identity && identity === cutIdentity(previous);
    return { ...cut, changeWindows: verifiedMatch ? [] : null };
  });
  const signatures = roles ? signOffs : signOffs.map((sign) => {
    if (sign.roleId || !cuts.some((cut) => cut.id === sign.versionId && cutIdentity(cut) === sign.identity)) return sign;
    const [role] = defaultRoles;
    return { ...sign, roleId: role!.id, roleName: role!.name };
  });
  return checkApproval(evidence, p0, signatures, available, roles ?? defaultRoles);
}
