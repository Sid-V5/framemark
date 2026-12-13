import { DatabaseSync } from 'node:sqlite';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import seed from '../demo-assets/out/notes.json';

const forge = vi.hoisted(() => ({
  jira: vi.fn(), jiraAsActor: vi.fn(), jiraAsApp: vi.fn(), confluence: vi.fn(), privacy: vi.fn(), prepare: vi.fn(),
  migrations: new Map<string, string>(),
}));
vi.mock('@forge/api', () => ({
  default: { asUser: (accountId?: string) => ({ requestJira: accountId
    ? (url: string, options: unknown) => forge.jiraAsActor(accountId, url, options) : forge.jira,
    requestConfluence: forge.confluence }), asApp: () => ({ requestJira: forge.jiraAsApp }) },
  route: (parts: TemplateStringsArray, ...args: unknown[]) =>
    parts.reduce((path, part, index) => {
      const value = args[index - 1];
      return path + (index ? value instanceof URLSearchParams ? value.toString() : encodeURIComponent(String(value)) : '') + part;
    }, ''),
  privacy: { reportPersonalData: forge.privacy },
}));
vi.mock('@forge/sql', () => ({
  default: { prepare: forge.prepare },
  migrationRunner: {
    enqueue(name: string, query: string) { forge.migrations.set(name, query); return this; },
    async run() { for (const query of forge.migrations.values()) await forge.prepare(query).execute(); },
  },
}));

import { checkGuidelines, detectConflicts, draftFixList, getReviewNotes, markNoteStatus } from '../src/actions';
import { cleanupPersonalData } from '../src/maintenance';
import * as maintenance from '../src/maintenance';
import { resolvers } from '../src/resolvers';
import { validateApproval } from '../src/validator';
import { syncSubtaskStatus } from '../src/subtask-status';
import { migrate } from '../src/schema';
import fingerprints from '../demo-assets/out/fingerprints.json';

let db: DatabaseSync;
const site = 'https://example.atlassian.net';
const project = { id: '101', key: 'DEMO', style: 'classic', self: site + '/rest/api/3/project/101' };
const issue = {
  id: '501', key: 'DEMO-1', self: site + '/rest/api/3/issue/501',
  fields: {
    project, summary: 'Coverline Desk launch video', labels: ['framemark-demo'],
    creator: { accountId: 'reviewer-account' }, status: { name: 'In Review' },
    attachment: [{ id: '414', size: 3, filename: 'take.mp4', mimeType: 'video/mp4' }],
  },
};
const issueContext = { accountId: 'reviewer-account', extension: { issue: { key: issue.key }, project } };
const projectContext = { accountId: 'reviewer-account', extension: { project } };
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH0cAAAAASUVORK5CYII=';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const jiraIssues = new Map<string, typeof issue>();
const demo = () => resolvers.loadDemo({ payload: { projectKey: 'DEMO' }, context: projectContext });
const review = () => resolvers.getReview({ payload: { issueKey: issue.key }, context: issueContext });
const validate = () => validateApproval({ issue: { id: issue.id, key: issue.key }, user: { accountId: issueContext.accountId } });
const actionActor = { principal: { accountId: issueContext.accountId } };
const signature = (versionId: string, identity: string, roleId: string, context = issueContext) => resolvers.signOff({
  payload: { issueKey: issue.key, versionId, identity, roleId }, context,
});
const next = (targetId = 'cut-v2') => resolvers.loadNextDemoCut({ payload: { issueKey: issue.key, targetId }, context: issueContext });
const demoSign = async (versionId: string, number: 2 | 3) => {
  const hash = 'sha256:' + fingerprints[`coverline-desk-v${number}`];
  let result;
  for (const roleId of ['demo-brand', 'demo-legal', 'demo-product-marketing']) result = await signature(versionId, hash, roleId);
  return result;
};
const attachmentHash = 'sha256:' + createHash('sha256').update(Uint8Array.of(1, 2, 3)).digest('hex');
const sign = (versionId: string, identity: string) => signature(versionId, identity, 'review');
const compare = (noteId: string, result: 'fixed' | 'carried', targetFrame?: number, versionId = 'cut-v2') => resolvers.resolveNote({
  payload: { issueKey: issue.key, versionId, noteId, result, targetFrame }, context: issueContext,
});
const cut3 = { id: 'take-v3', assetId: issue.id, label: 'Take v3', sourceKind: 'attachment', ref: '414',
  fps: 24, durationMs: 30_000 };
const addAttachment = () => resolvers.addVersion({ payload: { version: cut3 }, context: issueContext });
const trackedNote = { context: issueContext, payload: {
  requestId: 'a1485de6-10e6-4bda-a9e8-5468bbb5250f', snapshot: png,
  note: { issueKey: issue.key, versionId: cut3.id, tInMs: 1000, tOutMs: 1100, frame: 24,
    region: null, shape: null, body: 'Use the clean take.', priority: 'P0', category: 'edit' },
} };

