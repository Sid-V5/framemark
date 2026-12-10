import { createHash, randomUUID } from 'node:crypto';
import { approvalRecord, carryTiming, changedWindows, cutIdentity, defaultRoles, demoRoleNames,
  detectNoteConflicts, fingerprintPattern, frameToMs, needsWork, noteSchema, shapeRegion } from '@framemark/core';
import type { ApprovalDecision, CutSamples, NoteInput, NoteStatus, ReviewRole, SignOff, Version } from '@framemark/core';
import seed from '../demo-assets/out/notes.json';
import {
  addEvidenceComment, createOnce, createSubtask, decodePng, description, getIssue, getIssueTypes, getLinkedSubtask, getProject, hashAttachment, isVideo,
  JiraError, MAX_VIDEO_BYTES, priorityOptions, reviewerNames,
  searchIssues, subtaskType, syncStatus, uploadFile, uploadSnapshot, videoAttachment,
} from './jira';
import type { JiraIssue } from './jira';
import {
  annotateNoteOrigins, approvalSnapshot, audit, decodeRoles, DEMO_AUTHOR, getAsset, insertVersion, linkSnapshot, linkSubtask, listAssets, noteById, notes, rows,
  presentNote, reviewSignOffs, saveAsset, saveRoles, saveSignOff, unlinkSubtask, versions, versionsByAsset, withLock, write, writeNotes,
} from './store';
import type { AssetRow, StoredNote } from './store';
import { getIssueTransitions } from './approval-setup';
import { decideApproval } from './approval';
import { checkProjectSetup, subtaskCreateSetup } from './preflight';

const DEMO_TITLE = 'Coverline Desk launch video';
const idFilter = /^\d+$/;

function jiraOrigin(issue: JiraIssue) {
  const url = new URL(issue.self);
  if (url.protocol !== 'https:') throw new Error('Jira returned an invalid site URL.');
  return url.origin;
}

function assetFor(issue: JiraIssue, existing?: AssetRow, demo = false): AssetRow {
  return {
    id: issue.id, issue_key: issue.key, project_id: issue.fields.project.id, title: issue.fields.summary,
    jira_url: jiraOrigin(issue), demo: existing?.demo ?? demo, demo_ready: existing?.demo_ready ?? false,
    created_at: existing?.created_at ?? new Date().toISOString(),
    owner_account_id: existing?.owner_account_id ?? issue.fields.creator?.accountId,
    role_policy: existing?.role_policy,
  };
}

async function presentAsset(asset: AssetRow, cuts?: Version[]) {
  return { id: asset.id, issueKey: asset.issue_key, title: asset.title,
    issueUrl: `/browse/${asset.issue_key}`, versions: cuts ?? await versions(asset.id) };
}

export async function getReview(issue: JiraIssue, accountId?: string) {
  const [{ asset, cuts, storedNotes, signOffs }, transitions] = await Promise.all([
    readReviewData(issue, true), getIssueTransitions(issue.id).catch(() => []),
  ]);
  const publicAsset = await presentAsset(asset, cuts);
  const decision = loadedApproval(issue, cuts, storedNotes, signOffs, decodeRoles(asset.role_policy));
  const gate = await displayApproval(decision, asset.owner_account_id, accountId);
  return {
    ...publicAsset, approval: gate, notes: storedNotes.filter((note) =>
      publicAsset.versions.some((cut) => cut.id === note.versionId)).map((note) => presentNote(note, asset.jira_url, accountId)),
    demo: !!asset.demo, canEditRoles: !!accountId && accountId === asset.owner_account_id,
    transitions, status: issue.fields.status?.name, statusCategory: issue.fields.status?.statusCategory?.key,
    attachments: (issue.fields.attachment ?? []).filter(isVideo).map((file) => ({
      id: String(file.id), name: file.filename, mimeType: file.mimeType, size: file.size,
      playable: file.size > 0 && file.size <= MAX_VIDEO_BYTES,
    })),
  };
}

export async function readReviewData(issue: JiraIssue, signatures: boolean) {
  const [existing, cuts, storedNotes, signOffs] = await Promise.all([
    getAsset(issue.id), versions(issue.id), notes({ id: issue.id, issue_key: issue.key }), signatures ? reviewSignOffs(issue.id) : [],
  ]);
  return { asset: assetFor(issue, existing), cuts, storedNotes, signOffs };
}

