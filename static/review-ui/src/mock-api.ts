import { approvalRecord, carryTiming, changedWindows, checkApproval, cutIdentity, defaultRoles, demoRoleNames,
  detectNoteConflicts, noteInputSchema, noteSchema, versionSchema } from '@framemark/core';
import type { ApprovalDecision, Note, NoteInput, ReviewRole, SignOff, Version } from '@framemark/core';
import fingerprints from '../../../demo-assets/out/fingerprints.json';
import seed from '../../../demo-assets/out/notes.json';
import { CHUNK_BYTES } from './attachment-cache';
import { demoMedia } from './api';
import type { CompareResult, Comparison, GateSetup, Review, ReviewAsset, ReviewNote } from './api';
import type { Preflight } from '../../../src/preflight';

const demo: Omit<Review, 'approval'> = {
  id: 'coverline-launch',
  issueKey: 'VDK-24',
  title: 'Coverline Desk launch video',
  demo: true, canEditRoles: true, status: 'In Review', statusCategory: 'indeterminate', transitions: [{ id: '31', name: 'Clear for launch', destination: 'Accepted' }],
  versions: [1, 2, 3].map((index) => ({
    id: `cut-v${index}`, assetId: 'coverline-launch', label: `Cut v${index}`, sourceKind: 'bundled',
    ref: `coverline-desk-v${index}`, fps: 24, durationMs: 30_000, width: 1280, height: 720,
    contentSha256: (fingerprints as Record<string, string>)[`coverline-desk-v${index}`],
  })),
  notes: seed.map((note) => noteSchema.parse({ ...note, subtaskKey: ['P0', 'P1'].includes(note.priority) ? note.subtaskKey : undefined })),
};

type MockReview = Omit<Review, 'approval'> & { signOffs: SignOff[]; roles: ReviewRole[] };
const reviews = new Map<string, MockReview>();
let subtaskNumber = 33;

function getMockReview(issueKey: string): MockReview {
  if (issueKey === demo.issueKey && !reviews.has(issueKey)) {
    const roles = demoRoleNames.map((name, index) => ({ id: `demo-role-${index}`, name, accountId: 'demo-owner' }));
    reviews.set(issueKey, { ...structuredClone(demo), versions: [demo.versions[0]!],
      notes: structuredClone(demo.notes.filter((note) => note.versionId === 'cut-v1')), roles,
      signOffs: [{ versionId: 'cut-v1', identity: cutIdentity(demo.versions[0]!)!, roleId: 'demo-example',
        roleName: 'Brand (demo example)', reviewer: 'Demo Brand reviewer', signedAt: '2026-12-09T00:00:00Z' }] });
  }
  const review = reviews.get(issueKey);
  if (!review) throw new Error('This work item has no FrameMark review.');
  return review;
}

let mockVideo: Promise<Blob> | undefined;
function mockAttachment() {
  return mockVideo ??= fetch(demoMedia('coverline-desk-v2.webm')).then((response) => {
    if (!response.ok) throw new Error('The simulated Jira attachment is unavailable.');
    return response.blob();
  });
}

export async function mockAttachmentChunk(offset: number) {
  await new Promise((resolve) => setTimeout(resolve, 80));
  return new Uint8Array(await (await mockAttachment()).slice(offset, offset + CHUNK_BYTES).arrayBuffer());
}

const mockApproval = (review: MockReview) => {
  const decision = checkApproval(review.versions, review.notes, review.signOffs, true, review.roles);
  return { ...decision, roles: decision.roles.map((role) => ({ ...role,
    assignee: role.accountId ? 'Demo reviewer' : undefined,
    canSign: decision.canSign && !role.signed && (!role.accountId || role.accountId === 'demo-owner'),
  })) };
};

