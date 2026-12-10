import Resolver from '@forge/resolver';
import { cutSamplesSchema, noteInputSchema, versionSchema } from '@framemark/core';
import { z } from 'zod';
import { findReviewers, getIssue, getIssueAttachments, readVideoChunk, requireEdit, transitionIssue } from './jira';
import * as review from './reviews';
import { getGateSetup, getIssueTransitions } from './approval-setup';
import { preflight } from './preflight';
import { getAsset } from './store';

const issueKey = z.string().trim().regex(/^[A-Z][A-Z0-9_]*-\d+$/i).max(64);
const projectKey = z.string().regex(/^[A-Z][A-Z0-9_]*$/i).max(64);
const id = z.string().min(1).max(255);
type ReviewContext = {
  accountId?: string;
  extension?: { issue?: { key?: string }; project?: { key?: string } };
};

function currentIssueKey(requested: string | undefined, context: ReviewContext) {
  const contextKey = issueKey.parse(context.extension?.issue?.key);
  if (requested && requested !== contextKey) throw new Error('Open this work item in Jira to use its FrameMark panel.');
  return contextKey;
}

function currentIssue(requested: string | undefined, context: ReviewContext) {
  return getIssue(currentIssueKey(requested, context));
}

async function writableIssue(requested: string | undefined, context: ReviewContext) {
  const key = currentIssueKey(requested, context);
  const [issue] = await Promise.all([getIssue(key), requireEdit(key)]);
  return issue;
}

function currentProject(requested: string | undefined, context: ReviewContext) {
  const contextKey = projectKey.parse(context.extension?.project?.key);
  if (requested && requested !== contextKey) throw new Error('Open the FrameMark page in the chosen project.');
  return contextKey;
}

const projectPayload = z.object({ projectKey: projectKey.optional() });
const issuePayload = z.object({ issueKey: issueKey.optional() });
const reviewedCut = issuePayload.extend({ versionId: id, identity: z.string().min(1).max(255) });
function account(context: ReviewContext) {
  if (!context.accountId) throw new Error('Sign in to Jira to make this change.');
  return context.accountId;
}