export async function listReviews(projectKey: string) {
  const project = await getProject(projectKey);
  const candidates = (await listAssets(project.id)).filter((asset) => idFilter.test(asset.id) && (!asset.demo || asset.demo_ready));
  const reviews = [];
  // The Jira search is run as the viewer and filters out issues they cannot browse.
  for (let offset = 0; offset < candidates.length; offset += 50) {
    const batch = candidates.slice(offset, offset + 50);
    const visible = await searchIssues<JiraIssue>(`project = ${project.id} AND id in (${batch.map((asset) => asset.id).join(',')})`,
      ['summary', 'project']);
    const byId = new Map(visible.map((issue) => [issue.id, issue]));
    const assets = batch.flatMap((asset) => {
      const issue = byId.get(asset.id);
      return issue ? [assetFor(issue, asset)] : [];
    });
    const cuts = await versionsByAsset(assets.map(({ id }) => id));
    reviews.push(...await Promise.all(assets.map((asset) => presentAsset(asset, cuts.get(asset.id) ?? []))));
  }
  return reviews;
}

const demoCut = (assetId: string, number: number): Version => ({
  id: `cut-v${number}`, assetId, label: `Cut v${number}`, sourceKind: 'bundled',
  ref: `coverline-desk-v${number}`, fps: 24, durationMs: 30_000, dropFrame: false, width: 1280, height: 720,
});

function demoRoles(accountId?: string) {
  return demoRoleNames.map((name) => ({ id: `demo-${name.toLowerCase().replaceAll(' ', '-')}`, name, accountId }));
}

async function availableSubtask(projectId: string) {
  try { return subtaskType(await getIssueTypes(projectId)); }
  catch (error) {
    if (subtaskUnavailable(error)) return undefined;
    throw error;
  }
}

function subtaskUnavailable(error: unknown) {
  return error instanceof JiraError ? [400, 401, 403, 404, 422].includes(error.status) :
    error instanceof Error && error.message.startsWith('Enable a sub-task');
}

async function seedCut(issue: JiraIssue, asset: AssetRow, number: number, setup?: Awaited<ReturnType<typeof checkProjectSetup>>) {
  const cut = demoCut(asset.id, number);
  const cuts = await versions(asset.id);
  if (cuts.some(({ id }) => id === cut.id)) return;
  const demoNotes = seed.filter((note) => note.versionId === cut.id).map((note) => noteSchema.parse({
    ...note, issueKey: issue.key, subtaskKey: undefined, authorAccountId: DEMO_AUTHOR,
  }));
  const projectId = issue.fields.project.id;
  const type = demoNotes.length && !setup ? await availableSubtask(projectId) : undefined;
  const subtaskSetup = setup ? setup.subtask : type ? await subtaskCreateSetup(projectId, type) : undefined;
  if (demoNotes.length) {
    await writeNotes(asset.id, demoNotes.map((note) => ({ ...note, tracking: 'local' })), 'create');
    const existing = await notes(asset);
    let priorities: Awaited<ReturnType<typeof priorityOptions>>;
    const options = async (id: string) => priorities ??= await priorityOptions(id);
    for (const note of demoNotes.filter(({ priority }) => priority === 'P0' || priority === 'P1')) {
      if (!subtaskSetup || existing.find(({ id }) => id === note.id)?.subtaskId) continue;
      try {
        const subtask = await createSubtask(issue, subtaskSetup.type, note, cut, options, subtaskSetup.description);
        if (subtask) await linkSubtask(asset.id, note.id, subtask);
      }
      catch (error) { if (!subtaskUnavailable(error)) throw error; }
    }
  }
  await insertVersion(cut, cuts.length);
}

