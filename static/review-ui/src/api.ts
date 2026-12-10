import type { ApprovalDecision, CutSamples, Note, NoteInput, ReviewRole, Version } from '@framemark/core';
import { AttachmentCache } from './attachment-cache';
import type { AttachmentSource, ReportProgress, VideoAttachment } from './attachment-cache';
export type { VideoAttachment } from './attachment-cache';
export type { GateSetup } from '../../../src/approval-setup';
import type { GateSetup } from '../../../src/approval-setup';
import type { Preflight } from '../../../src/preflight';

export const standalone = import.meta.env.MODE !== 'forge' && import.meta.env.VITE_FRAMEMARK_MODE !== 'forge';
export const demoMedia = (name: string) => `${import.meta.env.BASE_URL}demo/${encodeURIComponent(name)}`;

export interface ReviewAsset {
  id: string;
  issueKey: string;
  title: string;
  issueUrl?: string;
  versions: Version[];
}
export interface ReviewNote extends Note {
  snapshotUrl?: string; tracking?: 'local' | 'pending' | 'subtask' | 'comment' | 'comment-pending'; canRetryEvidence?: boolean;
}
export interface Review extends ReviewAsset {
  notes: ReviewNote[]; attachments?: VideoAttachment[]; approval: ApprovalDecision;
  demo?: boolean; canEditRoles?: boolean; status?: string; statusCategory?: string; transitions?: GateSetup['transitions'];
}
export interface Context { issueKey?: string; projectKey?: string }
export type CompareResult = 'fixed' | 'carried';
export interface Comparison { previousId: string; before: CutSamples; after: CutSamples }
export type Verification = ApprovalDecision & { note: Pick<ReviewNote, 'id' | 'history'> };

let bridgePromise: Promise<typeof import('@forge/bridge')> | undefined;
function bridge() {
  return bridgePromise ??= import('@forge/bridge').catch((error: unknown) => {
    bridgePromise = undefined;
    throw error;
  });
}
if (!standalone) void bridge().catch(() => { /* Report initialization failures when opening the app. */ });

let contextPromise: Promise<Context> | undefined;
const mock = () => import('./mock-api');

async function invoke<T>(name: string, payload?: Record<string, unknown>): Promise<T> {
  // The bridge only wraps the resolver result when invocation metadata is requested.
  return await (await bridge()).invoke<T>(name, payload) as T;
}

const attachments = new AttachmentCache(async (issueKey, file, offset) => {
  if (standalone) return (await mock()).mockAttachmentChunk(offset);
  const base64 = await invoke<string>('getAttachmentChunk', { ref: file.id, offset, issueKey });
  const fromBase64 = (Uint8Array as Uint8ArrayConstructor & {
    fromBase64?: (value: string) => Uint8Array<ArrayBuffer>;
  }).fromBase64;
  if (fromBase64) return fromBase64(base64);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
});

