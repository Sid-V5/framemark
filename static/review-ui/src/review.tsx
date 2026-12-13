import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, Check, ChevronDown, Download, Film, GitCompareArrows, Upload, X } from 'lucide-react';
import {
  FRAME_RATES, checkCaptions, exportFixList, exportPremiereCsv, exportResolveEdl, exportReviewCsv,
  cutIdentity, detectNoteConflicts, formatTimecode, frameToMs, msToFrame, needsWork, noteInputSchema, parseTimecode, parseVtt, shapeRegion,
} from '@framemark/core';
import type { FrameRate, Note, Shape, Version } from '@framemark/core';
import { api, standalone } from './api';
import type { CompareResult, Comparison, GateSetup, Review, ReviewNote, VideoAttachment } from './api';
import type { AttachmentProgress, ReportProgress } from './attachment-cache';
import { draw as drawShape } from './annotation';
import type { Tool } from './annotation';
import { blobDataUrl, bundledMedia, captureFrame, useCaptions, useMedia, useTransport, useWaveform } from './media';
import type { Media } from './media';
import { NotesPanel } from './notes';
import { DecisionView } from './decision';
import { ConflictDrawer, TriageDrawer } from './triage';
import type { LoadMedia, TriageItem } from './triage';
import type { Composer } from './notes';
import { Player } from './player';
import type { CompareMode } from './player';
import { Timeline } from './timeline';
import { categoryColors, download, Empty, errorMessage, IconButton, Overflow, ReviewSkeleton, useDetailsDismiss, VideoDownload } from './ui';

const compactQuery = '(max-width: 480px)';
function watchCompact(notify: () => void) {
  const media = matchMedia(compactQuery);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}
const isCompact = () => matchMedia(compactQuery).matches;

export function ReviewLoader({ issueKey, initial, onProject }: { issueKey?: string; initial?: Promise<Review>; onProject: () => void }) {
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setError('');
    const pending = attempt === 0 && initial ? initial : api.getReview(issueKey);
    void pending.then((result) => {
      if (!cancelled) setReview(result);
    }).catch((failure) => { if (!cancelled) setError(errorMessage(failure)); });
    return () => { cancelled = true; };
  }, [issueKey, initial, attempt]);

  if (error) return <main className="review-page"><Empty title="Couldn’t load the review">
    <p role="alert">{error}</p><button className="button" onClick={() => setAttempt((value) => value + 1)}>Reload review</button>
  </Empty></main>;
  if (!review) return <ReviewSkeleton />;
  return <ReviewPage key={review.issueKey} initial={review} onProject={onProject} />;
}

const formats = [
  { label: 'Premiere marker CSV', extension: 'premiere.csv', type: 'text/csv', export: exportPremiereCsv },
  { label: 'DaVinci Resolve EDL', extension: 'edl', type: 'text/plain', export: exportResolveEdl },
  { label: 'Review CSV', extension: 'csv', type: 'text/csv', export: exportReviewCsv },
  { label: 'Markdown fix list', extension: 'md', type: 'text/markdown', export: exportFixList },
];

function exportMarkers(format: typeof formats[number], version: Version, notes: Note[], title: string, oneHourStart = false) {
  const startFrame = oneHourStart ? parseTimecode(version.dropFrame ? '01:00:00;00' : '01:00:00:00', version.fps) : 0;
  const content = format.export(notes, { fps: version.fps, dropFrame: version.dropFrame, title, startFrame });
  download(`framemark-${version.id}.${format.extension}`, new Blob([content], { type: `${format.type};charset=utf-8` }));
}

function ExportMenu({ version, notes, title }: { version?: Version; notes: Note[]; title: string }) {
  const { details, close } = useDetailsDismiss(false);
  const [oneHourStart, setOneHourStart] = useState(false);
  if (!version) return null;
  const zeroLabel = version.dropFrame ? '00:00:00;00' : '00:00:00:00';
  const oneHourLabel = version.dropFrame ? '01:00:00;00' : '01:00:00:00';
  return <details className="export-menu" {...details}>
    <summary className="button"><Download size={16} /> Export markers <ChevronDown size={13} /></summary>
    <div className="export-options">
      <label className="export-offset">Start TC
        <select aria-label="Export start timecode" value={oneHourStart ? '1h' : '0'} onChange={(event) => setOneHourStart(event.target.value === '1h')}>
          <option value="0">{zeroLabel}</option>
          <option value="1h">{oneHourLabel}</option>
        </select>
      </label>
      {formats.map((format) => <button type="button" key={format.extension} onClick={() => {
        exportMarkers(format, version, notes, title, oneHourStart);
        close();
      }}>{format.label}</button>)}
    </div>
  </details>;
}

type CutDraft = { name: string; ref: string; media: Media; durationMs: number; width: number; height: number; measuredFps?: number; detectedFps?: FrameRate; contentSha256: string; kind: 'local' | 'attachment'; captionsVtt?: string };