export async function loadDemo(projectKey: string, accountId?: string) {
  const project = await getProject(projectKey);
  const operation = `demo:coverline-desk:${project.id}`;
  return withLock(`demo:${project.id}`, async () => {
    const previous = (await rows<{ issue_id: string | null }>('SELECT issue_id FROM jira_create WHERE id = ?', operation))[0];
    let issue: JiraIssue | undefined;
    if (previous?.issue_id) {
      issue = await getIssue(previous.issue_id);
      if (issue.fields.project.id !== project.id) {
        await write('DELETE FROM jira_create WHERE id = ? AND issue_id = ?', operation, issue.id);
        issue = undefined;
      } else {
        const ready = await getAsset(issue.id);
        if (ready?.demo_ready) return presentAsset(assetFor(issue, ready));
      }
    }

    const setup = await checkProjectSetup(project);
    const blocked = setup.checks.find((check) => check.blocksDemo);
    if (blocked?.fix) throw new Error(blocked.fix);
    if (!setup.parent) throw new Error('This project needs a standard work item type for the demo.');
    const parent = issue ?? await createOnce(operation, `project = ${project.id}`, {
      project: { id: project.id }, issuetype: { id: setup.parent }, summary: DEMO_TITLE,
      labels: ['framemark-demo', 'framemark-coverline-desk'],
      description: setup.parentDescription ? description(
        'Review the 30-second launch video for Coverline Desk, a new handoff add-on for the Veyldock Systems support platform.',
        'Approved pricing page (veyldock.example/pricing): $24 per seat per month. Approved CTA: veyldock.example/coverline-desk.',
        'Legal requires the beta disclaimer to stay visible for at least 3 seconds. At 00:00:21:00 in Cut v1, Creative asks to remove it.',
        'Open FrameMark to compare the cuts and confirm which notes still apply.') : undefined,
    });
    const demoIssue = issue ?? await getIssue(parent.id);
    if (demoIssue.fields.project.id !== project.id) {
      await write('DELETE FROM jira_create WHERE id = ? AND issue_id = ?', operation, demoIssue.id);
      throw new Error('The demo moved to another project. Load the launch demo again to create a review here.');
    }
    return withLock(`asset:${demoIssue.id}`, async () => {
      const asset = assetFor(demoIssue, await getAsset(demoIssue.id), true);
      asset.owner_account_id ??= accountId;
      if (asset.demo_ready) return presentAsset(asset);
      await saveAsset(asset);
      const roles = demoRoles(accountId);
      await saveRoles(asset.id, roles);
      await seedCut(demoIssue, asset, 1, setup);
      const v1 = (await versions(asset.id))[0]!;
      if (cutIdentity(v1)) await saveSignOff(asset.id, { versionId: v1.id, identity: cutIdentity(v1)!,
        roleId: 'demo-example', roleName: 'Brand (demo example)', reviewer: DEMO_AUTHOR, signedAt: asset.created_at });
      await write('UPDATE asset SET demo_ready = TRUE WHERE id = ?', asset.id);
      return presentAsset(asset);
    });
  });
}

export async function loadNextDemoCut(issue: JiraIssue, accountId: string, targetId: 'cut-v2' | 'cut-v3') {
  return withLock(`asset:${issue.id}`, async () => {
    const [asset, cuts] = await Promise.all([getAsset(issue.id), versions(issue.id)]);
    if (!asset?.demo || !asset.demo_ready) throw new Error('Open the launch demo to load its remaining cuts.');
    if (cuts.some(({ id }) => id === targetId)) return getReview(issue, accountId);
    const latest = cuts.at(-1);
    const number = latest?.id === 'cut-v1' ? 2 : latest?.id === 'cut-v2' ? 3 : undefined;
    if (!number || `cut-v${number}` !== targetId) throw new Error('Load the demo cuts in order.');
    if (!decodeRoles(asset.role_policy)) await saveRoles(asset.id, demoRoles(asset.owner_account_id ?? accountId));
    await seedCut(issue, asset, number);
    return getReview(issue, accountId);
  });
}

interface Comparison { previousId: string; before: CutSamples; after: CutSamples }

