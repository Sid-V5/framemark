import api, { route } from '@forge/api';
import { detectNoteConflicts, escapeMarkdown, exportFixList, formatTimecode, msToFrame, needsWork, statusSchema } from '@framemark/core';
import type { Version } from '@framemark/core';
import { z } from 'zod';
import { getIssue, requireEdit } from './jira';
import type { JiraIssue } from './jira';
import { inaccessible, loadedApproval, markStatus, readReviewData } from './reviews';
import { decodeRoles, presentNote } from './store';
import type { ReviewNote } from './store';

const keySchema = z.string().trim().regex(/^[A-Z][A-Z0-9_]*-\d+$/i).max(64);
const readInput = z.object({ issueKey: keySchema, cutId: z.string().min(1).max(255).optional() });
const escape = (value: string) => escapeMarkdown(value.replace(/[\r\n]+/g, ' '));
const success = <T>(data: T, markdown: string) => ({ ok: true as const, data, markdown });

type ActionContext = { accountId?: string; principal?: { accountId?: string } };

function action<T>(run: (payload: unknown, context?: ActionContext) => Promise<{ data: T; markdown: string }>) {
  return async (payload: unknown, context?: ActionContext) => {
    try {
      const { data, markdown } = await run(payload, context);
      return success(data, markdown);
    } catch (error) {
      if (!(error instanceof z.ZodError) && !inaccessible(error)) console.warn('FrameMark action failed', error instanceof Error ? error.name : 'Error');
      const markdown = error instanceof z.ZodError ? 'Supply a valid Jira work item key and tool inputs.'
        : inaccessible(error) ? 'You need access to the Jira work item and its review sub-tasks.'
        : error instanceof Error ? error.message : 'FrameMark review data is unavailable.';
      return { ok: false as const, data: null, markdown };
    }
  };
}

const timecode = (note: ReviewNote, cut: Version) => formatTimecode(note.frame, cut.fps, cut.dropFrame);

function actionApproval({ signOff: _signOff, superseded: _superseded, signOffHistory: _history, roles, ...decision }: ReturnType<typeof loadedApproval>) {
  return { ...decision, roles: roles.map(({ name, signed }) => ({ name, signed })) };
}

async function readCuts(payload: unknown, signatures: boolean) {
  const input = readInput.parse(payload);
  const issue = await getIssue(input.issueKey);
  const { asset, cuts: versions, storedNotes, signOffs } = await readReviewData(issue, signatures);
  const cuts = input.cutId ? versions.filter((cut) => cut.id === input.cutId) : versions;
  if (input.cutId && !cuts.length) throw new Error('That cut does not belong to this review.');
  const ids = new Set(cuts.map(({ id }) => id));
  const notes = storedNotes.filter(({ versionId }) => ids.has(versionId)).map((note) => presentNote(note, asset.jira_url));
  return { issue, title: asset.title, versions, cuts, notes,
    approval: () => actionApproval(loadedApproval(issue, versions, storedNotes, signOffs, decodeRoles(asset.role_policy))) };
}

function cutNotes(notes: ReviewNote[], cut: Version) {
  return notes.filter((note) => note.versionId === cut.id);
}

function conflictsFor(notes: ReviewNote[], cuts: Version[]) {
  const byId = new Map(notes.map((note) => [note.id, note]));
  return cuts.flatMap((cut) => detectNoteConflicts(cutNotes(notes, cut)).map((conflict) => ({
    ...conflict, cutId: cut.id, cut: cut.label, timecode: formatTimecode(msToFrame(conflict.tInMs, cut.fps), cut.fps, cut.dropFrame),
    notes: conflict.noteIds.map((id) => {
      const note = byId.get(id)!;
      return { id, body: note.body, category: note.category, priority: note.priority, subtaskKey: note.subtaskKey };
    }),
  })));
}

export const getReviewNotes = action(async (payload) => {
  const { issue, title, versions, cuts, notes, approval } = await readCuts(payload, true);
  const decision = approval();
  const selected = cuts.map((cut) => ({
    id: cut.id, label: cut.label, fps: cut.fps, dropFrame: cut.dropFrame,
    notes: cutNotes(notes, cut).map((note) => ({
      id: note.id, timecode: timecode(note, cut), frame: note.frame, tInMs: note.tInMs, tOutMs: note.tOutMs, region: note.region,
      body: note.body, priority: note.priority, category: note.category, status: note.status, subtaskKey: note.subtaskKey,
      parentNoteId: note.parentNoteId,
    })),
  }));
  const markdown = [`# ${issue.key} · ${escape(title)}`, decision.message ?? 'The latest cut is signed off and clear of P0 blockers.',
    ...selected.flatMap((cut) => [`## ${escape(cut.label)}`, ...(cut.notes.length ? cut.notes.map((note) =>
      `- **${note.timecode} · ${note.priority} · ${note.status}** ${escape(note.body)} (${note.subtaskKey ?? note.id})`) : ['No review notes.'])]),
  ].join('\n\n');
  return { data: { issueKey: issue.key, latestCutId: versions.at(-1)?.id, versions: selected, approval: decision }, markdown };
});

export const detectConflicts = action(async (payload) => {
  const { issue, notes, cuts } = await readCuts(payload, false);
  const conflicts = conflictsFor(notes, cuts);
  const markdown = conflicts.length ? conflicts.map((item) =>
    `- **${escape(item.cut)} · ${item.timecode}** ${item.notes.map((note) =>
      `${note.subtaskKey ?? note.id}: ${escape(note.body)}`).join(' / ')}`).join('\n') : 'No overlapping notes with opposing edit requests.';
  return { data: { issueKey: issue.key, conflicts }, markdown };
});

