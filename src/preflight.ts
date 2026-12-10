import api, { route } from '@forge/api';
import { getIssueTypes, getProject, parentType, subtaskType } from './jira';
import type { JiraProject } from './jira';

export interface PreflightCheck { label: string; fix?: string; blocksDemo?: boolean }
export interface Preflight { checks: PreflightCheck[]; workflowSupported: boolean }

async function createFields(projectId: string, type: string) {
  const known = new Map<string, CreateField>();
  for (let startAt = 0; ;) {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/createmeta/${projectId}/issuetypes/${type}?startAt=${startAt}&maxResults=50`);
    if (!response.ok) throw new Error('Jira could not read the create screen.');
    const page = await response.json() as { total?: number; isLast?: boolean;
      fields?: CreateField[]; values?: CreateField[] };
    const fields = page.fields ?? page.values ?? [];
    for (const field of fields) {
      const id = field.fieldId ?? field.key;
      if (id) known.set(id, field);
    }
    startAt += fields.length;
    if (!fields.length || page.isLast || startAt >= (page.total ?? startAt)) return known;
  }
}

interface CreateField { fieldId?: string; key?: string; name: string; required: boolean; hasDefaultValue?: boolean }
const parentFields = ['project', 'issuetype', 'summary', 'description', 'labels'];

async function checkCreateFields(projectId: string, type: string, subtask = false) {
  const fields = await createFields(projectId, type);
  const supplied = subtask ? [...parentFields, 'parent'] : parentFields;
  const missing = [...fields].filter(([id, field]) => field.required && !field.hasDefaultValue && !supplied.includes(id))
    .map(([, field]) => field.name);
  const fixes = [];
  if (missing.length) fixes.push(`Set defaults or make these fields optional on the create screen: ${missing.join(', ')}.`);
  if (!fields.has('summary')) fixes.push('Add Summary to this work item type’s create screen.');
  // Jira create metadata can omit Labels on business projects while the create endpoint still accepts them,
  // so a missing entry here is not evidence that the recovery label will be rejected.
  return { fix: fixes.join(' ') || undefined, description: fields.has('description') };
}

export async function subtaskCreateSetup(projectId: string, type: string) {
  const fields = await checkCreateFields(projectId, type, true);
  return fields.fix ? undefined : { type, description: fields.description };
}

export async function preflight(projectKey: string): Promise<Preflight> {
  const { checks, workflowSupported } = await checkProjectSetup(await getProject(projectKey));
  return { checks, workflowSupported };
}

export async function checkProjectSetup(project: JiraProject) {
  const team = project.style === 'next-gen' || project.style === 'team-managed';
  const checks: PreflightCheck[] = [{ label: team ? 'Team-managed project' : 'Company-managed project',
    fix: team ? 'Use a company-managed project to install the Jira approval gate. You can still review cuts here.' : undefined }];
  const [types, attachments, permissions] = await Promise.allSettled([
    getIssueTypes(project.id),
    api.asUser().requestJira(route`/rest/api/3/attachment/meta`),
    api.asUser().requestJira(
      route`/rest/api/3/mypermissions?projectId=${project.id}&permissions=ADMINISTER,CREATE_ATTACHMENTS`),
  ]);
  let parent: string | undefined;
  let subtask: string | undefined;
  if (types.status === 'fulfilled') {
    try { parent = parentType(types.value); } catch { /* Report below. */ }
    try { subtask = subtaskType(types.value); } catch { /* Report below. */ }
  }
  if (!parent) checks.push({ label: 'Standard work item type', blocksDemo: true,
    fix: 'Add a standard work item type such as Task and grant Create work items permission.' });
  checks.push({ label: 'Sub-task work item type', fix: subtask ? undefined :
    'Enable sub-tasks and add a Sub-task type to this project. FrameMark can use a comment on the parent in the meantime.' });
  const [parentCreate, subtaskCreate] = await Promise.all(([
    ['Parent create fields', parent, false],
    ['Sub-task create fields', subtask, true],
  ] as const).map(async ([label, type, isSubtask]) => {
    if (!type) return;
    try {
      const { fix, description } = await checkCreateFields(project.id, type, isSubtask);
      return { check: { label, fix, blocksDemo: !!fix && !isSubtask }, description };
    } catch {
      return { check: { label, blocksDemo: !isSubtask, fix: 'Check the required fields on this work item type’s create screen.' }, description: false };
    }
  }));
  for (const create of [parentCreate, subtaskCreate]) if (create) checks.push(create.check);
  const permsResponse = permissions.status === 'fulfilled' && permissions.value.ok ? await permissions.value.json() : undefined;
  const perms = permsResponse?.permissions;
  const attachmentSettings = attachments.status === 'fulfilled' && attachments.value.ok ? await attachments.value.json() : undefined;
  checks.push({ label: 'Jira attachments',
    fix: attachmentSettings?.enabled === false ? 'Enable attachments in Jira settings to save frame evidence and approval records.'
      : perms?.CREATE_ATTACHMENTS?.havePermission === false ? 'Grant Create attachments permission in this project.'
      : !attachmentSettings ? 'Check that attachments are enabled in Jira settings.' : undefined });
  checks.push({ label: 'Workflow administrator', fix: team ? 'Set up the gate in a company-managed project.'
    : perms?.ADMINISTER?.havePermission ? undefined : 'Ask a Jira administrator to add the FrameMark validator and publish the workflow.' });
  return { checks, workflowSupported: !team, parent, parentDescription: parentCreate?.description,
    subtask: subtask && subtaskCreate && !subtaskCreate.check.fix ? { type: subtask, description: subtaskCreate.description } : undefined };
}