export async function addVersion(issue: JiraIssue, version: Version, comparison?: Comparison) {
  if (version.assetId !== issue.id) throw new Error('The cut belongs to another review.');
  if (version.sourceKind === 'bundled') throw new Error('Bundled cuts are installed by the demo loader.');
  if (version.sourceKind === 'local' && !fingerprintPattern.test(version.ref)) throw new Error('A local cut needs a SHA-256 fingerprint.');
  if (version.sourceKind === 'attachment') videoAttachment(issue, version.ref);
  const matching = (cuts: Version[]) => cuts.find((cut) => cut.id === version.id ||
    (cut.ref === version.ref && cut.sourceKind === version.sourceKind && cut.captionsVtt === version.captionsVtt));
  const existingCut = matching(await versions(issue.id));
  const candidate = existingCut ?? version;
  const fingerprint = candidate.sourceKind === 'attachment' && !existingCut?.contentSha256
    ? await hashAttachment(issue, candidate.ref) : undefined;
  return withLock(`asset:${issue.id}`, async () => {
    const [existingAsset, cuts] = await Promise.all([getAsset(issue.id), versions(issue.id)]);
    const asset = assetFor(issue, existingAsset);
    const existing = matching(cuts);
    if (existing) {
      if (existing.sourceKind !== 'attachment' || existing.contentSha256) return existing;
      if (!fingerprint || existing.ref !== candidate.ref) throw new Error('The cut changed. Reload FrameMark and try again.');
      const contentSha256 = fingerprint;
      await write('UPDATE version SET sha256 = ? WHERE asset_id = ? AND id = ?', contentSha256, issue.id, existing.id);
      return { ...existing, contentSha256 };
    }
    const previous = cuts.at(-1);
    const changeWindows = previous && comparison?.previousId === previous.id
      ? changedWindows(comparison.before, comparison.after, previous.durationMs, version.durationMs) : null;
    const contentSha256 = version.sourceKind === 'attachment' ? fingerprint : undefined;
    const added = { ...version, changeWindows, contentSha256 };
    await saveAsset(asset);
    await insertVersion(added, cuts.length);
    return added;
  });
}

export async function createNote(issue: JiraIssue, input: NoteInput, requestId: string, accountId: string,
  snapshot: string | undefined, trackInJira: boolean) {
  return withLock(`asset:${issue.id}`, async () => {
    const [existingAsset, cuts] = await Promise.all([getAsset(issue.id), versions(issue.id)]);
    const asset = assetFor(issue, existingAsset);
    const cut = cuts.find(({ id }) => id === input.versionId);
    if (!cut || input.tInMs >= cut.durationMs || input.tOutMs > cut.durationMs
      || input.frame > 0xffff_ffff || Math.abs(frameToMs(input.frame, cut.fps) - input.tInMs) > 0.01) {
      throw new Error('The note time is outside this cut or does not match its frame.');
    }
    let note = await noteById(asset, requestId);
    if (note && (note.authorAccountId !== accountId || note.versionId !== cut.id)) {
      throw new Error('This request ID belongs to another note.');
    }
    const png = (note ? note.tracking !== 'local' : ['P0', 'P1'].includes(input.priority) || trackInJira) ?
      decodePng(snapshot ?? '') : undefined;
    const newNote = !note;
    if (!note) {
      note = noteSchema.parse({
        ...input, issueKey: issue.key, region: input.shape ? shapeRegion(input.shape) : input.region, id: requestId,
        status: 'open', authorAccountId: accountId, createdAt: new Date().toISOString(),
      });
      note.tracking = ['P0', 'P1'].includes(note.priority) || trackInJira ? 'pending' : 'local';
      await writeNotes(issue.id, [note], 'create');
    }
    if (!png) return presentNote(note, asset.jira_url, accountId);
    let linked = await validatedSubtask(issue, note);
    if (!note.subtaskId && note.tracking !== 'comment' && note.tracking !== 'comment-pending') {
      const type = await availableSubtask(issue.fields.project.id);
      if (type) {
        try {
          const subtask = await createSubtask(issue, type, note, cut);
          if (subtask) {
            await linkSubtask(issue.id, note.id, subtask);
            note = { ...note, subtaskId: subtask.id, subtaskKey: subtask.key, tracking: 'subtask' };
          }
        } catch (error) { if (!subtaskUnavailable(error)) throw error; }
      }
      if (!note.subtaskId) {
        await write("UPDATE note SET jira_tracking = 'comment-pending' WHERE asset_id = ? AND id = ?", issue.id, note.id);
        note.tracking = 'comment-pending';
      }
    }
    if (!linked && note.subtaskId) linked = await validatedSubtask(issue, note);
    if (!note.snapshotId) {
      const attachments = linked ? linked.fields.attachment ?? [] : newNote ? issue.fields.attachment ?? [] : undefined;
      note.snapshotId = await uploadSnapshot(note.subtaskId ?? issue.id, note.id, png, attachments);
      await linkSnapshot(issue.id, note.id, note.snapshotId);
    }
    if (note.tracking === 'comment-pending') {
      await addEvidenceComment(issue, note, cut, note.snapshotId);
      await write("UPDATE note SET jira_tracking = 'comment' WHERE asset_id = ? AND id = ?", issue.id, note.id);
      note.tracking = 'comment';
    }
    return presentNote(note, asset.jira_url, accountId);
  });
}