function ReviewPage({ initial, onProject }: { initial: Review; onProject: () => void }) {
  const compact = useSyncExternalStore(watchCompact, isCompact);
  const [review, setReview] = useState(initial);
  const [activeId, setActiveId] = useState(initial.versions.at(-1)?.id);
  const [mode, setMode] = useState<CompareMode>('none');
  const [sources, setSources] = useState<Record<string, Media>>({});
  const [localDraft, setLocalDraft] = useState<CutDraft>();
  const [localFps, setLocalFps] = useState<FrameRate>();
  const [localDropFrame, setLocalDropFrame] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<AttachmentProgress>();
  const [savingNote, setSavingNote] = useState(false);
  const [checking, setChecking] = useState(false);
  const [readyUrl, setReadyUrl] = useState<string>();
  const [compareFrom, setCompareFrom] = useState<string>();
  const [jump, setJump] = useState<{ noteId: string; frame: number }>();
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const [triageOpen, setTriageOpen] = useState(false);
  const [approvalFile, setApprovalFile] = useState<{ filename: string; url: string }>();
  const mediaPanel = useRef<HTMLDivElement>(null);
  const uploads = useRef<HTMLDetailsElement>(null);
  const dragDepth = useRef(0);
  const urls = useRef(new Set<string>());
  const attachmentRequest = useRef<AbortController>();
  const mounted = useRef(true);
  const comparable = review.versions.filter((item) => item.sourceKind !== 'local' || sources[item.id]);
  const activeIndex = comparable.findIndex((item) => item.id === activeId);
  const pairStart = Math.max(0, Math.min(activeIndex, comparable.length - 2));
  const compareSource = comparable.find((cut) => cut.id === compareFrom);
  const latest = review.versions.at(-1);
  const pair = compareSource && latest && compareSource !== latest ? [compareSource, latest] : comparable.slice(pairStart, pairStart + 2);
  const compareLabel = pair[0]?.id === 'cut-v1' && pair[1]?.id === 'cut-v2' ? 'Compare v1 / v2' : 'Compare cuts';
  const comparing = mode !== 'none' && pair.length === 2;
  const version = comparing ? pair[0] : review.versions.find((item) => item.id === activeId);
  const second = comparing ? pair[1] : undefined;
  const primaryMedia = useMedia(version, sources, review.issueKey, review.attachments);
  const secondaryMedia = useMedia(second, sources, review.issueKey, review.attachments);
  const notes = useMemo(() => review.notes.filter((note) => note.versionId === version?.id)
    .sort((a, b) => a.frame - b.frame), [review.notes, version?.id]);
  const open = notes.filter(needsWork).length;
  const gate = review.approval;
  const latestIdentity = latest && cutIdentity(latest);
  const watchingLatest = !comparing && latest && version?.id === latest.id && !!readyUrl && readyUrl === primaryMedia.media?.url;
  const busy = importing || savingNote || checking;
  const unavailableCuts = useMemo(() => new Set(review.versions.filter((cut) => cut.sourceKind === 'attachment' &&
    !review.attachments?.some(({ id }) => id === cut.ref)).map(({ id }) => id)), [review.versions, review.attachments]);
  const triage = useMemo(() => {
    const parents = new Set(review.notes.map((note) => note.parentNoteId));
    const rechecks = new Set(gate.blockers.filter(({ reason }) => reason !== 'open').map(({ noteId }) => noteId));
    return review.notes.flatMap((note): TriageItem[] => {
      if (!latest || note.versionId === latest.id || parents.has(note.id) || (!needsWork(note) && !rechecks.has(note.id))) return [];
      const source = review.versions.find(({ id }) => id === note.versionId);
      return source ? [{ note, source, recheck: rechecks.has(note.id) }] : [];
    }).sort((a, b) => a.note.priority.localeCompare(b.note.priority) || a.note.frame - b.note.frame);
  }, [review.notes, review.versions, gate.blockers, latest]);
  const loadTriageMedia: LoadMedia = useCallback(async (cut, signal, report) => {
    const opened = sources[cut.id];
    if (opened) return { media: opened };
    if (cut.sourceKind === 'bundled') return { media: bundledMedia(cut) };
    if (cut.sourceKind === 'local') throw new Error('Open the local video for this cut to compare its frames.');
    const file = review.attachments?.find(({ id }) => id === cut.ref);
    if (!file) throw new Error('This Jira attachment is unavailable.');
    const blob = await api.attachment(review.issueKey, file, signal, report);
    const url = URL.createObjectURL(blob);
    return { media: { url, blob }, release: () => URL.revokeObjectURL(url) };
  }, [sources, review.attachments, review.issueKey]);
  const nextAttachment = review.attachments?.find((file) => file.playable && review.versions.some((cut) =>
    cut.id !== version?.id && cut.id !== second?.id && !sources[cut.id] && cut.sourceKind === 'attachment' && cut.ref === file.id));

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      attachmentRequest.current?.abort();
      urls.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);
  useEffect(() => {
    if (!nextAttachment || (version && !readyUrl)) return;
    const request = new AbortController();
    void api.prefetchAttachment(review.issueKey, nextAttachment, request.signal).catch(() => {});
    return () => request.abort();
  }, [nextAttachment, readyUrl, review.issueKey, version?.id]);

  function release(url: string) { urls.current.delete(url); URL.revokeObjectURL(url); }

  function updateReview(updated: Review) {
    const available = new Set(updated.attachments?.map(({ id }) => id));
    const removed = review.versions.filter((cut) => sources[cut.id] && cut.sourceKind === 'attachment' && !available.has(cut.ref));
    if (removed.length) {
      const remaining = { ...sources };
      for (const { id } of removed) {
        release(remaining[id]!.url);
        delete remaining[id];
      }
      setSources(remaining);
    }
    if (localDraft?.kind === 'attachment' && !available.has(localDraft.ref)) {
      release(localDraft.media.url);
      setLocalDraft(undefined);
    }
    setReview(updated);
  }

  async function stageLocal(file: File | undefined) {
    if (file) await stageCut(file.name, undefined, 'local', async () => file);
  }

  async function stageAttachment(file: VideoAttachment | undefined) {
    if (file) await stageCut(file.name, file.id, 'attachment', (signal, report) =>
      api.attachment(review.issueKey, file, signal, report));
  }

  async function stageCut(name: string, ref: string | undefined, kind: CutDraft['kind'],
    read: (signal: AbortSignal, report: ReportProgress) => Promise<Blob>) {
    if (busy || attachmentRequest.current) return;
    if (localDraft) { release(localDraft.media.url); setLocalDraft(undefined); }
    uploads.current?.removeAttribute('open');
    setError('');
    setImporting(true);
    const request = new AbortController();
    attachmentRequest.current = request;
    let url: string | undefined;
    try {
      const [blob, { readLocalDuration, fingerprint, inspectMp4 }] = await Promise.all([
        read(request.signal, setImportProgress), import('./revision-media'),
      ]);
      setImportProgress(undefined);
      request.signal.throwIfAborted();
      url = URL.createObjectURL(blob);
      urls.current.add(url);
      const header = /\.(mp4|mov|m4v)$/i.test(name) || /video\/(mp4|quicktime)/i.test(blob.type) ? await inspectMp4(blob) : undefined;
      if (header?.variable) throw new Error('This video uses a variable frame rate (VFR). Export an H.264 MP4 with a constant frame rate.');
      if (header?.codec && ['hvc1', 'hev1', 'dvhe', 'dvh1'].includes(header.codec) &&
        !document.createElement('video').canPlayType(`video/mp4; codecs="${header.codec}"`)) {
        throw new Error('This browser cannot play HEVC video. Export an H.264 MP4 with a constant frame rate.');
      }
      const [playback, hash] = await Promise.all([readLocalDuration(url, request.signal), fingerprint(blob)]);
      const identity = ref ?? hash;
      const matching = [...review.versions].reverse().find((cut) => cut.sourceKind === kind && cut.ref === identity);
      if (mounted.current) {
        setLocalFps(header?.fps ?? matching?.fps);
        setLocalDropFrame(matching?.dropFrame ?? false);
        setLocalDraft({ name, ref: identity, media: { url, blob }, ...playback, kind, contentSha256: hash.slice(7),
          durationMs: header?.durationMs && Math.abs(header.durationMs - playback.durationMs) < 50 ? header.durationMs : playback.durationMs,
          width: header?.width ?? playback.width, height: header?.height ?? playback.height, detectedFps: header?.fps,
          measuredFps: header?.measuredFps, captionsVtt: matching?.captionsVtt });
      }
    } catch (failure) {
      if (url) release(url);
      if (mounted.current) setError(errorMessage(failure));
    } finally {
      request.abort();
      attachmentRequest.current = undefined;
      if (mounted.current) { setImportProgress(undefined); setImporting(false); }
    }
  }

  async function selectCaptions(file: File | undefined) {
    if (!file || !localDraft) return;
    setError('');
    try {
      if (file.size > 24_000) throw new Error('Choose a WebVTT file under 24 KB.');
      const captionsVtt = await file.text();
      if (parseVtt(captionsVtt).errors.length) throw new Error('The WebVTT file contains invalid caption blocks.');
      setLocalDraft((draft) => draft === localDraft ? { ...draft, captionsVtt } : draft);
    } catch (failure) { setError(errorMessage(failure)); }
  }

  async function analyze(previous: Version, next: Version, nextMedia: Media, signal: AbortSignal): Promise<Comparison | undefined> {
    let temporaryUrl: string | undefined;
    try {
      let previousMedia = sources[previous.id] ?? (previous.sourceKind === 'bundled' ? bundledMedia(previous) : undefined);
      if (!previousMedia && previous.sourceKind === 'attachment') {
        const file = review.attachments?.find((item) => item.id === previous.ref);
        if (file) {
          const blob = await api.attachment(review.issueKey, file, signal);
          temporaryUrl = URL.createObjectURL(blob);
          previousMedia = { url: temporaryUrl, blob };
        }
      }
      if (!previousMedia) return;
      const { sampleCut } = await import('./revision-media');
      const [before, after] = await Promise.all([sampleCut(previousMedia, previous, signal), sampleCut(nextMedia, next, signal)]);
      return { previousId: previous.id, before, after };
    } catch { return undefined; }
    finally { if (temporaryUrl) URL.revokeObjectURL(temporaryUrl); }
  }

  async function refreshGate() {
    try {
      const approval = await api.approve(review.issueKey);
      if (mounted.current) setReview((item) => ({ ...item, approval }));
    } catch (failure) { if (mounted.current) setError(errorMessage(failure)); }
  }

  async function addLocal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!localDraft || !localFps || busy) return;
    const request = new AbortController();
    attachmentRequest.current = request;
    setImporting(true);
    setError('');
    try {
      const existing = [...review.versions].reverse().find((item) => item.sourceKind === localDraft.kind && item.ref === localDraft.ref
        && item.captionsVtt === localDraft.captionsVtt);
      const next: Version = {
        id: crypto.randomUUID(), assetId: review.id, label: localDraft.name, sourceKind: localDraft.kind,
        ref: localDraft.ref, fps: localFps, durationMs: localDraft.durationMs, dropFrame: (localFps === 29.97 || localFps === 59.94) && localDropFrame,
        captionsVtt: localDraft.captionsVtt, width: localDraft.width, height: localDraft.height,
        contentSha256: localDraft.kind === 'attachment' ? localDraft.contentSha256 : undefined,
      };
      const comparison = !existing && latest ? await analyze(latest, next, localDraft.media,
        AbortSignal.any([request.signal, AbortSignal.timeout(12_000)])) : undefined;
      request.signal.throwIfAborted();
      const added = existing && (existing.sourceKind !== 'attachment' || existing.contentSha256) ? existing :
        await api.addVersion(review.issueKey, next, comparison);
      if (!mounted.current) return;
      if (sources[added.id]) release(sources[added.id]!.url);
      setSources((values) => ({ ...values, [added.id]: localDraft.media }));
      setReview((value) => ({ ...value,
        versions: existing ? value.versions.map((cut) => cut.id === added.id ? added : cut) : [...value.versions, added],
      }));
      setMode('none');
      setActiveId(added.id);
      setJump(undefined);
      setLocalDraft(undefined);
      setApprovalFile(undefined);
      setAnnouncement('Cut ready for review.');
      await refreshGate();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { attachmentRequest.current = undefined; if (mounted.current) setImporting(false); }
  }

  async function checkReady() {
    setError('');
    setChecking(true);
    try {
      updateReview(await api.getReview(review.issueKey));
      primaryMedia.retry?.();
      secondaryMedia.retry?.();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setChecking(false); }
  }

  function openCut(id: string) {
    setMode('none'); setCompareFrom(undefined); setActiveId(id); setJump(undefined); setAnnouncement(''); setError('');
  }

  function reviewBlocker(note: ReviewNote) {
    openCut(note.versionId);
    setJump({ noteId: note.id, frame: note.frame });
    requestAnimationFrame(() => mediaPanel.current?.querySelector<HTMLElement>('.media-panel')?.scrollIntoView({ block: 'nearest' }));
  }

  async function perform(run: () => Promise<void>) {
    if (busy) return;
    setError(''); setAnnouncement(''); setChecking(true);
    try { await run(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setChecking(false); }
  }

  function resolveTriage(item: TriageItem, result: CompareResult, frame?: number) {
    if (!latest || (item.recheck && !latestIdentity)) return;
    void perform(async () => {
      if (item.recheck) {
        const { note, ...approval } = await api.verifyP0(review.issueKey, latest.id, latestIdentity!, item.note.id, frame);
        setReview((value) => ({ ...value, approval,
          notes: value.notes.map((previous) => previous.id === note.id ? { ...previous, history: note.history } : previous) }));
      } else {
        const notes = await api.resolveNote(review.issueKey, item.note.id, latest.id, result, frame);
        setReview((value) => ({ ...value, notes }));
        if (item.note.priority === 'P0') await refreshGate();
      }
      if (result === 'carried') setAnnouncement(`Carried ${item.note.subtaskKey ?? 'note'} to ${latest.label}.`);
    });
  }

  function manualTriage(item: TriageItem) {
    if (!latest) return;
    setTriageOpen(false);
    if (item.recheck && comparable.includes(latest)) {
      openCut(latest.id);
      setJump({ noteId: item.note.id, frame: msToFrame(Math.min(item.note.tInMs, latest.durationMs - 0.001), latest.fps) });
    } else {
      setCompareFrom(item.source.id); setActiveId(item.source.id); setMode('side'); setJump(undefined);
    }
  }

  function transition(item: GateSetup['transitions'][number]) {
    if (!latest || !latestIdentity) return;
    void perform(async () => {
      if (item.screen) { await api.openIssue(review); return; }
      const updated = await api.transition(review.issueKey, latest.id, latestIdentity, item.id);
      updateReview(updated);
      setAnnouncement(updated.status ? `Jira status changed to ${updated.status}.` : `Jira ran ${item.name}.`);
    });
  }

  const triageDrawer = latest && <TriageDrawer open={triageOpen} compact={compact} items={triage} target={latest}
    load={loadTriageMedia} unavailable={unavailableCuts} busy={busy} close={() => setTriageOpen(false)}
    resolve={resolveTriage} manual={manualTriage} />;

  return <main className={`review-page ${dragging ? 'dragging' : ''}`}
    onDragEnter={(event) => { if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault(); dragDepth.current++; setDragging(true);
    } }}
    onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
    onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }}
    onDrop={(event) => { event.preventDefault(); dragDepth.current = 0; setDragging(false); void stageLocal(event.dataTransfer.files[0]); }}>
    <div className="review-heading">
      <div className="breadcrumbs">{standalone && <><button onClick={onProject}><ArrowLeft size={14} /> Project reviews</button><span>/</span></>}
        <span><Film size={13} /> {review.issueKey}</span></div>
      <div className="heading-row">
        <div><h1>{review.title}</h1>
          <p className="asset-facts"><span>{review.versions.length} {review.versions.length === 1 ? 'cut' : 'cuts'}</span>
            <i /><span>{open} open {open === 1 ? 'note' : 'notes'}{version ? ` on ${version.label}` : ''}
              {(() => {
                const rechecks = review.approval.blockers.filter((b) => b.reason !== 'open').length;
                return rechecks ? ` · ${rechecks} P0 ${rechecks === 1 ? 'needs' : 'need'} re-check` : '';
              })()}</span></p>
        </div>
        <div className="heading-actions">
          <button className="button" disabled={busy} onClick={() => { if (uploads.current) uploads.current.open = !uploads.current.open; }}>
            <Upload size={16} /> Add cut
          </button>
          <ExportMenu version={version} notes={notes} title={review.title} />
        </div>
        <Overflow label="Review actions" className="review-overflow">
          {(close) => <>
            <button type="button" disabled={busy} onClick={() => { close(); if (uploads.current) uploads.current.open = true; }}>
              <Upload size={16} /> Add cut</button>
            {version && formats.map((format) => <button type="button" key={format.extension} onClick={() => {
              exportMarkers(format, version, notes, review.title);
              close();
            }}><Download size={15} /> {format.label}</button>)}
          </>}
        </Overflow>
      </div>
    </div>
    <input ref={input} type="file" accept="video/*,.mp4,.webm,.mov,.m4v" hidden onChange={(event) => {
      void stageLocal(event.target.files?.[0]); event.target.value = '';
    }} />
    {error && <p className="notice error" role="alert">{error}</p>}
    {announcement && <p className="notice success" role="status"><Check size={16} /> {announcement}</p>}
    {compact && triageDrawer}
    {latest && <DecisionView review={review} latest={latest} busy={busy} playingLatest={!!watchingLatest}
      attached={!!approvalFile} triageCount={triage.length} triageHasBlockers={triage.some(({ note }) => note.priority === 'P0')}
      onTriage={() => setTriageOpen(true)} onNote={reviewBlocker}
      onLatest={() => openCut(latest.id)} onRefresh={() => void checkReady()} onTransition={transition}
      onNextCut={() => void perform(async () => {
        const updated = await api.loadNextDemoCut(review.issueKey, latest.id === 'cut-v1' ? 'cut-v2' : 'cut-v3');
        updateReview(updated);
        openCut(updated.versions.at(-1)!.id);
        setTriageOpen(true);
        setApprovalFile(undefined);
      })}
      onSign={(roleId) => void perform(async () => {
        if (!watchingLatest || !latestIdentity) return;
        const approval = await api.signOff(review.issueKey, latest.id, latestIdentity, roleId);
        setReview((item) => ({ ...item, approval }));
      })}
      onEdit={async (roles) => { updateReview(await api.editRoles(review.issueKey, roles)); }}
      onAttach={() => void perform(async () => {
        if (!latestIdentity) return;
        const file = await api.attachApprovalRecord(review.issueKey, latest.id, latestIdentity);
        setApprovalFile(file);
        setAnnouncement(standalone ? 'Approval record ready.' : 'Approval record attached to Jira.');
      })} />}
    {approvalFile && review.approval.allowed && <p><a className="text-button" href={approvalFile.url} download={approvalFile.filename}>
      {approvalFile.filename}</a></p>}
    <details className="import-panel" ref={uploads}>
      <summary className="sr-only">Choose a video</summary>
      <div className="action-row">
        {!!review.attachments?.length && <select className="button" aria-label="Add Jira attachment" value="" disabled={busy}
          onChange={(event) => void stageAttachment(review.attachments?.find((file) => file.id === event.target.value))}>
          <option value="">Add Jira attachment</option>
          {review.attachments.map((file) => <option key={file.id} value={file.id} disabled={!file.playable}>
            {file.name}{file.playable ? '' : ' (unavailable or over 50 MiB)'}</option>)}
        </select>}
        <button className="button" disabled={busy} onClick={() => input.current?.click()}><Upload size={16} /> Open local video</button>
        {!standalone && <button className="text-button" type="button" disabled={busy} onClick={() => void checkReady()}>Refresh Jira attachments</button>}
      </div>
      <p>Attach a video in Jira to share it with reviewers. Local videos require each reviewer to open a matching copy.</p>
    </details>
    {importing && !localDraft && (importProgress ? <VideoDownload progress={importProgress} label="Downloading Jira attachment" />
      : <p className="notice" role="status">Reading video…</p>)}
    {localDraft && <form className="local-form" onSubmit={(event) => void addLocal(event)}>
      <strong>{localDraft.name}</strong>
      <span>{localDraft.width} × {localDraft.height} · {(localDraft.durationMs / 1000).toFixed(2)} s
        {localDraft.detectedFps && ` · ${localDraft.detectedFps} fps detected`}</span>
      <details open={localDraft.detectedFps ? undefined : true}>
        <summary>Advanced</summary>
        {!localDraft.detectedFps && <p>{localDraft.measuredFps ?
          `Measured ${localDraft.measuredFps.toFixed(3)} fps. Choose the export rate for timecodes.` :
          'Frame rate could not be detected. Choose the export rate for timecodes.'}</p>}
        <label>Frame rate <select value={localFps ?? ''} onChange={(event) => setLocalFps(Number(event.target.value) as FrameRate)} disabled={importing} required>
          <option value="" disabled>Choose fps</option>
          {FRAME_RATES.map((rate) => <option key={rate}>{rate}</option>)}
        </select></label>
        {(localFps === 29.97 || localFps === 59.94) && <label><input type="checkbox" checked={localDropFrame} disabled={importing}
          onChange={(event) => setLocalDropFrame(event.target.checked)} /> Drop-frame labels</label>}
      </details>
      <label>Captions (.vtt, optional) <input type="file" accept=".vtt,text/vtt" disabled={busy}
        onChange={(event) => void selectCaptions(event.target.files?.[0])} /></label>
      {localDraft.captionsVtt && <span>Caption track ready</span>}
      <button className="button primary" disabled={busy || !localFps}>
        {importing ? 'Adding cut…' : localDraft.kind === 'local' ? 'Add local cut' : 'Add attachment cut'}
      </button>
      <IconButton label="Cancel video" disabled={busy} onClick={() => { release(localDraft.media.url); setLocalDraft(undefined); }}><X size={16} /></IconButton>
    </form>}
    {!compact && triageDrawer}
    <div className="cut-navigation">
      <div className="cut-tabs" aria-label="Review cuts">
        {review.versions.map((item) => <button type="button" key={item.id} className={version?.id === item.id && !comparing ? 'active' : ''}
          aria-pressed={version?.id === item.id && !comparing} disabled={busy}
          onClick={() => openCut(item.id)}>{item.label}</button>)}
        {pair.length === 2 && <button type="button" className={comparing ? 'active compare-tab' : 'compare-tab'}
          aria-pressed={comparing} disabled={busy}
          onClick={() => { setMode(comparing ? 'none' : 'wipe'); setError(''); setAnnouncement(''); }}>
          <GitCompareArrows size={16} /> {compareLabel}
        </button>}
      </div>
    </div>
    {watchingLatest && jump && triage.some(({ note, recheck }) => note.id === jump.noteId && recheck) &&
      <button className="button" onClick={() => {
        const item = triage.find(({ note }) => note.id === jump.noteId)!;
        resolveTriage(item, 'fixed', jump.frame); setJump(undefined);
      }}>Verify P0 is resolved</button>}
    <div ref={mediaPanel}>
    {primaryMedia.progress && <VideoDownload progress={primaryMedia.progress} label="Downloading Jira video" />}
    {secondaryMedia.progress && <VideoDownload progress={secondaryMedia.progress} label="Downloading comparison video" />}
    {primaryMedia.media && secondaryMedia.retry && <div className="action-row">
      <button className="button" onClick={secondaryMedia.retry}>Retry comparison video</button>
    </div>}
    {version && primaryMedia.media
      ? <ReviewSession key={`${version.id}:${primaryMedia.media.url}`} review={review} version={version} second={second}
        media={primaryMedia.media} secondMedia={secondaryMedia.media} secondError={secondaryMedia.error}
        notes={notes} mode={mode} setMode={setMode} onBusy={setSavingNote} onReady={setReadyUrl} jump={jump}
        replaceNotes={async (newNotes, affectsGate) => {
          setReview((item) => ({ ...item, notes: newNotes }));
          if (affectsGate) await refreshGate();
        }}
        addNote={async (note) => {
          setReview((item) => ({ ...item, notes: [...item.notes.filter((old) => old.id !== note.id), note] }));
          if (note.priority === 'P0') await refreshGate();
        }} />
      : primaryMedia.loading ? <div className="cut-skeleton" role="status"><span className="sr-only">Loading cut</span></div>
      : <Empty title={primaryMedia.error ? 'Couldn’t open this cut' : 'Add a cut to start reviewing'}>
        <p role={primaryMedia.error ? 'alert' : undefined}>{primaryMedia.error ?? 'Choose a Jira attachment or open a local video.'}</p>
        {primaryMedia.retry && <button className="button" onClick={primaryMedia.retry}>Retry Jira video</button>}
        <button className="button" onClick={() => input.current?.click()}><Upload size={16} /> Open local video</button>
      </Empty>}
    </div>
    {dragging && <div className="drop-overlay"><Upload size={32} /><strong>Drop a video to open a local cut</strong></div>}
  </main>;
}