export const resolvers = {
  gateSetup: ({ payload, context }: { payload: unknown; context: ReviewContext }) => {
    const data = projectPayload.extend({ issueKey: issueKey.optional() }).parse(payload);
    return getGateSetup(currentProject(data.projectKey, context), data.issueKey);
  },
  listReviews: ({ payload, context }: { payload: unknown; context: ReviewContext }) =>
    review.listReviews(currentProject(projectPayload.parse(payload).projectKey, context)),
  loadDemo: ({ payload, context }: { payload: unknown; context: ReviewContext }) =>
    review.loadDemo(currentProject(projectPayload.parse(payload).projectKey, context), account(context)),
  preflight: ({ payload, context }: { payload: unknown; context: ReviewContext }) =>
    preflight(currentProject(projectPayload.parse(payload).projectKey, context)),
  async getReview({ payload, context }: { payload: unknown; context: ReviewContext }) {
    return review.getReview(await currentIssue(issuePayload.parse(payload).issueKey, context), context.accountId);
  },
  async loadNextDemoCut({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = issuePayload.extend({ targetId: z.enum(['cut-v2', 'cut-v3']) }).parse(payload);
    const issue = await writableIssue(data.issueKey, context);
    return review.loadNextDemoCut(issue, account(context), data.targetId);
  },
  async addVersion({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = issuePayload.extend({ version: versionSchema, comparison: z.object({
      previousId: id, before: cutSamplesSchema, after: cutSamplesSchema,
    }).optional() }).parse(payload);
    if (data.version.label.length > 255 || data.version.ref.length > 512) throw new Error('The cut name or source is too long.');
    const issue = await writableIssue(data.issueKey, context);
    return review.addVersion(issue, data.version, data.comparison);
  },
  async createNote({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = z.object({ note: noteInputSchema, requestId: z.uuid(), snapshot: z.string().optional(),
      trackInJira: z.boolean().default(false) }).parse(payload);
    const issue = await writableIssue(data.note.issueKey, context);
    return review.createNote(issue, data.note, data.requestId, account(context), data.snapshot, data.trackInJira);
  },
  async resolveNote({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = issuePayload.extend({ noteId: id, versionId: id, result: z.enum(['fixed', 'carried']),
      targetFrame: z.int().nonnegative().optional() }).parse(payload);
    const issue = await writableIssue(data.issueKey, context);
    return review.resolveNote(issue, data.noteId, data.versionId, data.result, data.targetFrame, account(context));
  },
  async markFixed({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = issuePayload.extend({ noteId: id }).parse(payload);
    const issue = await writableIssue(data.issueKey, context);
    return review.markStatus(issue, data.noteId, 'fixed', account(context));
  },
  async checkApproval({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const issue = await currentIssue(issuePayload.parse(payload).issueKey, context);
    return review.presentApproval(issue, context.accountId);
  },
  async signOff({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = reviewedCut.extend({ roleId: id }).parse(payload);
    const issue = await currentIssue(data.issueKey, context);
    return review.signOff(issue, data.versionId, data.identity, data.roleId, account(context));
  },
  async verifyP0({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = reviewedCut.extend({ noteId: id, frame: z.int().nonnegative().optional() }).parse(payload);
    const issue = await currentIssue(data.issueKey, context);
    return review.verifyP0(issue, data.versionId, data.identity, data.noteId, account(context), data.frame);
  },
  async editRoles({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = issuePayload.extend({ roles: z.array(z.object({ id: id.optional(), name: z.string().trim().min(1).max(80),
      accountId: id.optional() })).min(1).max(12) }).parse(payload);
    const issue = await writableIssue(data.issueKey, context);
    return review.editRoles(issue, account(context), data.roles);
  },
  async findReviewers({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = issuePayload.extend({ query: z.string().trim().min(2).max(100) }).parse(payload);
    const issue = await currentIssue(data.issueKey, context);
    if (((await getAsset(issue.id))?.owner_account_id ?? issue.fields.creator?.accountId) !== account(context)) {
      throw new Error('Only the review owner can choose reviewers.');
    }
    return (await findReviewers(data.query)).filter(({ active }) => active).map(({ accountId, displayName }) => ({ accountId, displayName }));
  },
  async recordConflict({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = issuePayload.extend({ keepId: id, closeId: id, rationale: z.string().trim().min(1).max(2000) }).parse(payload);
    if (data.keepId === data.closeId) throw new Error('Choose one of the two opposing notes.');
    const issue = await writableIssue(data.issueKey, context);
    return review.recordConflict(issue, data.keepId, data.closeId, data.rationale, account(context));
  },
  async attachApprovalRecord({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = reviewedCut.parse(payload);
    return review.attachApprovalRecord(await currentIssue(data.issueKey, context), data.versionId, data.identity);
  },
  async transitionIssue({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = reviewedCut.extend({ transitionId: z.string().regex(/^\d+$/) }).parse(payload);
    const issue = await currentIssue(data.issueKey, context);
    const [gate, transitions] = await Promise.allSettled([review.approval(issue), getIssueTransitions(issue.id)]);
    if (gate.status === 'rejected') throw gate.reason;
    const decision = gate.value;
    if (!decision.allowed || decision.latestVersionId !== data.versionId || decision.signOff?.identity !== data.identity) {
      throw new Error(decision.message ?? 'The latest cut changed. Reload FrameMark before transitioning.');
    }
    if (transitions.status === 'rejected') throw transitions.reason;
    const transition = transitions.value.find(({ id }) => id === data.transitionId);
    if (!transition || transition.screen) throw new Error('Open the Jira work item to run this transition and supply its required fields.');
    await transitionIssue(issue, transition.id);
    return review.getReview(await getIssue(issue.id), context.accountId);
  },
  async getAttachmentChunk({ payload, context }: { payload: unknown; context: ReviewContext }) {
    const data = issuePayload.extend({ ref: z.string().regex(/^\d{1,30}$/), offset: z.int().nonnegative() }).parse(payload);
    return readVideoChunk(await getIssueAttachments(currentIssueKey(data.issueKey, context)), data.ref, data.offset);
  },
};

const resolver = new Resolver();
for (const [name, handle] of Object.entries(resolvers)) {
  resolver.define(name, async (request) => {
    try {
      return await handle(request);
    } catch (error) {
      if (error instanceof Error && (
        ('code' in error && error.code === 'APP_NOT_ENABLED') ||
        /Table .+ (?:doesn't exist|not found)/i.test(error.message)
      )) {
        throw new Error('FrameMark review storage is still being set up. Try again in a moment.');
      }
      throw error;
    }
  });
}
export const handler = resolver.getDefinitions();