async function validatedSubtask(issue: JiraIssue, note: StoredNote, copies = [note]) {
  const id = note.subtaskId;
  if (!id) return;
  const linked = await getLinkedSubtask(issue, id);
  if (linked) return linked;
  await unlinkSubtask(issue.id, id);
  for (const copy of copies) {
    if (copy.subtaskId === id) Object.assign(copy, { subtaskId: undefined, subtaskKey: undefined,
      snapshotId: undefined, tracking: 'comment-pending' });
  }
}

export function canResolveP0(note: StoredNote, actor: string | undefined, roles = defaultRoles, owner?: string | null) {
  return note.priority !== 'P0' || (!!actor && (actor === note.authorAccountId ||
    roles.some((role) => actor === (role.accountId ?? (role.id === 'review' ? owner : undefined)))));
}

function requireP0Decision(note: StoredNote, actor: string, roles?: ReviewRole[], owner?: string | null) {
  if (!canResolveP0(note, actor, roles, owner)) {
    throw new Error('Only the note author or an assigned reviewer can resolve or close a P0.');
  }
}

async function withNoteDecision<T>(issue: JiraIssue, select: (stored: StoredNote[]) => StoredNote | undefined | Promise<StoredNote | undefined>,
  status: NoteStatus, actor: string, run: (asset: AssetRow, stored: StoredNote[], note: StoredNote | undefined) => Promise<T>) {
  async function read() {
    const asset = assetFor(issue, await getAsset(issue.id));
    const stored = await notes(asset);
    const note = await select(stored);
    if (note && !needsWork({ status })) requireP0Decision(note, actor, decodeRoles(asset.role_policy), asset.owner_account_id);
    return { asset, stored, note };
  }
  if (!needsWork({ status })) await read();
  return withLock(`asset:${issue.id}`, async () => {
    const { asset, stored, note } = await read();
    return run(asset, stored, note);
  });
}

export async function resolveNote(issue: JiraIssue, noteId: string, versionId: string, result: 'fixed' | 'carried', targetFrame: number | undefined, viewer: string) {
  return withNoteDecision(issue, (notes) => notes.find(({ id }) => id === noteId), result, viewer, async (asset, stored, source) => {
    const cuts = await versions(issue.id);
    const targetPosition = cuts.findIndex(({ id }) => id === versionId);
    const target = cuts[targetPosition];
    if (!source || !target || targetPosition <= cuts.findIndex(({ id }) => id === source.versionId)) {
      throw new Error('Choose a newer cut to resolve this note.');
    }

    const previous = source.history.filter((change) => change.versionId === versionId).at(-1);
    const child = stored.find((note) => note.parentNoteId === source.id);
    if ((child && (child.versionId !== versionId || stored.some((note) => note.parentNoteId === child.id))) ||
      source.history.some((entry) => cuts.findIndex(({ id }) => id === entry.versionId) > targetPosition)) {
      throw new Error('This note has been reviewed on a newer cut. Open that cut to continue.');
    }
    const timing = result === 'carried' ? carryTiming(source, target, targetFrame ?? child?.frame) : undefined;
    const checkedFrame = timing?.frame ?? (targetFrame === undefined ? undefined : carryTiming(source, target, targetFrame).frame);
    if (previous?.result !== result || source.status !== result || (child && child.status !== result) ||
      (timing && timing.frame !== child?.frame) || (checkedFrame !== undefined && previous?.frame !== checkedFrame)) {
      const linked = await validatedSubtask(issue, source, stored);
      const at = new Date().toISOString();
      const change = { versionId, result, at, frame: checkedFrame };
      const updated: StoredNote[] = [{ ...source, status: result, history: [...source.history, change] }];
      if (child) updated.push({ ...child, ...timing, status: result, history: [...child.history, change] });
      else if (timing) {
        updated.push({
          ...source, ...timing, id: createHash('sha256').update(JSON.stringify([source.id, versionId])).digest('hex'),
          parentNoteId: source.id, versionId, status: result, snapshotId: undefined, createdAt: at, history: [change],
        });
      }
      if (linked) await syncStatus(linked, result,
        timing ? { note: { ...source, ...timing }, target } : undefined);
      // Both cuts change in a single SQL statement.
      await writeNotes(asset.id, updated, 'resolve');
      await audit(asset.id, source.id, 'comparison', { versionId, result });
      const updatedIds = new Set(updated.map(({ id }) => id));
      stored = annotateNoteOrigins([...stored.filter(({ id }) => !updatedIds.has(id)), ...updated]
        .sort((a, b) => a.frame - b.frame || (a.id > b.id ? 1 : a.id < b.id ? -1 : 0)));
    }
    return stored.map((note) => presentNote(note, asset.jira_url, viewer));
  });
}