export const draftFixList = action(async (payload) => {
  const { issue, versions, notes, cuts, approval } = await readCuts(payload, true);
  const decision = approval();
  const conflicts = conflictsFor(notes, cuts);
  const open = cuts.flatMap((cut) => cutNotes(notes, cut).filter(needsWork).map((note) => ({
    id: note.id, cutId: cut.id, timecode: timecode(note, cut), priority: note.priority, category: note.category,
    body: note.body, subtaskKey: note.subtaskKey, status: note.status,
  })));
  const sections = [...cuts].reverse().map((cut) =>
    exportFixList(cutNotes(notes, cut), { title: `${issue.key} · ${cut.label}`, fps: cut.fps, dropFrame: cut.dropFrame }));
  const markdown = [decision.message, ...sections].filter(Boolean).join('\n\n') || 'This work item has no review cuts.';
  return { data: { issueKey: issue.key, latestCutId: versions.at(-1)?.id, approval: decision, open, conflicts }, markdown };
});

export const markNoteStatus = action(async (payload, context) => {
  const { issueKey, noteId, status } = readInput.extend({ noteId: z.string().min(1).max(255), status: statusSchema }).parse(payload);
  const actor = context?.principal?.accountId ?? context?.accountId;
  if (!actor) throw new Error('Sign in to Jira to make this change.');
  const [issue] = await Promise.all([getIssue(issueKey), requireEdit(issueKey)]);
  const note = await markStatus(issue, noteId, status, actor);
  return { data: { issueKey: issue.key, noteId: note.id, status: note.status, subtaskKey: note.subtaskKey },
    markdown: `Updated **${note.subtaskKey ?? note.id}** to **${status}**.` };
});

function guidelineLink(value: unknown, origin: string): string | undefined {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/https:\/\/[^\s<>"')]+/g)) {
      const link = URL.parse(match[0]);
      if (link?.origin !== origin || !link.pathname.startsWith('/wiki/')) continue;
      const id = link.pathname.match(/\/pages\/(\d+)(?:\/|$)/)?.[1] ?? link.searchParams.get('pageId');
      if (id && /^\d{1,30}$/.test(id)) return id;
    }
  }
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      const page = guidelineLink(child, origin);
      if (page) return page;
    }
  }
}

async function siteOrigin(issue: JiraIssue) {
  const origin = new URL(issue.self).origin;
  if (origin !== 'https://api.atlassian.com') return origin;
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/serverInfo`);
    if (response.ok) {
      const info = await response.json() as { baseUrl?: string };
      const parsed = info.baseUrl ? URL.parse(info.baseUrl) : null;
      if (parsed?.protocol === 'https:') return parsed.origin;
    }
  } catch { /* Fall back to issue.self origin below. */ }
  return origin;
}

async function linkedPage(issue: JiraIssue, origin: string) {
  const [descRes, remoteRes] = await Promise.all([
    api.asUser().requestJira(route`/rest/api/3/issue/${issue.id}?fields=description`).catch(() => undefined),
    api.asUser().requestJira(route`/rest/api/3/issue/${issue.id}/remotelink`).catch(() => undefined),
  ]);
  if (descRes?.ok) {
    const data = await descRes.json();
    const fromDescription = guidelineLink(data.fields?.description, origin);
    if (fromDescription) return fromDescription;
  }
  if (remoteRes?.ok) {
    const links = await remoteRes.json();
    const fromRemote = guidelineLink(links, origin);
    if (fromRemote) return fromRemote;
  }
}

function pageText(value: string) {
  const nodes: string[] = [];
  function visit(node: { text?: string; content?: typeof node[] }) {
    if (typeof node.text === 'string') nodes.push(node.text);
    node.content?.forEach(visit);
  }
  visit(JSON.parse(value));
  return nodes.join(' ').slice(0, 12_000);
}

type Guideline = { issueKey: string } & (
  { available: false; pageId?: string } |
  { available: true; pageId: string; title: string; url: string; text: string }
);

export const checkGuidelines = action<Guideline>(async (payload) => {
  const input = readInput.extend({ pageId: z.string().regex(/^\d{1,30}$/).optional() }).parse(payload);
  const issue = await getIssue(input.issueKey);
  const origin = await siteOrigin(issue);
  const pageId = input.pageId ?? await linkedPage(issue, origin);
  if (!pageId) return { data: { available: false, issueKey: issue.key },
    markdown: 'No Confluence guideline is linked. Add a same-site Confluence page URL to the Jira description or supply its page ID.' };
  try {
    const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`);
    if (response.ok) {
      const page = await response.json() as { title?: string; body?: { atlas_doc_format?: { value?: string } }; _links?: { base?: string; webui?: string } };
      const text = pageText(page.body?.atlas_doc_format?.value ?? '{}');
      const title = String(page.title ?? 'Guideline');
      const webLink = page._links?.base && page._links?.webui ? `${page._links.base.replace(/\/$/, '')}${page._links.webui}` : undefined;
      const url = webLink && URL.parse(webLink)?.protocol === 'https:' ? webLink : `${origin}/wiki/pages/viewpage.action?pageId=${pageId}`;
      return { data: { available: true, issueKey: issue.key, pageId, title, url, text },
        markdown: `## ${escape(title)}\n\n${text ? escape(text) : 'This page has no readable guideline text.'}\n\n[Confluence guideline](${url})` };
    }
  } catch { /* Confluence is optional for Jira installations. */ }
  return { data: { available: false, issueKey: issue.key, pageId },
    markdown: 'The guideline could not be read. Connect Confluence on this site and verify your access to the page.' };
});