export const mockApi = {
  async listReviews(): Promise<ReviewAsset[]> {
    return structuredClone([...reviews.values()].map(({ notes: _notes, signOffs: _signs, roles: _roles, ...asset }) => asset));
  },
  async gateSetup(issueKey?: string): Promise<GateSetup> {
    return { state: 'ready', sampleIssue: issueKey,
      transitions: issueKey ? demo.transitions! : [] };
  },
  async preflight(): Promise<Preflight> {
    return { workflowSupported: true, checks: ['Company-managed project', 'Sub-task work item type',
      'Parent create fields', 'Sub-task create fields', 'Jira attachments', 'Workflow administrator'].map((label) => ({ label })) };
  },
  async loadDemo(): Promise<ReviewAsset> {
    const { notes: _notes, signOffs: _signs, roles: _roles, ...asset } = getMockReview(demo.issueKey);
    return structuredClone(asset);
  },
  async getReview(issueKey?: string): Promise<Review> {
    if (issueKey === 'VDK-25' && !reviews.has(issueKey)) {
      const blob = await mockAttachment();
      reviews.set(issueKey, { id: 'launch-proof', issueKey, title: 'Launch review', versions: [], notes: [], signOffs: [],
        roles: defaultRoles, canEditRoles: true,
        attachments: [{ id: '1', name: 'coverline-desk.webm', mimeType: 'video/webm', size: blob.size, playable: true }] });
    }
    const mock = getMockReview(issueKey ?? demo.issueKey);
    const { signOffs: _signs, roles: _roles, ...review } = mock;
    return structuredClone({ ...review, approval: mockApproval(mock) });
  },
  async loadNextDemoCut(issueKey: string, targetId: 'cut-v2' | 'cut-v3'): Promise<Review> {
    const review = getMockReview(issueKey);
    if (review.versions.some(({ id }) => id === targetId)) return this.getReview(issueKey);
    const cut = demo.versions[review.versions.length];
    if (!review.demo || cut?.id !== targetId) throw new Error('Load the demo cuts in order.');
    review.versions.push(cut);
    review.notes.push(...structuredClone(demo.notes.filter((note) => note.versionId === cut.id)));
    return this.getReview(issueKey);
  },
  async addVersion(issueKey: string, version: Version, comparison?: Comparison): Promise<Version> {
    const validated = versionSchema.parse(version);
    const review = getMockReview(issueKey);
    const existing = review.versions.find((item) => item.id === version.id ||
      (item.sourceKind === version.sourceKind && item.ref === version.ref && item.captionsVtt === version.captionsVtt));
    if (existing) return structuredClone(existing);
    const previous = review.versions.at(-1);
    const added = { ...validated, changeWindows: previous && comparison?.previousId === previous.id
      ? changedWindows(comparison.before, comparison.after, previous.durationMs, version.durationMs) : null };
    review.versions.push(added);
    return structuredClone(added);
  },
  async createNote(input: NoteInput, requestId: string, snapshot?: string, trackInJira = false): Promise<ReviewNote> {
    const note = noteInputSchema.parse(input);
    const review = getMockReview(note.issueKey);
    const existing = review.notes.find((item) => item.id === requestId);
    if (existing) return structuredClone(existing);
    const version = review.versions.find((item) => item.id === note.versionId);
    if (!version || note.tInMs >= version.durationMs || note.tOutMs > version.durationMs) {
      throw new Error('The note time is outside this cut.');
    }
    const tracked = trackInJira || ['P0', 'P1'].includes(note.priority);
    const created = noteSchema.parse({
      ...note, id: requestId, status: 'open', authorAccountId: 'local-reviewer',
      subtaskKey: tracked ? `VDK-${subtaskNumber++}` : undefined, createdAt: new Date().toISOString(),
    });
    const stored: ReviewNote = { ...created, snapshotUrl: snapshot, tracking: tracked ? 'subtask' : 'local' };
    review.notes.push(stored);
    return structuredClone(stored);
  },
  async resolveNote(issueKey: string, noteId: string, versionId: string, result: CompareResult, targetFrame?: number): Promise<ReviewNote[]> {
    const review = getMockReview(issueKey);
    const source = review.notes.find((item) => item.id === noteId);
    const target = review.versions.find((item) => item.id === versionId);
    if (!source || !target || review.versions.indexOf(target) <= review.versions.findIndex((cut) => cut.id === source.versionId)) {
      throw new Error('Choose a newer cut to resolve this note.');
    }
    const carried = review.notes.find((item) => item.parentNoteId === noteId);
    if (carried && (carried.versionId !== versionId || review.notes.some((item) => item.parentNoteId === carried.id))) {
      throw new Error('This note has been reviewed on a newer cut. Open that cut to continue.');
    }
    const timing = result === 'carried' ? carryTiming(source, target, targetFrame ?? carried?.frame) : undefined;
    const previous = source.history.filter((change) => change.versionId === versionId).at(-1);
    if (previous?.result === result && source.status === result && (!carried || carried.status === result)
      && (!timing || timing.frame === carried?.frame)) return structuredClone(review.notes);
    const now = new Date().toISOString();
    source.history.push({ versionId, result, at: now, frame: targetFrame });
    source.status = result;
    if (carried) {
      Object.assign(carried, timing, { status: result });
      carried.history.push({ versionId, result, at: now, frame: targetFrame });
    } else if (timing) {
      review.notes.push({
        ...source, ...timing, id: crypto.randomUUID(), parentNoteId: noteId, versionId,
        origin: source.origin ?? { versionId: source.versionId, frame: source.frame, tInMs: source.tInMs },
        snapshotUrl: undefined, createdAt: now, history: [{ versionId, result, at: now }],
      });
    }
    return structuredClone(review.notes);
  },
  async approve(issueKey: string) {
    return structuredClone(mockApproval(getMockReview(issueKey)));
  },
  async markFixed(issueKey: string, noteId: string) {
    const review = getMockReview(issueKey);
    const note = review.notes.find((item) => item.id === noteId);
    if (!note || review.notes.some((item) => item.parentNoteId === noteId)) {
      throw new Error('Open the most recent cut for this note to change its status.');
    }
    note.status = 'fixed';
    return structuredClone(note);
  },
  async signOff(issueKey: string, versionId: string, identity: string, roleId: string) {
    const review = getMockReview(issueKey);
    const latest = review.versions.at(-1);
    if (latest?.id !== versionId || cutIdentity(latest) !== identity) throw new Error('The latest cut changed.');
    const gate = mockApproval(review);
    if (gate.blockers.length) throw new Error(gate.message);
    const role = gate.roles.find(({ id }) => id === roleId);
    if (!role) throw new Error('Choose a required role.');
    if (!role.signed && role.canSign) review.signOffs.push({ versionId, identity, roleId, roleName: role.name,
      reviewer: 'Demo reviewer', signedAt: new Date().toISOString() });
    return structuredClone(mockApproval(review));
  },
  async verifyP0(issueKey: string, versionId: string, identity: string, noteId: string, frame?: number) {
    const review = getMockReview(issueKey);
    const latest = review.versions.at(-1);
    if (latest?.id !== versionId || cutIdentity(latest) !== identity) throw new Error('The latest cut changed.');
    const note = review.notes.find(({ id }) => id === noteId);
    if (!note) throw new Error('Only a resolved P0 can be re-checked.');
    if (mockApproval(review).blockers.some((blocker) => blocker.noteId === noteId && blocker.reason !== 'open')) {
      note.history.push({ versionId, result: 'verified', frame, at: new Date().toISOString() });
    }
    return structuredClone({ ...mockApproval(review), note: { id: note.id, history: note.history } });
  },
  async editRoles(issueKey: string, roles: ReviewRole[]): Promise<Review> {
    const review = getMockReview(issueKey);
    review.roles = roles.map(({ id, name, accountId }) => ({ name, accountId,
      id: review.roles.find((item) => item.id === id && item.name === name && item.accountId === accountId)?.id ?? crypto.randomUUID(),
    }));
    return this.getReview(issueKey);
  },
  async findReviewers(issueKey: string, query: string): Promise<{ accountId: string; displayName: string }[]> {
    return 'demo reviewer'.includes(query.toLowerCase()) ? [{ accountId: 'demo-owner', displayName: 'Demo reviewer' }] : [];
  },
  async recordConflict(issueKey: string, keepId: string, closeId: string, rationale: string): Promise<ReviewNote[]> {
    const review = getMockReview(issueKey);
    const note = review.notes.find(({ id }) => id === closeId);
    if (!note || !detectNoteConflicts(review.notes).some(({ noteIds }) => noteIds.includes(keepId) && noteIds.includes(closeId))) {
      throw new Error('This conflict has changed.');
    }
    note.status = 'wontfix';
    note.history.push({ versionId: note.versionId, result: 'conflict', at: new Date().toISOString(),
      decision: { keptNoteId: keepId, rationale }, frame: note.frame });
    return structuredClone(review.notes);
  },
  async attachApprovalRecord(issueKey: string, _versionId: string, _identity: string): Promise<{ filename: string; url: string }> {
    const review = getMockReview(issueKey);
    const gate = mockApproval(review);
    if (!gate.allowed) throw new Error(gate.message);
    const content = approvalRecord(issueKey, review.versions, review.notes, gate.signOffHistory);
    return { filename: `framemark-approval-${issueKey}.md`,
      url: `data:text/markdown;charset=utf-8,${encodeURIComponent(content)}` };
  },
  async transition(issueKey: string, versionId: string, identity: string, transitionId: string): Promise<Review> {
    const review = getMockReview(issueKey);
    const gate = mockApproval(review);
    const transition = review.transitions?.find(({ id }) => id === transitionId);
    if (!gate.allowed || !transition) throw new Error(gate.message ?? 'Jira could not run this transition.');
    review.status = transition.destination;
    review.statusCategory = 'done';
    review.transitions = [];
    return this.getReview(issueKey);
  },
};