export async function approval(issue: JiraIssue) {
  return decideApproval(await approvalSnapshot(issue.id), issue);
}

export function loadedApproval(issue: JiraIssue, cuts: Version[], stored: StoredNote[], signOffs: SignOff[], roles?: ReviewRole[]) {
  const byCut = new Map<string, StoredNote[]>();
  for (const note of stored) {
    if (note.priority !== 'P0') continue;
    const group = byCut.get(note.versionId) ?? [];
    group.push(note);
    byCut.set(note.versionId, group);
  }
  const p0 = cuts.flatMap((cut) => byCut.get(cut.id) ?? []);
  return decideApproval({ cuts, p0, signOffs, roles: cuts.length ? roles : undefined }, issue);
}

export async function presentApproval(issue: JiraIssue, accountId?: string) {
  const snapshot = await approvalSnapshot(issue.id);
  return displayApproval(decideApproval(snapshot, issue),
    snapshot.asset?.owner_account_id ?? issue.fields.creator?.accountId, accountId);
}

async function displayApproval(decision: ApprovalDecision, owner?: string | null, accountId?: string) {
  const ids = new Set(decision.roles.flatMap(({ accountId }) => accountId ? [accountId] : []));
  for (const { reviewer } of decision.signOffHistory) if (reviewer && reviewer !== DEMO_AUTHOR) ids.add(reviewer);
  const names = await reviewerNames([...ids]);
  const signOffHistory = decision.signOffHistory.map((sign) => {
    const reviewer = sign.reviewer === DEMO_AUTHOR ? 'Demo Brand reviewer' : sign.reviewer ?
      (names.get(sign.reviewer) ?? `Jira account ${sign.reviewer}`) : 'Former reviewer';
    return { ...sign, reviewer };
  });
  const roles = decision.roles.map((role) => ({ ...role,
    accountId: accountId === owner ? role.accountId : undefined,
    assignee: role.accountId ? names.get(role.accountId) ?? 'Jira reviewer' : undefined,
    canSign: decision.canSign && !role.signed && !!accountId && accountId === (role.accountId ?? (role.id === 'review' ? owner : undefined)),
  }));
  return { ...decision, signOffHistory, roles,
    signOff: signOffHistory.find((sign) => sign.versionId === decision.latestVersionId),
    superseded: signOffHistory.find((sign) => sign.supersededBy) };
}

function requireLatest(cuts: Version[], issue: JiraIssue, versionId: string, identity: string) {
  const latest = cuts.at(-1);
  if (!latest || latest.id !== versionId || cutIdentity(latest) !== identity) {
    throw new Error('The latest cut changed. Reload FrameMark and review it before continuing.');
  }
  if (latest.sourceKind === 'attachment') videoAttachment(issue, latest.ref);
  return latest;
}