export const api = {
  async context(): Promise<Context> {
    if (standalone) return { projectKey: 'VDK' };
    return contextPromise ??= bridge().then(async ({ view }) => {
      const [, context] = await Promise.all([view.theme.enable(), view.getContext()]);
      return { issueKey: context.extension?.issue?.key, projectKey: context.extension?.project?.key };
    }).catch((error: unknown) => {
      contextPromise = undefined;
      throw error;
    });
  },
  async listReviews(projectKey?: string): Promise<ReviewAsset[]> {
    if (standalone) return (await mock()).mockApi.listReviews();
    return invoke('listReviews', { projectKey });
  },
  async gateSetup(projectKey?: string, issueKey?: string): Promise<GateSetup> {
    if (standalone) return (await mock()).mockApi.gateSetup(issueKey);
    return invoke('gateSetup', { projectKey, issueKey });
  },
  async preflight(projectKey?: string): Promise<Preflight> {
    if (standalone) return (await mock()).mockApi.preflight();
    return invoke('preflight', { projectKey });
  },
  async loadDemo(projectKey?: string): Promise<ReviewAsset> {
    if (standalone) return (await mock()).mockApi.loadDemo();
    return invoke('loadDemo', { projectKey });
  },
  async getReview(issueKey?: string): Promise<Review> {
    if (standalone) return (await mock()).mockApi.getReview(issueKey);
    return invoke('getReview', { issueKey });
  },
  async loadNextDemoCut(issueKey: string, targetId: 'cut-v2' | 'cut-v3'): Promise<Review> {
    if (standalone) return (await mock()).mockApi.loadNextDemoCut(issueKey, targetId);
    return invoke('loadNextDemoCut', { issueKey, targetId });
  },
  async openIssue(asset: ReviewAsset) {
    if (!asset.issueUrl) throw new Error('The review did not include a work item link.');
    await (await bridge()).router.navigate(asset.issueUrl);
  },
  async addVersion(issueKey: string, version: Version, comparison?: Comparison): Promise<Version> {
    if (standalone) return (await mock()).mockApi.addVersion(issueKey, version, comparison);
    return invoke('addVersion', { issueKey, version, comparison });
  },
  async createNote(input: NoteInput, requestId: string, snapshot?: string, trackInJira = false): Promise<ReviewNote> {
    if (standalone) return (await mock()).mockApi.createNote(input, requestId, snapshot, trackInJira);
    return invoke<ReviewNote>('createNote', { note: input, requestId, snapshot, trackInJira });
  },
  async resolveNote(issueKey: string, noteId: string, versionId: string, result: CompareResult, targetFrame?: number): Promise<ReviewNote[]> {
    if (standalone) return (await mock()).mockApi.resolveNote(issueKey, noteId, versionId, result, targetFrame);
    return invoke('resolveNote', { issueKey, noteId, versionId, result, targetFrame });
  },
  async approve(issueKey: string) {
    if (standalone) return (await mock()).mockApi.approve(issueKey);
    return invoke<ApprovalDecision>('checkApproval', { issueKey });
  },
  async markFixed(issueKey: string, noteId: string) {
    if (standalone) return (await mock()).mockApi.markFixed(issueKey, noteId);
    return invoke<ReviewNote>('markFixed', { issueKey, noteId });
  },
  async signOff(issueKey: string, versionId: string, identity: string, roleId: string) {
    if (standalone) return (await mock()).mockApi.signOff(issueKey, versionId, identity, roleId);
    return invoke<ApprovalDecision>('signOff', { issueKey, versionId, identity, roleId });
  },
  async verifyP0(issueKey: string, versionId: string, identity: string, noteId: string, frame?: number) {
    if (standalone) return (await mock()).mockApi.verifyP0(issueKey, versionId, identity, noteId, frame);
    return invoke<Verification>('verifyP0', { issueKey, versionId, identity, noteId, frame });
  },
  async editRoles(issueKey: string, roles: ReviewRole[]): Promise<Review> {
    if (standalone) return (await mock()).mockApi.editRoles(issueKey, roles);
    return invoke('editRoles', { issueKey, roles });
  },
  async findReviewers(issueKey: string, query: string): Promise<{ accountId: string; displayName: string }[]> {
    if (standalone) return (await mock()).mockApi.findReviewers(issueKey, query);
    return invoke('findReviewers', { issueKey, query });
  },
  async recordConflict(issueKey: string, keepId: string, closeId: string, rationale: string): Promise<ReviewNote[]> {
    if (standalone) return (await mock()).mockApi.recordConflict(issueKey, keepId, closeId, rationale);
    return invoke('recordConflict', { issueKey, keepId, closeId, rationale });
  },
  async attachApprovalRecord(issueKey: string, versionId: string, identity: string): Promise<{ filename: string; url: string }> {
    if (standalone) return (await mock()).mockApi.attachApprovalRecord(issueKey, versionId, identity);
    return invoke('attachApprovalRecord', { issueKey, versionId, identity });
  },
  async transition(issueKey: string, versionId: string, identity: string, transitionId: string): Promise<Review> {
    if (standalone) return (await mock()).mockApi.transition(issueKey, versionId, identity, transitionId);
    return invoke('transitionIssue', { issueKey, versionId, identity, transitionId });
  },
  async rovoAvailable() {
    if (standalone) return false;
    try { return await (await bridge()).rovo.isEnabled(); } catch { return false; }
  },
  async askCutDirector(issueKey: string, time: string) {
    await (await bridge()).rovo.open({ type: 'forge', agentName: 'Cut Director', agentKey: 'cut-director',
      prompt: `Reconcile the conflicting notes at ${time} on ${issueKey}. Cite each note with its cut, SMPTE timecode, and Jira sub-task key or note ID, check any linked Confluence guideline, and ask the responsible reviewer which instruction to keep.` });
  },
  attachment: (issueKey: string, file: AttachmentSource, signal: AbortSignal, report?: ReportProgress) =>
    attachments.blob(issueKey, file, signal, report),
  prefetchAttachment: (issueKey: string, file: AttachmentSource, signal: AbortSignal) => attachments.prefetch(issueKey, file, signal),
};