beforeEach(async () => {
  vi.resetAllMocks();
  jiraIssues.clear();
  db = new DatabaseSync(':memory:');
  // Keep the real SQL queries under test. Translate the MySQL upsert and inline
  // indexes so the Forge SQL mock can execute them against an in-memory database.
  forge.prepare.mockImplementation((query: string) => {
    const statement = query
      .replace(/,\s*(?:UNIQUE KEY|INDEX) \w+ \([^)]+\)/g, '')
      .replace('ADD COLUMN IF NOT EXISTS', 'ADD COLUMN')
      .replace(/ON DUPLICATE KEY UPDATE/g, 'ON CONFLICT DO UPDATE SET')
      .replace(/VALUES\((\w+)\)/g, 'excluded.$1')
      .replace(/\bIF\(/g, 'IIF(');
    const execute = async (...values: unknown[]) => {
      const bound = values.map((value) => typeof value === 'boolean' ? +value : value);
      const prepared = db.prepare(statement);
      return { rows: /^SELECT\b/.test(statement.trim()) ? prepared.all(...bound as never[]) : prepared.run(...bound as never[]) };
    };
    return { execute, bindParams: (...values: unknown[]) => ({ execute: () => execute(...values) }) };
  });
  let serial = 1;
  const comments: { body: unknown }[] = [];
  forge.jiraAsActor.mockImplementation((_accountId, url, options) => forge.jira(url, options));
  forge.jiraAsApp.mockImplementation((url, options) => forge.jira(url, options));
  forge.jira.mockImplementation(async (url: string, options?: { method?: string; body?: string | ArrayBuffer }) => {
    const path = new URL(url, site).pathname;
    if (/issuetypes\/\d+$/.test(path)) return json({ fields: ['summary', 'description', 'labels', 'parent']
      .map((fieldId) => ({ fieldId, name: fieldId })), total: 4 });
    if (path.endsWith('/attachment/meta')) return json({ enabled: true });
    if (path.includes('/createmeta/')) return json({ issueTypes: [
      { id: '100', name: 'Task', hierarchyLevel: 0 }, { id: '101', name: 'Sub-task', subtask: true },
    ], total: 2 });
    if (path.includes('/project/')) return json(project);
    if (path.endsWith('/status/100')) return json({ id: '100', name: 'In progress', statusCategory: { key: 'indeterminate' } });
    if (path.endsWith('/status/101')) return json({ id: '101', name: 'Verified', statusCategory: { key: 'done' } });
    if (path.endsWith('/mypermissions')) return json({
      permissions: { EDIT_ISSUES: { havePermission: true }, TRANSITION_ISSUES: { havePermission: true },
        ADMINISTER: { havePermission: true }, CREATE_ATTACHMENTS: { havePermission: true } },
    });
    if (path.endsWith('/user/bulk')) {
      const ids = new URL(url, site).searchParams.getAll('accountId');
      // Jira answers 400 when an account ID repeats.
      if (new Set(ids).size !== ids.length) return json({ errorMessages: ['duplicated accountIDs'] }, 400);
      return json({ isLast: true, values: ids.map((accountId) => ({ accountId, displayName: 'Launch Reviewer' })) });
    }
    if (path.endsWith('/search/jql')) {
      const marker = /labels = "([^"]+)"/.exec(JSON.parse(String(options?.body)).jql)?.[1];
      return json({ issues: [...jiraIssues.values()].filter(({ fields }) => !marker || fields.labels?.includes(marker)), isLast: true });
    }
    if (path.endsWith('/issue') && options?.method === 'POST') {
      const { fields } = JSON.parse(String(options.body));
      const created = serial === 1 && !fields.parent ? { ...issue, fields: { ...structuredClone(issue.fields), ...fields, project } }
        : { ...issue, id: String(501 + serial), key: 'DEMO-' + serial,
          fields: { ...fields, project, attachment: [] } };
      serial++;
      jiraIssues.set(created.id, created);
      return json({ id: created.id, key: created.key }, 201);
    }
    if (path.includes('/attachment/content/')) return new Response(new Uint8Array([1, 2, 3]), {
      status: 206, headers: { 'Content-Range': 'bytes 0-2/3' },
    });
    const [, issueRef, child] = path.match(/\/issue\/([^/]+)(?:\/(\w+))?$/) ?? [];
    const found = [...jiraIssues.values()].find(({ id, key }) => id === issueRef || key === issueRef);
    if (!found) return json({}, 404);
    if (child === 'transitions') {
      if (options?.method === 'POST') {
        const { transition } = JSON.parse(String(options.body));
        const validation = await validateApproval({ issue: { id: found.id, key: found.key }, user: { accountId: issueContext.accountId } });
        if (!validation.result) return json({ errorMessages: [validation.errorMessage] }, 400);
        found.fields.status = transition?.id === '21'
          ? { id: '100', name: 'In progress', statusCategory: { key: 'indeterminate' } }
          : { id: '101', name: 'Accepted', statusCategory: { key: 'done' } };
        return new Response(null, { status: 204 });
      }
      const transitions = [{ id: '31', name: 'Clear for launch', to: { name: 'Accepted', statusCategory: { key: 'done' } } }];
      if (found.id !== issue.id) {
        transitions.push({ id: '21', name: 'Reopen', to: { name: 'In progress', statusCategory: { key: 'indeterminate' } } });
      }
      return json({ transitions });
    }
    if (child === 'comment') {
      if (options?.method === 'POST') {
        const comment = JSON.parse(String(options.body));
        comments.push(comment);
        return json(comment, 201);
      }
      return json({ comments, total: comments.length });
    }
    if (child === 'editmeta') return json({ fields: { priority: { allowedValues: [] } } });
    if (child === 'attachments') {
      const body = Buffer.from(options?.body as ArrayBuffer);
      const text = body.toString('utf8');
      const filename = /filename="([^"]+)"/.exec(text)?.[1] ?? '';
      const mimeType = /Content-Type: ([^\r\n]+)/.exec(text)?.[1] ?? '';
      if (mimeType === 'image/png') expect(body.includes(Buffer.from('89504e470d0a1a0a', 'hex'))).toBe(true);
      found.fields.attachment.push({ id: '778', filename, mimeType, size: body.length });
      return json([{ id: 778 }]);
    }
    if (options?.method === 'PUT') {
      const { update, fields } = JSON.parse(String(options.body));
      if (fields?.summary) found.fields.summary = fields.summary;
      for (const operation of update?.labels ?? []) {
        if (operation.add) found.fields.labels.push(operation.add);
        else found.fields.labels = found.fields.labels.filter((label) => label !== operation.remove);
      }
      return new Response(null, { status: 204 });
    }
    return json(found);
  });
  await migrate();
});
afterEach(() => db.close());

it.runIf(!!process.env.FRAMEMARK_PERF_DIR)('counts SQL executions and REST calls at the handler boundary', async () => {
  const counts: Record<string, { sql: number; jira: number; confluence: number }> = {};
  async function count<T>(name: string, run: () => Promise<T>) {
    const mocks = [forge.prepare, forge.jira, forge.confluence];
    const before = mocks.map((mock) => mock.mock.calls.length);
    const result = await run();
    const [sql, jira, confluence] = mocks.map((mock, i) => mock.mock.calls.length - before[i]!) as [number, number, number];
    counts[name] = { sql, jira, confluence };
    return result;
  }
  const request = { payload: { issueKey: issue.key }, context: issueContext };
  expect((await count('loadDemo', demo)).issueKey).toBe(issue.key);
  await resolvers.editRoles({ ...request, payload: { ...request.payload, roles: [
    { name: 'Brand', accountId: 'reviewer-account' }, { name: 'Legal', accountId: 'legal-account' },
    { name: 'Product Marketing', accountId: 'marketing-account' },
  ] } });
  const browserReview = await count('getReview', review);
  expect(browserReview.notes).toHaveLength(7);
  // Twelve visible reviews with one persisted cut each, including the demo.
  for (let i = 1; i < 12; i++) {
    const id = String(600 + i);
    const key = `DEMO-${100 + i}`;
    jiraIssues.set(id, { ...issue, id, key });
    db.prepare(`INSERT INTO asset (id, issue_key, project_id, title, jira_url, demo, created_at)
      SELECT ?, ?, project_id, title, jira_url, 0, created_at FROM asset WHERE id = ?`).run(id, key, issue.id);
    db.prepare(`INSERT INTO version (asset_id, id, position, label, source_kind, ref, fps, duration_ms, drop_frame)
      SELECT ?, id, position, label, source_kind, ref, fps, duration_ms, drop_frame FROM version WHERE asset_id = ?`).run(id, issue.id);
  }
  expect(await count('listReviews', () => resolvers.listReviews({ payload: { projectKey: project.key }, context: projectContext }))).toHaveLength(12);
  const create = (requestId: string, priority: 'P1' | 'P3') => resolvers.createNote({ ...request, payload: {
    requestId, snapshot: priority === 'P1' ? png : undefined,
    note: { issueKey: issue.key, versionId: 'cut-v1', tInMs: 1000, tOutMs: 1000, frame: 24,
      region: null, shape: null, body: 'Nudge the label.', priority, category: 'edit' },
  } });
  expect((await count('createNote P3 local', () => create('a1485de6-10e6-4bda-a9e8-5468bbb5250d', 'P3'))).tracking).toBe('local');
  expect((await count('createNote P1 tracked with PNG', () => create('a1485de6-10e6-4bda-a9e8-5468bbb5250e', 'P1'))).tracking).toBe('subtask');
  expect((await count('checkApproval', () => resolvers.checkApproval(request))).allowed).toBe(false);
  expect((await count('validateApproval', validate)).result).toBe(false);
  for (const [name, run] of Object.entries({ getReviewNotes, detectConflicts, draftFixList })) {
    expect((await count(name, () => run(request.payload))).ok).toBe(true);
  }
  forge.confluence.mockResolvedValueOnce(json({ title: 'Legal', body: { atlas_doc_format: { value: '{}' } } }));
  expect((await count('checkGuidelines', () => checkGuidelines({ ...request.payload, pageId: '123' }))).ok).toBe(true);
  expect((await count('markNoteStatus', () => markNoteStatus({ ...request.payload, noteId: 'brand', status: 'fixed' }, actionActor))).ok).toBe(true);
  const output = process.env.FRAMEMARK_PERF_DIR!;
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'handlers.json'), JSON.stringify(counts, null, 2));
  writeFileSync(join(output, 'review.json'), JSON.stringify(browserReview));
});