export async function signOff(issue: JiraIssue, versionId: string, identity: string, roleId: string, accountId: string) {
  await withLock(`asset:${issue.id}`, async () => {
    const snapshot = await approvalSnapshot(issue.id);
    const { cuts, asset } = snapshot;
    requireLatest(cuts, issue, versionId, identity);
    const decision = decideApproval(snapshot, issue);
    if (decision.blockers.length) throw new Error(decision.message);
    const role = decision.roles.find(({ id }) => id === roleId);
    const owner = asset?.owner_account_id ?? issue.fields.creator?.accountId;
    if (!role || accountId !== (role.accountId ?? (role.id === 'review' ? owner : undefined))) {
      throw new Error('Only the assigned reviewer can sign for this role.');
    }
    if (!role.signed) await saveSignOff(issue.id, { versionId, identity, roleId, roleName: role.name,
      reviewer: accountId, signedAt: new Date().toISOString() });
  });
  return presentApproval(issue, accountId);
}

export async function verifyP0(issue: JiraIssue, versionId: string, identity: string, noteId: string, accountId: string, frame?: number) {
  return withLock(`asset:${issue.id}`, async () => {
    const snapshot = await approvalSnapshot(issue.id);
    const { cuts, p0, roles, asset } = snapshot;
    const target = requireLatest(cuts, issue, versionId, identity);
    const blockers = decideApproval(snapshot, issue).blockers;
    const note = asset && await noteById(asset, noteId);
    if (note?.priority !== 'P0' || needsWork(note)) throw new Error('Only a resolved P0 can be re-checked.');
    const owner = asset?.owner_account_id ?? issue.fields.creator?.accountId;
    requireP0Decision(note, accountId, roles, owner);
    if (blockers.some((blocker) => blocker.noteId === noteId && blocker.reason !== 'open')) {
      note.history.push({ versionId, result: 'verified', at: new Date().toISOString(),
        frame: frame === undefined ? undefined : carryTiming(note, target, frame).frame });
      await writeNotes(issue.id, [note], 'resolve');
      await audit(issue.id, note.id, 'verified', { versionId });
    }
    const approval = decideApproval({ ...snapshot, p0: p0.map((item) => item.id === note.id ? note : item) }, issue);
    return { ...await displayApproval(approval, owner, accountId),
      note: { id: note.id, history: note.history } };
  });
}

export async function editRoles(issue: JiraIssue, accountId: string, requested: { id?: string; name: string; accountId?: string }[]) {
  return withLock(`asset:${issue.id}`, async () => {
    const [existing, cuts] = await Promise.all([getAsset(issue.id), versions(issue.id)]);
    const asset = assetFor(issue, existing);
    if (asset.owner_account_id !== accountId) throw new Error('Only the review owner can edit required roles.');
    if (!cuts.length) throw new Error('Add a cut before setting required roles.');
    const proposed = requested.map((role) => role.id === 'review' && role.name === 'Review'
      ? { ...role, name: defaultRoles[0]!.name } : role);
    if (new Set(proposed.map(({ name }) => name.toLowerCase())).size !== proposed.length) {
      throw new Error('Give each required role a different name.');
    }
    const old = decodeRoles(asset.role_policy) ?? defaultRoles;
    const roles: ReviewRole[] = proposed.map((role) => ({
      ...role, id: old.find((item) => item.id === role.id && item.name === role.name && item.accountId === role.accountId)?.id ?? randomUUID(),
    }));
    if (roles.some((role) => role.id !== 'review' && !role.accountId)) throw new Error('Assign a Jira reviewer to each required role.');
    await saveRoles(asset.id, roles);
    return getReview(issue, accountId);
  });
}

