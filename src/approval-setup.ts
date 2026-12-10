import api, { route } from '@forge/api';
import { getIssue, getProject, JiraError } from './jira';

export interface GateTransition { id: string; name: string; destination?: string; screen?: boolean }
export interface GateSetup {
  state: 'ready' | 'retry';
  transitions: GateTransition[];
  sampleIssue?: string;
}

export async function getIssueTransitions(issueId: string, includeUnavailable = false): Promise<GateTransition[]> {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueId}/transitions?includeUnavailableTransitions=${String(includeUnavailable)}`);
  if (!response.ok) throw new JiraError(response.status, 'Jira could not list transitions');
  const data = await response.json() as { transitions?: { id: string; name: string; hasScreen?: boolean; to?: { name?: string } }[] };
  return (data.transitions ?? []).map(({ id, name, to, hasScreen }) => ({ id, name, destination: to?.name,
    ...(hasScreen ? { screen: true } : {}) }));
}

export async function getGateSetup(projectKey: string, issueKey?: string): Promise<GateSetup> {
  const project = await getProject(projectKey);
  const empty: GateSetup = { state: 'ready', transitions: [] };
  if (!issueKey) return empty;

  // Jira exposes transition names with read:jira-work. Reading validator settings
  // needs a separate workflow scope, so the editor is the source of truth.
  try {
    const issue = await getIssue(issueKey);
    if (issue.fields.project.id !== project.id) return empty;
    return {
      state: 'ready',
      sampleIssue: issue.key,
      transitions: await getIssueTransitions(issue.id, true),
    };
  } catch (error) {
    if (error instanceof JiraError && [401, 403, 404].includes(error.status)) return empty;
    return { ...empty, state: 'retry' };
  }
}