interface SessionProps {
  review: Review;
  version: Version;
  second?: Version;
  media: Media;
  secondMedia?: Media;
  secondError?: string;
  notes: ReviewNote[];
  mode: CompareMode;
  setMode: (mode: CompareMode) => void;
  onBusy: (busy: boolean) => void;
  onReady: (url: string | undefined) => void;
  jump?: { noteId: string; frame: number };
  replaceNotes: (notes: ReviewNote[], affectsGate: boolean) => Promise<void>;
  addNote: (note: ReviewNote) => Promise<void>;
}

const emptyComposer: Composer = { body: '', priority: 'P2', category: 'edit', range: '', trackInJira: false };
const emptyCues: NonNullable<ReturnType<typeof useCaptions>>['cues'] = [];
const emptySilences: NonNullable<NonNullable<ReturnType<typeof useWaveform>>['data']>['silence'] = [];

function ReviewSession({ review, version, second, media, secondMedia, secondError, notes, mode, setMode, onBusy,
  onReady, jump, replaceNotes, addNote }: SessionProps) {
  const transport = useTransport(version, !!second);
  const captions = useCaptions(media.captions, version.captionsVtt);
  const secondCaptions = useCaptions(secondMedia?.captions, second?.captionsVtt);
  const waveform = useWaveform(transport.ready ? media.url : undefined, media.blob);
  const issues = useMemo(() => checkCaptions(captions?.cues ?? [], {
    ...(version.sourceKind === 'bundled' && version.ref.startsWith('coverline-desk-')
      ? { maxCps: 20, legalSupers: captions?.cues.length ? [{ text: 'Beta', minDurationMs: 3_000 }] : [] }
      : { legalSupers: captions?.cues.length && version.sourceKind === 'bundled' ? [{ text: 'Terms apply', minDurationMs: 2_000 }] : [] }),
  }), [captions, version.ref, version.sourceKind]);
  const [tool, setTool] = useState<Tool>('select');
  const [draft, setDraft] = useState<{ shape: Shape; frame: number }>();
  const [selectedId, setSelectedId] = useState<string>();
  const [composer, setComposer] = useState<Composer>(emptyComposer);
  const [inPoint, setInPoint] = useState<number>();
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [conflictId, setConflictId] = useState<string>();
  const conflicts = useMemo(() => {
    const parents = new Set(review.notes.map(({ parentNoteId }) => parentNoteId));
    return detectNoteConflicts(notes.filter(({ id }) => !parents.has(id)));
  }, [notes, review.notes]);
  const conflict = conflicts.find(({ noteIds }) => conflictId && noteIds.includes(conflictId));
  const conflictIds = useMemo(() => new Set(conflicts.flatMap(({ noteIds }) => noteIds)), [conflicts]);
  const [busy, setBusy] = useState(false);
  const requestId = useRef<string>();
  useEffect(() => {
    onReady(transport.ready ? media.url : undefined);
    return () => onReady(undefined);
  }, [media.url, onReady, transport.ready]);
  useEffect(() => {
    if (jump && transport.ready) { setSelectedId(jump.noteId); seek(jump.frame); }
  }, [jump, transport.ready]);

  function seek(frame: number) { transport.setPlayback(0); transport.seek(frame); }
  function selectNote(note: Note) { setSelectedId(note.id); seek(note.frame); }
  function startBusy() { setBusy(true); onBusy(true); setError(''); setFeedback(''); }
  function endBusy() { setBusy(false); onBusy(false); }

  async function saveEvidence(input: ReturnType<typeof noteInputSchema.parse>, id: string, tracked: boolean) {
    seek(input.frame);
    const noteBytes = new TextEncoder().encode(JSON.stringify(input)).length;
    const snapshotBytes = Math.min(340_000, Math.floor((480_000 - noteBytes) * 0.75));
    const shape = input.shape;
    const overlay = shape ? { draw: (context: CanvasRenderingContext2D, scale: number) =>
      drawShape(context, shape, categoryColors[input.category], 1, scale) } : undefined;
    const snapshot = tracked ? await blobDataUrl(await captureFrame(transport.primary.current, snapshotBytes, overlay)) : undefined;
    const saved = await api.createNote(input, id, snapshot, tracked);
    if (saved.tracking === 'comment') setFeedback('Jira sub-tasks are unavailable. Added a comment and the frame PNG to the parent work item.');
    await addNote(saved);
    return saved;
  }

  async function retryEvidence(note: ReviewNote) {
    if (busy || !transport.ready) return;
    startBusy();
    try {
      await saveEvidence(noteInputSchema.parse(note), note.id, true);
      if (requestId.current === note.id) requestId.current = undefined;
    } catch (failure) { setError(errorMessage(failure)); }
    finally { endBusy(); }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !transport.ready) return;
    startBusy();
    try {
      const current = draft?.frame ?? inPoint ?? transport.frameStore.getSnapshot();
      const start = frameToMs(current, version.fps);
      let end = start;
      if (composer.range.trim()) {
        if ((composer.range.includes(';')) !== !!version.dropFrame) throw new Error('Use the cut’s SMPTE timecode format for the out time.');
        end = frameToMs(parseTimecode(composer.range.trim(), version.fps), version.fps);
        if (end < start || end > version.durationMs + 0.01) throw new Error('Choose an out time between the note frame and the end of the cut.');
      }
      const shape = draft?.shape ?? null;
      const input = noteInputSchema.parse({
        body: composer.body, priority: composer.priority, category: composer.category,
        issueKey: review.issueKey, versionId: version.id, tInMs: start, tOutMs: Math.min(end, version.durationMs),
        frame: current, region: shape ? shapeRegion(shape) : null, shape,
      });
      const tracked = input.priority === 'P0' || input.priority === 'P1' || composer.trackInJira;
      requestId.current ??= crypto.randomUUID();
      const created = await saveEvidence(input, requestId.current, tracked);
      setSelectedId(created.id);
      requestId.current = undefined;
      setDraft(undefined);
      setInPoint(undefined);
      setTool('select');
      setComposer((value) => ({ ...value, body: '', range: '', trackInJira: false }));
    } catch (failure) { setError(errorMessage(failure)); }
    finally { endBusy(); }
  }

  async function resolve(note: Note, result: CompareResult, timecode?: string) {
    if (!second || busy) return;
    startBusy();
    try {
      if ((transport.secondary.current?.readyState ?? 0) < 2) throw new Error('Wait for the comparison cut to load.');
      if (timecode !== undefined && timecode.includes(';') !== !!second.dropFrame) {
        throw new Error('Use the comparison cut’s SMPTE timecode format.');
      }
      const frame = timecode === undefined ? undefined : parseTimecode(timecode, second.fps);
      await replaceNotes(await api.resolveNote(review.issueKey, note.id, second.id, result, frame), note.priority === 'P0');
    }
    catch (failure) { setError(errorMessage(failure)); }
    finally { endBusy(); }
  }
  async function markFixed(note: Note) {
    if (busy || !transport.ready) return;
    startBusy();
    try { await addNote(await api.markFixed(review.issueKey, note.id)); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { endBusy(); }
  }

  function showConflict(note: Note) { selectNote(note); setConflictId(note.id); }

  return <><div className="review-grid">
    <section className="media-panel" aria-label="Video and timeline">
      <Player version={version} second={second} media={media} secondMedia={secondMedia} secondError={secondError}
        transport={transport} captions={captions?.cues ?? emptyCues} secondCaptions={secondCaptions?.cues ?? emptyCues}
        notes={notes} selectedId={selectedId} tool={tool} draft={draft}
        category={composer.category} mode={mode} setMode={setMode} setTool={setTool}
        onDraw={(shape) => { setDraft({ shape, frame: transport.frameStore.getSnapshot() }); setSelectedId(undefined); }}
        clearDraft={() => setDraft(undefined)} busy={busy}
        markIn={() => { if (!second && !draft) { transport.setPlayback(0); setInPoint(transport.frameStore.getSnapshot()); } }}
        markOut={() => {
          if (!second) {
            transport.setPlayback(0);
            const frame = transport.frameStore.getSnapshot();
            setComposer((value) => ({ ...value, range: formatTimecode(frame, version.fps, version.dropFrame) }));
          }
        }} />
      <Timeline version={version} frameStore={transport.frameStore} maxFrame={transport.maxFrame} notes={notes}
        selectedId={selectedId} captions={captions?.cues ?? emptyCues} issues={issues} waveform={waveform?.data}
        waveError={waveform?.error} disabled={busy} seek={seek} selectNote={selectNote}
        conflictIds={conflictIds} openConflict={showConflict} />
      <div className="media-footer">
        <span><kbd>Space</kbd> Play/pause</span>
        <span><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> Shuttle</span>
        <span><kbd>←</kbd><kbd>→</kbd> Step frames</span>
        <span><kbd>I</kbd><kbd>O</kbd> Set note range</span>
      </div>
    </section>
    <NotesPanel version={version} second={second} notes={notes} allNotes={review.notes} cuts={review.versions} selectedId={selectedId}
      frameStore={transport.frameStore} draftFrame={draft?.frame}
      composer={composer} setComposer={setComposer} inPoint={inPoint} clearIn={() => setInPoint(undefined)} tool={tool} hasDraft={!!draft} busy={busy} ready={transport.ready}
      issues={issues} captionError={captions?.error} waveError={waveform?.error}
      checksLoading={!waveform || (!!(media.captions || version.captionsVtt) && !captions)} silences={waveform?.data?.silence ?? emptySilences}
      conflictIds={conflictIds} openConflict={showConflict} feedback={feedback} retryEvidence={(note) => void retryEvidence(note)}
      error={error} seek={seek} selectNote={selectNote} create={(event) => void create(event)} resolve={resolve} markFixed={(note) => void markFixed(note)} />
  </div>
    {conflict && <ConflictDrawer key={conflict.noteIds.join(':')} conflict={conflict} notes={notes} cut={version} media={media}
      issueKey={review.issueKey} close={() => setConflictId(undefined)} save={async (keep, close, rationale) => {
        await replaceNotes(await api.recordConflict(review.issueKey, keep, close, rationale), notes.some((note) => note.id === close && note.priority === 'P0'));
      }} />}
  </>;
}