describe('Forge review handlers', () => {
  it('invalidates converted or reparented sub-tasks before evidence and status writes', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await addAttachment();
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => url.endsWith('/attachments') ? json({}, 403) : respond(url, options));
    await expect(resolvers.createNote(trackedNote)).rejects.toThrow('Create attachments permission');
    const former = [...jiraIssues.values()].at(-1)!;
    Object.assign(former.fields, { parent: undefined });
    forge.jira.mockImplementation(respond);
    expect(await resolvers.createNote(trackedNote)).toMatchObject({ tracking: 'comment' });
    expect(former.fields.attachment).toEqual([]);
    const second = { ...trackedNote, payload: { ...trackedNote.payload, requestId: 'a1485de6-10e6-4bda-a9e8-5468bbb5251f' } };
    await resolvers.createNote(second);
    const moved = [...jiraIssues.values()].at(-1)!;
    moved.fields.project = { ...project, id: '102', key: 'OTHER' };
    expect(await resolvers.markFixed({ context: issueContext, payload: { noteId: second.payload.requestId } }))
      .toMatchObject({ status: 'fixed', tracking: 'comment-pending', subtaskKey: undefined, snapshotUrl: undefined });
    expect(moved.fields.labels).not.toContain('framemark-fixed');

    forge.jira.mockImplementation((url, options) => {
      if (url.endsWith('/editmeta')) Object.assign([...jiraIssues.values()].at(-1)!.fields, { parent: { id: '999' } });
      return respond(url, options);
    });
    const third = { ...trackedNote, payload: { ...trackedNote.payload, requestId: 'a1485de6-10e6-4bda-a9e8-5468bbb5252f' } };
    expect(await resolvers.createNote(third)).toMatchObject({ tracking: 'comment' });
    expect([...jiraIssues.values()].at(-1)!.fields.attachment).toEqual([]);
  });

  it('requires the P0 author or an assigned reviewer on both resolver and Rovo paths', async () => {
    await demo();
    await next();
    const outsider = { ...issueContext, accountId: 'unrelated-editor' };
    const resolve = { context: outsider, payload: { noteId: 'price', versionId: 'cut-v2', result: 'fixed' } };
    const status = { issueKey: issue.key, noteId: 'price', status: 'wontfix', accountId: issueContext.accountId };
    forge.prepare.mockClear();
    forge.jira.mockClear();
    await expect(resolvers.resolveNote(resolve)).rejects.toThrow('Only the note author or an assigned reviewer');
    expect(await markNoteStatus(status, { principal: { accountId: outsider.accountId } })).toMatchObject({ ok: false });
    expect(await markNoteStatus(status)).toMatchObject({ ok: false });
    expect(forge.prepare.mock.calls.every(([query]) => query.trimStart().startsWith('SELECT'))).toBe(true);
    expect(forge.jira.mock.calls.every(([, options]) => !options?.method)).toBe(true);
    expect((await review()).notes.find(({ id }) => id === 'price')?.status).toBe('open');
    expect(await markNoteStatus(status, actionActor)).toMatchObject({ ok: true });
    db.prepare('UPDATE note SET author_account_id = ? WHERE id = ?').run(outsider.accountId, 'price');
    expect(await resolvers.resolveNote(resolve)).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'price', status: 'fixed' })]));
  });

  it('uses the transition actor for secured issues and hides gate details if access is denied', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await addAttachment();
    await sign(cut3.id, attachmentHash);
    forge.jiraAsApp.mockImplementation(() => json({}, 404));
    expect(await validate()).toEqual({ result: true });
    expect(forge.jiraAsActor).toHaveBeenCalledWith(issueContext.accountId, expect.stringContaining('/501?fields=attachment'), undefined);
    expect(forge.jiraAsApp).not.toHaveBeenCalled();
    forge.jiraAsActor.mockImplementation(() => json({}, 404));
    expect(await validate()).toEqual({ result: false, errorMessage: 'FrameMark could not verify your access to the Jira work item.' });
  });

  it('lets ordinary Jira work items without a registered cut pass a shared workflow', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    expect(await validate()).toEqual({ result: true });
    await addAttachment();
    expect(await validate()).toMatchObject({ result: false, errorMessage: expect.stringContaining('Still waiting for') });
  });

  it('lets FrameMark note sub-tasks pass a gate on a shared workflow', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await addAttachment();
    const note = await resolvers.createNote(trackedNote);
    expect(note).toMatchObject({ tracking: 'subtask' });
    const subtask = [...jiraIssues.values()].at(-1)!;
    expect(await validateApproval({ issue: { id: subtask.id, key: subtask.key }, user: { accountId: issueContext.accountId } }))
      .toEqual({ result: true });
    expect(await validate()).toMatchObject({ result: false });
  });

  it('checks a fresh gate snapshot after the validator Jira read', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await addAttachment();
    await sign(cut3.id, attachmentHash);
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation(async (url, options) => {
      if (url.includes('/501?fields=attachment')) {
        await resolvers.addVersion({ payload: { version: { ...cut3, id: 'concurrent-cut', sourceKind: 'local', ref: 'sha256:' + 'b'.repeat(64) } }, context: issueContext });
      }
      return respond(url, options);
    });
    expect(await validate()).toMatchObject({ result: false });
  });

  it('lets assigned reviewers sign without Jira transition permission', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await addAttachment();
    const legal = { ...issueContext, accountId: 'legal-reviewer' };
    const configured = await resolvers.editRoles({ context: issueContext, payload: { roles: [{ name: 'Legal', accountId: legal.accountId }] } });
    const role = configured.approval.roles[0]!;
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => {
      if (url.includes('permissions=TRANSITION_ISSUES')) return json({ permissions: { TRANSITION_ISSUES: { havePermission: false } } });
      if (url.endsWith('/transitions') && options?.method === 'POST') return json({ errorMessages: ['Jira denied this transition.'] }, 403);
      return respond(url, options);
    });
    expect((await resolvers.getReview({ payload: {}, context: legal })).approval.roles[0]?.canSign).toBe(true);
    expect((await signature(cut3.id, attachmentHash, role.id, legal)).allowed).toBe(true);
    await expect(resolvers.transitionIssue({ context: legal, payload: { transitionId: '31', versionId: cut3.id, identity: attachmentHash } }))
      .rejects.toThrow('Jira denied this transition.');
  });

  it('honors matching legacy approvals only under the default role policy', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await addAttachment();
    const signedAt = '2026-01-01T00:00:00.000Z';
    db.prepare('INSERT INTO sign_off VALUES (?, ?, ?, ?, ?)').run(issue.id, cut3.id, attachmentHash, 'previous-reviewer', signedAt);
    expect(await validate()).toEqual({ result: true });
    expect((await review()).approval).toMatchObject({ allowed: true, signOff: {
      roleId: 'review', roleName: 'Review owner', identity: attachmentHash, signedAt, reviewer: 'Launch Reviewer',
    } });
    const custom = await resolvers.editRoles({ context: issueContext, payload: { roles: [{ id: 'review', name: 'Review' }] } });
    expect(custom.approval.allowed).toBe(false);
    expect(await validate()).toMatchObject({ result: false });
  });

  it('keeps an ambiguous Jira create pending even after a minute without a visible match', async () => {
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation(async (url, options) => {
      if (url.endsWith('/issue') && options?.method === 'POST') {
        await respond(url, options);
        throw new Error('Jira response was lost');
      }
      return respond(url, options);
    });
    await expect(demo()).rejects.toThrow('response was lost');
    db.prepare('UPDATE jira_create SET attempted_at = 0').run();
    forge.jira.mockImplementation((url, options) => url.endsWith('/search/jql') ? json({ issues: [], isLast: true }) : respond(url, options));
    await expect(demo()).rejects.toThrow('previous create request');
    expect(jiraIssues.size).toBe(1);
    forge.jira.mockImplementation(respond);
    expect((await demo()).id).toBe(issue.id);
  });

  it('retries a definitively rejected Jira create immediately', async () => {
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => url.endsWith('/issue') && options?.method === 'POST' ? json({}, 400) : respond(url, options));
    await expect(demo()).rejects.toThrow('Jira could not create');
    forge.jira.mockImplementation(respond);
    expect((await demo()).id).toBe(issue.id);
  });

  it('reloads a moved or confirmed deleted demo and preserves an inaccessible entry', async () => {
    const original = await demo();
    const parent = jiraIssues.get(original.id)!;
    jiraIssues.delete(parent.id);
    await expect(demo()).rejects.toThrow('You need access');
    jiraIssues.set(parent.id, parent);
    expect((await demo()).id).toBe(original.id);
    parent.fields.project = { ...project, id: '103', key: 'OTHER' };
    const replacement = await demo();
    expect(replacement.id).not.toBe(original.id);
    jiraIssues.delete(replacement.id);
    await maintenance.retireDeletedDemo({ eventType: 'avi:jira:deleted:issue', issue: { id: replacement.id } });
    expect((await demo()).id).not.toBe(replacement.id);
  });

  it('reuses an approval attachment when Jira reviewer names change or cannot be read', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await addAttachment();
    await sign(cut3.id, attachmentHash);
    const request = { context: issueContext, payload: { versionId: cut3.id, identity: attachmentHash } };
    const first = await resolvers.attachApprovalRecord(request);
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => url.includes('/user/bulk') ? json({}, 503) : respond(url, options));
    expect(await resolvers.attachApprovalRecord(request)).toEqual(first);
    expect(jiraIssues.get(issue.id)!.fields.attachment.filter(({ filename }) => filename.endsWith('.md'))).toHaveLength(1);
  });

  it('loads the demo when create metadata omits Labels and omits unsupported Description', async () => {
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => {
      if (url.includes('/issuetypes/100?')) return json({ isLast: true, fields: [{ fieldId: 'summary' }] });
      return respond(url, options);
    });
    const checks = (await resolvers.preflight({ payload: {}, context: projectContext })).checks;
    expect(checks.find(({ label }) => label === 'Parent create fields')?.fix ?? '').not.toContain('Labels');
    await demo();
    const [, options] = forge.jira.mock.calls.find(([url, options]) => url.endsWith('/issue') && options?.method === 'POST')!;
    const fields = JSON.parse(options.body).fields;
    expect(fields).not.toHaveProperty('description');
    expect(fields.labels).toEqual(expect.arrayContaining([expect.stringMatching(/^framemark-/)]));
  });

  it('looks up the review transition with Jira read access', async () => {
    await demo();
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => {
      const path = new URL(url, site).pathname;
      if (path.endsWith('/transitions')) return json({ transitions: [{ id: '42', name: 'Approve launch', to: { name: 'Approved' } }] });
      return respond(url, options);
    });
    const payload = { projectKey: project.key, issueKey: issue.key };
    expect(await resolvers.gateSetup({ payload, context: projectContext })).toEqual({
      state: 'ready', sampleIssue: issue.key, transitions: [{ id: '42', name: 'Approve launch', destination: 'Approved' }],
    });
    expect(() => resolvers.gateSetup({ payload: { ...payload, projectKey: 'OTHER' }, context: projectContext }))
      .toThrow('Open the FrameMark page in the chosen project');
  });

  it('keeps setup available with no review sample or if Jira denies access', async () => {
    const empty = { state: 'ready', transitions: [] };
    expect(await resolvers.gateSetup({ payload: { projectKey: project.key }, context: projectContext })).toEqual(empty);
    expect(await resolvers.gateSetup({ payload: { projectKey: project.key, issueKey: 'DEMO-991' }, context: projectContext })).toEqual(empty);
  });
  it('loads eight seeded notes once, with a deliberate Legal versus Creative conflict', async () => {
    expect((await demo()).issueKey).toBe('DEMO-1');
    await demo();
    expect(jiraIssues.size).toBe(6);
    expect((await review()).versions.map(({ id }) => id)).toEqual(['cut-v1']);
    await next();
    await next();
    expect(jiraIssues.size).toBe(7);
    expect((await review()).notes).toHaveLength(8);
    expect(seed.find(({ id }) => id === 'brand')?.body).toBe('Brand: Correct "Coverlien Desk" to "Coverline Desk" on the title card.');
    expect(seed.filter(({ frame }) => frame === 504).map(({ id }) => id)).toEqual(['legal', 'creative']);
    const result = await detectConflicts({ issueKey: issue.key });
    expect(result.data?.conflicts).toMatchObject([{ timecode: '00:00:21:00', noteIds: ['creative', 'legal'] }]);
    expect(result.markdown).toContain('Beta access');
  });

  it('resumes a partially seeded demo without duplicating its work items', async () => {
    const respond = forge.jira.getMockImplementation()!;
    let failOnce = true;
    forge.jira.mockImplementation(async (url, options) => {
      if (options?.method === 'POST' && String(options.body).includes('Blur the customer email') && failOnce) {
        failOnce = false;
        await respond(url, options);
        return json({}, 503);
      }
      return respond(url, options);
    });
    await expect(demo()).rejects.toThrow('Jira could not create');
    expect(jiraIssues.size).toBe(3);
    const list = () => resolvers.listReviews({ payload: { projectKey: project.key }, context: projectContext });
    expect(await list()).toEqual([]);
    await demo();
    expect(jiraIssues.size).toBe(6);
    forge.jira.mockImplementation(respond);
    expect(await list()).toMatchObject([{ issueKey: issue.key }]);
  });

  it('keeps the original timecode when carrying to a different frame and exports the new timecode', async () => {
    await demo();
    await next();
    expect(await validate()).toMatchObject({ result: false });
    await compare('legal', 'fixed');
    await compare('privacy', 'fixed');
    await expect(compare('price', 'carried', 720)).rejects.toThrow('inside the comparison cut');
    const resolved = await compare('price', 'carried', 360);
    const repeated = await compare('price', 'carried', 360);
    expect(repeated).toEqual(resolved);
    const carried = resolved.find(({ parentNoteId }) => parentNoteId === 'price')!;
    expect(carried).toMatchObject({ status: 'carried', frame: 360, tInMs: 15_000, tOutMs: 17_000,
      origin: { versionId: 'cut-v1', frame: 528, tInMs: 22_000 } });
    expect(resolved.find((note) => note.id === 'price')?.frame).toBe(528);
    expect([...jiraIssues.values()].find(({ key }) => key === carried.subtaskKey)?.fields.summary).toContain('00:00:15:00');
    const retimed = (await compare('price', 'carried', 361)).find(({ id }) => id === carried.id);
    expect(retimed?.frame).toBe(361);
    expect(await validate()).toMatchObject({ result: false, errorMessage: expect.stringContaining(carried.subtaskKey!) });
    expect((await draftFixList({ issueKey: issue.key, cutId: 'cut-v2' })).markdown).toContain('00:00:15:01');
    expect(await markNoteStatus({ issueKey: issue.key, noteId: carried.subtaskKey, status: 'fixed' }, actionActor))
      .toMatchObject({ ok: true, data: { noteId: carried.id, status: 'fixed' } });
    expect([...jiraIssues.values()].find(({ key }) => key === carried.subtaskKey)?.fields.labels).toContain('framemark-fixed');
    expect(await validate()).toMatchObject({ result: false, errorMessage: expect.stringContaining('sign off on Cut v2') });
    await demoSign('cut-v2', 2);
    expect(await validate()).toEqual({ result: true });
  });

  it('blocks a zero-note attachment until the assigned Jira reviewer signs that attachment and cut', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await resolvers.addVersion({ payload: { issueKey: issue.key, version: cut3 }, context: issueContext });
    expect((await review()).notes).toHaveLength(0);
    expect(await validate()).toMatchObject({ result: false, errorMessage: expect.stringContaining('sign off on Take v3') });
    await expect(sign(cut3.id, 'jira-attachment:999')).rejects.toThrow('latest cut changed');
    expect(await sign(cut3.id, attachmentHash)).toMatchObject({
      signOff: { versionId: cut3.id, identity: attachmentHash, reviewer: 'Launch Reviewer' }, allowed: true,
    });
    expect(await validate()).toEqual({ result: true });
    jiraIssues.get(issue.id)!.fields.attachment = [];
    expect(await validate()).toMatchObject({ result: false,
      errorMessage: 'The Jira attachment for the latest registered cut is unavailable.' });
  });

  it('requires P0 re-checks across changed content despite identical browser samples', async () => {
    await demo();
    await next();
    await compare('legal', 'fixed');
    await compare('privacy', 'fixed');
    await compare('price', 'fixed');
    const oldIdentity = 'sha256:' + fingerprints['coverline-desk-v2'];
    await demoSign('cut-v2', 2);
    const dark = '0'.repeat(22);
    const frames = Array.from({ length: 30 }, () => [dark, dark, dark]);
    await resolvers.addVersion({ payload: { issueKey: issue.key, version: cut3, comparison: {
      previousId: 'cut-v2', before: { frames, captions: [] }, after: { frames, captions: [] },
    } }, context: issueContext });
    expect((await review()).versions.at(-1)?.changeWindows).toEqual([]);
    expect((await review()).approval).toMatchObject({ allowed: false, superseded: { versionId: 'cut-v2' },
      blockers: ['privacy', 'legal', 'price'].map((noteId) => ({ noteId, reason: 'unavailable' })) });
    await expect(sign('cut-v2', oldIdentity)).rejects.toThrow('latest cut changed');
    await expect(signature(cut3.id, attachmentHash, 'demo-brand')).rejects.toThrow('Re-check P0 notes on Take v3');
    const request = { context: issueContext, payload: { issueKey: issue.key, versionId: cut3.id,
      identity: attachmentHash, noteId: 'legal' } };
    for (const noteId of ['privacy', 'price']) await resolvers.verifyP0({ ...request, payload: { ...request.payload, noteId } });
    expect(await resolvers.verifyP0(request)).toMatchObject({ allowed: false, canSign: true, blockers: [] });
    expect(await validate()).toMatchObject({ result: false, errorMessage: expect.stringContaining('sign off on Take v3') });
    for (const role of ['demo-brand', 'demo-legal', 'demo-product-marketing']) await signature(cut3.id, attachmentHash, role);
    expect(await validate()).toEqual({ result: true });
    const fingerprint = 'sha256:' + 'a'.repeat(64);
    const local = { ...cut3, id: 'local-v4', label: 'Local v4', sourceKind: 'local', ref: fingerprint };
    await resolvers.addVersion({ payload: { issueKey: issue.key, version: local }, context: issueContext });
    expect((await review()).approval).toMatchObject({ allowed: false, superseded: { versionId: cut3.id },
      blockers: [{ noteId: 'privacy', reason: 'unavailable' }, { noteId: 'legal', reason: 'unavailable' },
        { noteId: 'price', reason: 'unavailable' }] });
    await expect(resolvers.verifyP0(request)).rejects.toThrow('latest cut changed');
  });

  it('binds local sign-off to the content fingerprint', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    const digest = 'sha256:' + 'f'.repeat(64);
    const add = (ref: string) => resolvers.addVersion({ payload: { issueKey: issue.key,
      version: { ...cut3, sourceKind: 'local', ref } }, context: issueContext });
    await expect(add('my-cut.mp4:100:730')).rejects.toThrow('SHA-256');
    await add(digest);
    await expect(sign(cut3.id, 'sha256:' + '0'.repeat(64))).rejects.toThrow('latest cut changed');
    expect((await sign(cut3.id, digest)).allowed).toBe(true);
    expect(await validate()).toEqual({ result: true });
  });

  it('retries a failed upload on the existing sub-task and returns the Jira PNG URL', async () => {
    await demo();
    await next();
    const request = {
      context: issueContext,
      payload: {
        requestId: 'a1485de6-10e6-4bda-a9e8-5468bbb5250f', snapshot: png,
        note: { issueKey: issue.key, versionId: 'cut-v2', tInMs: 1000, tOutMs: 1100, frame: 24,
          region: null, shape: { kind: 'pin', at: { x: 0.5, y: 0.5 } }, body: 'Use the clean take.', priority: 'P0', category: 'edit' },
      },
    };
    const respond = forge.jira.getMockImplementation()!;
    let failUpload = true;
    forge.jira.mockImplementation((url, options) => {
      if (url.endsWith('/attachments') && failUpload) {
        failUpload = false;
        return json({}, 403);
      }
      return respond(url, options);
    });
    await expect(resolvers.createNote(request)).rejects.toThrow('Create attachments permission');
    expect(jiraIssues.size).toBe(8);
    expect((await review()).notes.find(({ id }) => id === request.payload.requestId)).toMatchObject({ canRetryEvidence: true });
    const note = await resolvers.createNote(request);
    expect(note.snapshotUrl).toBe(site + '/rest/api/3/attachment/content/778');
    expect(note.region).toEqual({ x: 0.5, y: 0.5, width: 0, height: 0 });
    expect(await resolvers.createNote(request)).toEqual(note);
    expect(jiraIssues.size).toBe(8);
    expect((await review()).notes.find(({ id }) => id === note.id)?.authorAccountId).toBe('anonymous');
  });

  it('checks attachment ownership and context before reading bytes', async () => {
    await demo();
    const request = { payload: { issueKey: issue.key, ref: '414', offset: 0 }, context: issueContext };
    forge.jira.mockClear();
    expect(await resolvers.getAttachmentChunk(request)).toBe('AQID');
    expect(forge.jira.mock.calls.map(([url]) => url)).toEqual([
      '/rest/api/3/issue/DEMO-1?fields=attachment', '/rest/api/3/attachment/content/414?redirect=false',
    ]);
    await expect(resolvers.getAttachmentChunk({ ...request, payload: { ...request.payload, ref: '415' } }))
      .rejects.toThrow('unavailable');
    await expect(resolvers.getReview({ ...request, payload: { issueKey: 'OTHER-1' } })).rejects.toThrow('Open this work item');
    jiraIssues.get(issue.id)!.fields.attachment[0]!.size = 52_428_801;
    await expect(resolvers.getAttachmentChunk(request)).rejects.toThrow('50 MiB');
    expect(forge.jira.mock.calls.filter(([url]) => url.includes('/attachment/content/'))).toHaveLength(1);
    expect(await getReviewNotes({ issueKey: 'OTHER-1' })).toMatchObject({ ok: false, data: null });
  });

  it('registers a Jira attachment as the latest cut only with Jira edit permission', async () => {
    await demo();
    const input = { context: issueContext, payload: { issueKey: issue.key, version: {
      id: 'c4852ccb-7a92-4839-bea3-370601adf44d', assetId: issue.id, label: 'take.mp4',
      sourceKind: 'attachment', ref: '414', fps: 24, durationMs: 30000,
    } } };
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => url.includes('/mypermissions?issueKey=DEMO-1')
      ? json({ permissions: { EDIT_ISSUES: { havePermission: false } } }) : respond(url, options));
    await expect(resolvers.addVersion(input)).rejects.toThrow('Edit work items permission');
    forge.jira.mockImplementation(respond);
    expect((await review()).versions).toHaveLength(1);
    await resolvers.addVersion(input);
    await resolvers.addVersion(input);
    expect((await review()).versions).toHaveLength(2);
    expect((await review()).versions.at(-1)).toMatchObject({ sourceKind: 'attachment', ref: '414' });
  });

  it('reports missing Confluence access and reads an accessible ADF page', async () => {
    await demo();
    const input = { issueKey: issue.key, pageId: '1234' };
    forge.confluence.mockResolvedValueOnce(json({}, 403));
    expect(await checkGuidelines(input)).toMatchObject({ data: { available: false } });
    forge.confluence.mockResolvedValueOnce(json({ title: 'Legal', body: { atlas_doc_format: {
      value: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep for two seconds.' }] }] }),
    } } }));
    expect(await checkGuidelines(input)).toMatchObject({ data: { available: true, text: 'Keep for two seconds.' } });
  });

  it('resolves a linked Confluence guideline when Forge returns api.atlassian.com in issue.self', async () => {
    await demo();
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => {
      if (url === `/rest/api/3/issue/${issue.key}?fields=summary,project,attachment,labels,creator,status`) {
        return Promise.resolve(json({ ...issue, self: `https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/issue/${issue.id}` }));
      }
      if (url === '/rest/api/3/serverInfo') return Promise.resolve(json({ baseUrl: site }));
      if (url === `/rest/api/3/issue/${issue.id}?fields=description`) {
        return Promise.resolve(json({ fields: { description: { type: 'doc', content: [
          { type: 'inlineCard', attrs: { url: `${site}/wiki/spaces/MAR/pages/4194335/Guidelines` } },
        ] } } }));
      }
      if (url === `/rest/api/3/issue/${issue.id}/remotelink`) return Promise.resolve(json([]));
      return respond(url, options);
    });
    forge.confluence.mockResolvedValueOnce(json({
      title: 'Launch Guidelines',
      _links: { base: `${site}/wiki`, webui: '/spaces/MAR/pages/4194335/Guidelines' },
      body: { atlas_doc_format: { value: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep disclaimer for 3 seconds.' }] }] }) } },
    }));
    expect(await checkGuidelines({ issueKey: issue.key })).toMatchObject({
      ok: true,
      data: {
        available: true, pageId: '4194335', title: 'Launch Guidelines',
        url: `${site}/wiki/spaces/MAR/pages/4194335/Guidelines`, text: 'Keep disclaimer for 3 seconds.',
      },
    });
  });

  it('checks project style, create fields, attachments and admin access before the demo', async () => {
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => {
      const path = new URL(url, site).pathname;
      if (path.includes('/project/')) return json({ ...project, style: 'next-gen' });
      if (path.endsWith('/attachment/meta')) return json({ enabled: false });
      if (path.endsWith('/mypermissions')) return json({ permissions: {} });
      if (path.endsWith('/issuetypes/100')) return json({
        fields: [{ fieldId: 'summary' }, { fieldId: 'labels' }, { fieldId: 'customfield_10001', name: 'Cost centre', required: true }], total: 3,
      });
      return respond(url, options);
    });
    const result = await resolvers.preflight({ payload: { projectKey: project.key }, context: projectContext });
    expect(result.workflowSupported).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Team-managed project', fix: expect.stringContaining('company-managed') }),
      expect.objectContaining({ label: 'Parent create fields', blocksDemo: true, fix: expect.stringContaining('Cost centre') }),
      expect.objectContaining({ label: 'Jira attachments', fix: expect.stringContaining('Enable attachments') }),
      expect.objectContaining({ label: 'Workflow administrator', fix: expect.stringContaining('company-managed') }),
    ]));
    await expect(demo()).rejects.toThrow('Cost centre');
    expect(jiraIssues.size).toBe(0);
  });

  it('stores minor notes locally by default and retries a parent PNG comment without duplication', async () => {
    await demo();
    const payload = (requestId: string, trackInJira: boolean) => ({ requestId, trackInJira, snapshot: trackInJira ? png : undefined,
      note: { issueKey: issue.key, versionId: 'cut-v1', tInMs: 1000, tOutMs: 1000, frame: 24,
        region: null, shape: null, body: 'Nudge the label.', priority: 'P3', category: 'edit' } });
    const local = await resolvers.createNote({ context: issueContext, payload: payload('a1485de6-10e6-4bda-a9e8-5468bbb5250d', false) });
    expect(local).toMatchObject({ tracking: 'local' });
    await resolvers.markFixed({ payload: { noteId: local.id }, context: issueContext });
    const respond = forge.jira.getMockImplementation()!;
    forge.jira.mockImplementation((url, options) => url.includes('/createmeta/')
      ? json({ issueTypes: [{ id: '100', name: 'Task', hierarchyLevel: 0 }], total: 1 }) : respond(url, options));
    const request = { context: issueContext, payload: payload('a1485de6-10e6-4bda-a9e8-5468bbb5250e', true) };
    const fallback = await resolvers.createNote(request);
    expect(fallback).toMatchObject({ tracking: 'comment', snapshotUrl: expect.stringContaining('/778') });
    expect(await resolvers.createNote(request)).toEqual(fallback);
    expect(forge.jira.mock.calls.filter(([url, options]) => url.endsWith('/501/comment') && options?.method === 'POST')).toHaveLength(1);
    expect(jiraIssues.size).toBe(6);
  });

  it('uses the review owner name and preserves legacy signatures on an older v2 review', async () => {
    await demo();
    await next();
    const hash = 'sha256:' + fingerprints['coverline-desk-v2'];
    for (const policy of [null, JSON.stringify([{ id: 'review', name: 'Review' }])]) {
      db.prepare('UPDATE asset SET role_policy = ? WHERE id = ?').run(policy, issue.id);
      expect((await review()).approval.roles).toEqual([expect.objectContaining({ id: 'review', name: 'Review owner' })]);
      expect((await validate()).errorMessage).toContain('the review owner to sign off on Cut v2');
    }
    db.prepare('UPDATE asset SET role_policy = NULL WHERE id = ?').run(issue.id);
    db.prepare('INSERT INTO sign_off (asset_id, version_id, identity, account_id, signed_at) VALUES (?, ?, ?, ?, ?)')
      .run(issue.id, 'cut-v2', hash, issueContext.accountId, '2026-12-09T00:00:00Z');
    const approval = (await review()).approval;
    expect(approval.roles[0]).toMatchObject({ name: 'Review owner', signed: true });
    expect(approval.signOffHistory).toEqual(expect.arrayContaining([
      expect.objectContaining({ versionId: 'cut-v2', roleName: 'Review owner' }),
    ]));
    expect((await validate()).errorMessage).not.toContain('sign off');
  });

  it('synchronizes native done and reopen events against the current carried P0 with reviewer authorization', async () => {
    await demo();
    await next();
    const price = (await compare('price', 'carried', 480)).find(({ parentNoteId }) => parentNoteId === 'price')!;
    const subtask = [...jiraIssues.values()].find(({ key }) => key === price.subtaskKey)!;
    const native = (id: string, from: string, to: string, atlassianId?: string) => {
      const changelog = { id, items: [{ field: 'status', from, to }] };
      Object.assign(subtask, { changelog: { histories: [changelog] } });
      Object.assign(subtask.fields, { status: { id: to, name: to === '101' ? 'Verified' : 'In progress',
        statusCategory: { key: to === '101' ? 'done' : 'indeterminate' } } });
      return { issue: { id: subtask.id }, atlassianId, changelog };
    };
    const child = async () => (await review()).notes.find(({ id }) => id === price.id)!;
    const denied = native('1001', '100', '101', 'other-account');
    const stale = { ...denied, atlassianId: issueContext.accountId, changelog: { ...denied.changelog, id: '1000' } };
    await syncSubtaskStatus(stale);
    expect(await child()).toMatchObject({ status: 'carried' });
    await syncSubtaskStatus(denied);
    await syncSubtaskStatus(denied);
    expect((await validate()).errorMessage).toContain(price.subtaskKey);
    const comments = forge.jiraAsApp.mock.calls.filter(([url, options]) => url.endsWith('/comment') && options?.method === 'POST');
    expect(comments).toHaveLength(1);
    expect(comments[0]![1].body).toContain('Only the note author or an assigned reviewer');

    await syncSubtaskStatus(native('1002', '101', '100', 'other-account'));
    expect(await child()).toMatchObject({ status: 'open' });
    const done = native('1003', '100', '101', issueContext.accountId);
    await syncSubtaskStatus({ ...done, selfGenerated: true });
    expect(await child()).toMatchObject({ status: 'open' });
    await syncSubtaskStatus(done);
    await syncSubtaskStatus(done);
    expect(await child()).toMatchObject({ status: 'fixed', history: [
      expect.objectContaining({ result: 'carried' }), expect.objectContaining({ result: 'reopened' }),
      expect.objectContaining({ result: 'fixed', versionId: 'cut-v2', frame: 480 }),
    ] });
    expect((await review()).notes.find(({ id }) => id === 'price')?.status).toBe('carried');
    expect((await validate()).errorMessage).not.toContain(price.subtaskKey);
    await compare('privacy', 'fixed', 216);
    await compare('legal', 'fixed', 456);
    await demoSign('cut-v2', 2);
    expect(await validate()).toEqual({ result: true });
    await syncSubtaskStatus(native('1004', '101', '100', 'other-account'));
    expect(await child()).toMatchObject({ status: 'open' });
    expect((await validate()).errorMessage).toContain(price.subtaskKey);
    const again = native('1005', '100', '101');
    Object.assign(again.changelog, { author: { accountId: issueContext.accountId } });
    await syncSubtaskStatus(again);
    expect(await validate()).toEqual({ result: true });
  });

  it('allows the P0 author and ordinary sub-task transitions without assigning a review role', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await addAttachment();
    const note = await resolvers.createNote(trackedNote);
    const minor = await resolvers.createNote({ ...trackedNote, payload: { ...trackedNote.payload,
      requestId: 'a1485de6-10e6-4bda-a9e8-5468bbb5250e', note: { ...trackedNote.payload.note, priority: 'P1' } } });
    await resolvers.editRoles({ context: issueContext, payload: { roles: [{ name: 'Legal', accountId: 'legal-account' }] } });
    for (const [index, item] of [note, minor].entries()) {
      const subtask = [...jiraIssues.values()].find(({ id, key }) => id !== issue.id && key === item.subtaskKey)!;
      Object.assign(subtask.fields, { status: { id: '101', name: 'Complete', statusCategory: { key: 'done' } } });
      const changelog = { id: String(index + 1), items: [{ field: 'status', from: '100', to: '101' }] };
      Object.assign(subtask, { changelog: { histories: [changelog] } });
      await syncSubtaskStatus({ issue: { id: subtask.id }, atlassianId: index === 0 ? issueContext.accountId : 'other-account', changelog });
    }
    expect((await review()).notes.map(({ status }) => status)).toEqual(['fixed', 'fixed']);
  });

  it('records a conflict, requires every assigned role, transitions in Jira and attaches frame references', async () => {
    await demo();
    const conflict = { context: issueContext, payload: { keepId: 'legal', closeId: 'creative', rationale: 'Keep the three-second disclosure.' } };
    await resolvers.recordConflict(conflict);
    await resolvers.recordConflict(conflict);
    expect((await detectConflicts({ issueKey: issue.key })).data?.conflicts).toEqual([]);
    await next();
    await compare('privacy', 'fixed', 216);
    await compare('legal', 'fixed', 456);
    const price = (await compare('price', 'carried', 480)).find(({ parentNoteId }) => parentNoteId === 'price')!;
    const blocked = await validate();
    expect(blocked.errorMessage).toContain(price.subtaskKey);
    expect(blocked.errorMessage).toContain('Brand, Legal, and Product Marketing to sign off on Cut v2');
    await next('cut-v3');
    await compare(price.id, 'fixed', 480, 'cut-v3');
    await compare('cta', 'fixed', 624, 'cut-v3');
    const identity = 'sha256:' + fingerprints['coverline-desk-v3'];
    for (const [noteId, frame] of [['privacy', 216], ['legal', 456]]) {
      await resolvers.verifyP0({ context: issueContext, payload: { versionId: 'cut-v3', identity, noteId, frame } });
    }
    const outsider = { ...issueContext, accountId: 'another-reviewer' };
    await expect(signature('cut-v3', identity, 'demo-legal', outsider)).rejects.toThrow('assigned reviewer');
    const policy = (await review()).approval.roles.map(({ id, name, accountId }) => ({ id, name, accountId }));
    await expect(resolvers.editRoles({ context: outsider, payload: { roles: policy } })).rejects.toThrow('review owner');
    await signature('cut-v3', identity, 'demo-brand');
    const changedPolicy = policy.map((role) => role.name === 'Legal' ? { ...role, accountId: outsider.accountId } : role);
    const edited = await resolvers.editRoles({ context: issueContext, payload: { roles: changedPolicy } });
    const legal = edited.approval.roles.find(({ name }) => name === 'Legal')!;
    expect(legal.id).not.toBe('demo-legal');
    await expect(signature('cut-v3', identity, legal.id)).rejects.toThrow('assigned reviewer');
    await signature('cut-v3', identity, legal.id, outsider);
    expect((await validate()).errorMessage).toContain('Product Marketing to sign off on Cut v3');
    await signature('cut-v3', identity, 'demo-product-marketing');
    expect(await validate()).toEqual({ result: true });
    expect(await resolvers.transitionIssue({ context: issueContext, payload: { versionId: 'cut-v3', identity, transitionId: '31' } }))
      .toMatchObject({ status: 'Accepted' });
    const record = { context: issueContext, payload: { versionId: 'cut-v3', identity } };
    expect(await resolvers.attachApprovalRecord(record)).toMatchObject({ filename: expect.stringMatching(/approval-DEMO-1-.*\.md/) });
    await resolvers.attachApprovalRecord(record);
    const uploads = forge.jira.mock.calls.filter(([url, options]) => url.endsWith('/501/attachments') && options?.method === 'POST');
    expect(uploads).toHaveLength(1);
    expect(Buffer.from(uploads[0]?.[1]?.body as ArrayBuffer).toString()).toContain('Before: Cut v1 at 00:00:22:00 (frame 528). After: Cut v3 at 00:00:20:00');
    expect(Buffer.from(uploads[0]?.[1]?.body as ArrayBuffer).toString()).toContain('Keep the three-second disclosure.');
    expect(Buffer.from(uploads[0]?.[1]?.body as ArrayBuffer).toString()).toContain(`Product Marketing: Launch Reviewer (${issueContext.accountId})`);
    expect((await review()).approval.signOffHistory).toEqual(expect.arrayContaining([
      expect.objectContaining({ versionId: 'cut-v1', supersededBy: 'cut-v2' }),
    ]));
  });

  it('batches reports for retained accounts and redacts multiple flagged accounts', async () => {
    await demo();
    await resolvers.editRoles({ context: issueContext, payload: { roles: [
      { name: 'Brand', accountId: 'closed-account' }, { name: 'Legal', accountId: 'updated-account' },
      { name: 'Product Marketing', accountId: 'active-account' },
    ] } });
    db.prepare('UPDATE note SET author_account_id = ? WHERE id = ?').run('closed-account', 'brand');
    db.prepare('UPDATE note SET author_account_id = ? WHERE id = ?').run('updated-account', 'legal');
    forge.privacy.mockResolvedValue([{ accountId: 'closed-account', status: 'closed' }, { accountId: 'updated-account', status: 'updated' }]);
    forge.prepare.mockClear();
    await cleanupPersonalData();
    expect(forge.privacy.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountId: 'closed-account' }), expect.objectContaining({ accountId: 'updated-account' }),
    ]));
    expect(db.prepare("SELECT author_account_id FROM note WHERE id IN ('brand', 'legal')").all()).toEqual([
      { author_account_id: null }, { author_account_id: null },
    ]);
    expect(db.prepare('SELECT account_id FROM privacy_report ORDER BY account_id').all()).toEqual([
      { account_id: 'active-account' }, { account_id: 'reviewer-account' },
    ]);
    expect(forge.prepare.mock.calls.filter(([statement]) => statement.startsWith('INSERT INTO privacy_report'))).toHaveLength(1);
    expect((await review()).notes.find(({ id }) => id === 'brand')?.body).toBe(seed[0]?.body);
    expect((await review()).approval.roles.map(({ accountId }) => accountId)).toEqual([undefined, undefined, 'active-account']);
  });

  it('transitions linked Jira sub-tasks to Done on Mark fixed and cleans stale labels on Jira reopen', async () => {
    jiraIssues.set(issue.id, structuredClone(issue));
    await addAttachment();
    const note = await resolvers.createNote(trackedNote);
    const subtask = [...jiraIssues.values()].find(({ id, key }) => id !== issue.id && key === note.subtaskKey)!;
    await resolvers.markFixed({ context: issueContext, payload: { noteId: note.id } });
    expect(subtask.fields.status).toMatchObject({ statusCategory: { key: 'done' } });
    expect(subtask.fields.labels).toContain('framemark-fixed');

    Object.assign(subtask.fields, { status: { id: '100', name: 'In progress', statusCategory: { key: 'indeterminate' } } });
    const changelog = { id: '2001', items: [{ field: 'status', from: '101', to: '100' }] };
    Object.assign(subtask, { changelog: { histories: [changelog] } });
    await syncSubtaskStatus({ issue: { id: subtask.id }, atlassianId: issueContext.accountId, changelog });
    expect((await review()).notes.find(({ id }) => id === note.id)?.status).toBe('open');
    expect(subtask.fields.labels).not.toContain('framemark-fixed');
    expect(subtask.fields.labels).toContain('framemark-open');
  });
});