export async function recordConflict(issue: JiraIssue, keepId: string, closeId: string, rationale: string, actor: string) {
  return withNoteDecision(issue, (notes) => notes.find(({ id }) => id === closeId), 'wontfix', actor, async (asset, stored, closed) => {
    const parents = new Set(stored.map(({ parentNoteId }) => parentNoteId));
    const latestNotes = stored.filter(({ id }) => !parents.has(id));
    if (!closed || !detectNoteConflicts(latestNotes).some(({ noteIds }) => noteIds.includes(keepId) && noteIds.includes(closeId))) {
      if (closed?.history.at(-1)?.decision?.keptNoteId === keepId && closed.history.at(-1)?.decision?.rationale === rationale)
        return stored.map((note) => presentNote(note, asset.jira_url));
      throw new Error('This conflict has changed. Reload the review to see the current notes.');
    }
    const linked = await validatedSubtask(issue, closed, stored);
    if (linked) await syncStatus(linked, 'wontfix');
    const updated: StoredNote = { ...closed, status: 'wontfix', history: [...closed.history, {
      versionId: closed.versionId, result: 'conflict', at: new Date().toISOString(), frame: closed.frame,
      decision: { keptNoteId: keepId, rationale },
    }] };
    await writeNotes(asset.id, [updated], 'resolve');
    return stored.map((note) => presentNote(note.id === updated.id ? updated : note, asset.jira_url));
  });
}

export async function attachApprovalRecord(issue: JiraIssue, versionId: string, identity: string) {
  return withLock(`asset:${issue.id}`, async () => {
    const snapshot = await approvalSnapshot(issue.id);
    const { cuts } = snapshot;
    requireLatest(cuts, issue, versionId, identity);
    const gate = decideApproval(snapshot, issue);
    if (!gate.allowed) throw new Error(gate.message);
    const stored = await notes({ id: issue.id, issue_key: issue.key });
    const signatures = gate.signOffHistory.map((sign) => ({ ...sign,
      reviewer: sign.reviewer === DEMO_AUTHOR ? 'Demo Brand reviewer' : sign.reviewer && `Jira account ${sign.reviewer}`,
    }));
    // The file name comes from stable account IDs; the readable copy names each signer when Jira can.
    const names = await reviewerNames(gate.signOffHistory.flatMap(({ reviewer }) =>
      reviewer && reviewer !== DEMO_AUTHOR ? [reviewer] : [])).catch(() => new Map<string, string>());
    const readable = signatures.map((sign, index) => {
      const account = gate.signOffHistory[index]?.reviewer;
      const name = account ? names.get(account) : undefined;
      return name ? { ...sign, reviewer: `${name} (${account})` } : sign;
    });
    const record = approvalRecord(issue.key, cuts, stored, readable);
    const digest = createHash('sha256').update(JSON.stringify({ versionId, identity, signatures,
      p0: stored.filter(({ priority }) => priority === 'P0').map(({ id, status, frame, history }) => [id, status, frame, history]),
      conflicts: stored.flatMap(({ id, history }) => history.filter(({ decision }) => decision).map((event) => [id, event])),
    })).digest('hex').slice(0, 12);
    const filename = `framemark-approval-${issue.key}-${digest}.md`;
    const existing = issue.fields.attachment?.find((item) => item.filename === filename);
    const id = await uploadFile(issue.id, filename, 'text/markdown', Buffer.from(record), existing ? [existing] : undefined);
    return { filename, url: `${jiraOrigin(issue)}/rest/api/3/attachment/content/${id}` };
  });
}

export async function markStatus(issue: JiraIssue, noteId: string, status: NoteStatus, actor: string) {
  return withNoteDecision(issue, async (stored) => stored.find(({ id }) => id === noteId) ?? (await versions(issue.id))
      .reverse().map((cut) => stored.find((candidate) => candidate.versionId === cut.id && candidate.subtaskKey === noteId))
      .find((candidate) => candidate !== undefined), status, actor, async (asset, stored, note) => {
    if (!note) throw new Error('That note does not belong to this review.');
    if (stored.some((candidate) => candidate.parentNoteId === note.id)) {
      throw new Error('This note was carried forward. Open its most recent cut to change the status.');
    }
    const linked = await validatedSubtask(issue, note, stored);
    if (linked) await syncStatus(linked, status);
    if (note.status !== status) {
      const history = needsWork({ status }) ? [...note.history, { versionId: note.versionId, result: 'reopened' as const,
        at: new Date().toISOString() }] : note.history;
      await writeNotes(asset.id, [{ ...note, status, history }], 'resolve');
      await audit(asset.id, note.id, 'status', { before: note.status, after: status });
    }
    return presentNote({ ...note, status }, asset.jira_url);
  });
}

export function inaccessible(error: unknown) {
  return error instanceof JiraError && [401, 403, 404].includes(error.status);
}
