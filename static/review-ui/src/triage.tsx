import { useEffect, useMemo, useRef, useState } from 'react';
import { formatTimecode, frameToMs } from '@framemark/core';
import type { NoteConflict, Version } from '@framemark/core';
import { api } from './api';
import type { ReviewNote } from './api';
import type { AttachmentProgress, ReportProgress } from './attachment-cache';
import type { Media } from './media';
import type { TriageMatch, startTriageScan } from './revision-media';
import { errorMessage, VideoDownload } from './ui';

export type TriageItem = { note: ReviewNote; source: Version; recheck: boolean };
export type LoadMedia = (cut: Version, signal: AbortSignal, report?: ReportProgress) => Promise<{ media: Media; release?: () => void }>;

export function TriageDrawer({ open, compact, items, target, load, unavailable, busy, close, resolve, manual }: {
  open: boolean; compact: boolean; items: TriageItem[]; target: Version; load: LoadMedia; unavailable: ReadonlySet<string>; busy: boolean;
  close: () => void; resolve: (item: TriageItem, result: 'fixed' | 'carried', frame?: number) => void;
  manual: (item: TriageItem) => void;
}) {
  const cache = useRef(new Map<string, TriageMatch>());
  const [matches, setMatches] = useState(new Map<string, TriageMatch>());
  const [errors, setErrors] = useState(new Map<string, string>());
  const [attempt, setAttempt] = useState(0);
  const [download, setDownload] = useState<{ cut: Version; progress: AttachmentProgress }>();
  const [expandedCut, setExpandedCut] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const expanded = expandedCut === target.id;
  const blockers = useMemo(() => items.filter(({ note }) => note.priority === 'P0'), [items]);
  const ordinary = useMemo(() => items.filter(({ note }) => note.priority !== 'P0'), [items]);
  const visible = compact && !expanded ? blockers : items;
  const targetUnavailable = unavailable.has(target.id);
  const scanKey = visible.map(({ note }) => `${note.id}:${note.frame}`).join(',');
  const key = (note: ReviewNote) => JSON.stringify([target.id, note.id, note.frame]);
  useEffect(() => { if (open && compact) heading.current?.focus(); }, [open, compact]);
  useEffect(() => {
    cache.current.clear();
    setMatches(new Map());
    setErrors(new Map());
  }, [target.id]);
  useEffect(() => {
    setDownload(undefined);
    if (!open && !unavailable.size) return;
    const byCut = new Map<Version, ReviewNote[]>();
    let cleared = false;
    for (const { note, source } of items) {
      if (targetUnavailable || unavailable.has(source.id)) {
        cleared = cache.current.delete(key(note)) || cleared;
      }
    }
    for (const { note, source } of visible) {
      if (!targetUnavailable && !unavailable.has(source.id) && !cache.current.has(key(note))) {
        byCut.set(source, [...byCut.get(source) ?? [], note]);
      }
    }
    if (cleared) setMatches(new Map(cache.current));
    if (!open || !byCut.size) return;
    const cleanup = new AbortController();
    const signal = AbortSignal.any([cleanup.signal, AbortSignal.timeout(100_000)]);
    setErrors(new Map());
    async function loadCut(cut: Version) {
      try { return await load(cut, signal, (progress) => setDownload({ cut, progress })); }
      finally { if (!cleanup.signal.aborted) setDownload(undefined); }
    }
    void (async () => {
      let right: Awaited<ReturnType<LoadMedia>> | undefined;
      let session: Awaited<ReturnType<typeof startTriageScan>> | undefined;
      try {
        const { startTriageScan } = await import('./revision-media');
        right = await loadCut(target);
        session = await startTriageScan(right.media, target, signal);
        for (const [source, notes] of byCut) {
          signal.throwIfAborted();
          let left: Awaited<ReturnType<LoadMedia>> | undefined;
          try {
            left = await loadCut(source);
            await session.scan(left.media, source, notes, (id, match) => {
              if (cleanup.signal.aborted) return;
              const note = notes.find((note) => note.id === id)!;
              cache.current.set(key(note), match);
              setMatches(new Map(cache.current));
            });
          } catch (failure) {
            if (!cleanup.signal.aborted) setErrors((previous) => new Map(previous).set(source.id, errorMessage(failure)));
          } finally { left?.release?.(); }
        }
      } catch (failure) {
        if (!cleanup.signal.aborted) setErrors(new Map([[target.id, errorMessage(failure)]]));
      } finally { session?.close(); right?.release?.(); }
    })();
    return () => cleanup.abort();
  }, [open, scanKey, target.id, targetUnavailable, load, unavailable, attempt]);

  if (!open) return null;
  function renderNote(item: TriageItem) {
      const { note, source, recheck } = item;
      const removed = targetUnavailable || unavailable.has(source.id);
      const match = removed ? undefined : matches.get(key(note));
      const frame = match?.frame;
      const finding = removed ? 'This Jira attachment is unavailable.' : errors.get(source.id) ?? errors.get(target.id);
      const time = frame === undefined ? undefined : formatTimecode(frame, target.fps, target.dropFrame);
      const shift = frame === undefined ? 0 : (frameToMs(frame, target.fps) - note.tInMs) / 1000;
      const verdict = finding ?? (!match ? 'Scanning frames…' : !time ? 'Shot not found'
        : match.changed ? 'Region changed. Review the evidence.' : `Region unchanged at ${time} (${match.match}% match, ${shift > 0 ? '+' : ''}${shift.toFixed(1)} s)`);
      return <article className="triage-note" key={note.id} aria-label={note.subtaskKey ?? note.body}>
        <div className="triage-note-heading"><strong>{note.priority}{note.subtaskKey && ` · ${note.subtaskKey}`}</strong>
          <span role="status">{verdict}</span></div>
        <p>{note.body}</p>
        {match && <div className="evidence-pair">
          <figure><img src={match.before} alt={`Annotated frame from ${source.label}`} />
            <figcaption>{source.label} · {formatTimecode(note.frame, source.fps, source.dropFrame)}</figcaption></figure>
          {match.after && <figure><img src={match.after} alt={`Matching frame from ${target.label}`} />
            <figcaption>{target.label} · {time}</figcaption></figure>}
        </div>}
        <div className="action-row">
          {!recheck && frame !== undefined && <button className="button" disabled={busy}
            onClick={() => resolve(item, 'carried', frame)}>Confirm carry</button>}
          {frame !== undefined && <button className="button" disabled={busy}
            onClick={() => resolve(item, 'fixed', frame)}>{recheck ? 'Verify fixed' : 'Mark fixed'}</button>}
          {!removed && (finding || (match && frame === undefined)) && <button className="button" disabled={busy}
            onClick={() => manual(item)}>Open cuts for manual review</button>}
        </div>
      </article>;
  }
  return <section className="review-drawer" aria-label="Re-cut triage">
    <div className="drawer-heading"><h2 ref={heading} tabIndex={compact ? -1 : undefined}>Re-cut triage · {target.label}</h2>
      <button className="text-button" onClick={close}>Close triage</button></div>
    {!compact && <p>Check both frames and play back timed notes before carrying a note or marking it fixed.</p>}
    {!items.length && <p role="status">All earlier notes have been reviewed on this cut.</p>}
    {download && <VideoDownload progress={download.progress} label={`Downloading ${download.cut.label}`} />}
    {!!errors.size && <button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry frame scan</button>}
    {(compact ? blockers : items).map(renderNote)}
    {compact && !!ordinary.length && <details className="triage-ordinary" open={expanded}
      onToggle={(event) => setExpandedCut(event.currentTarget.open ? target.id : undefined)}>
      <summary>{ordinary.length} other {ordinary.length === 1 ? 'note' : 'notes'}</summary>
      {expanded && ordinary.map(renderNote)}
    </details>}
  </section>;
}

export function ConflictDrawer({ conflict, notes, cut, media, issueKey, close, save }: {
  conflict: NoteConflict; notes: ReviewNote[]; cut: Version; media: Media; issueKey: string; close: () => void;
  save: (keepId: string, closeId: string, rationale: string) => Promise<void>;
}) {
  const opposing = conflict.noteIds.map((id) => notes.find((note) => note.id === id)!);
  const [images, setImages] = useState<string[]>([]);
  const [keep, setKeep] = useState('');
  const [rationale, setRationale] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rovo, setRovo] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]);
    void import('./revision-media').then(({ notePreviews }) => notePreviews(media, cut, opposing, signal)).then((frames) => {
      if (!abort.signal.aborted) setImages(frames);
    }).catch((failure) => {
      if (!abort.signal.aborted) setError(errorMessage(failure));
    });
    void api.rovoAvailable().then((available) => { if (!abort.signal.aborted) setRovo(available); });
    return () => abort.abort();
  }, [conflict, cut, media]);
  return <section className="review-drawer conflict-drawer" aria-label="Note conflict">
    <div className="drawer-heading"><h2 ref={heading} tabIndex={-1}>Conflicting notes</h2>
      <button className="text-button" onClick={close}>Close conflict</button></div>
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (!keep || !rationale.trim()) return;
      setBusy(true); setError('');
      try { await save(keep, conflict.noteIds.find((id) => id !== keep)!, rationale.trim()); close(); }
      catch (failure) { setError(errorMessage(failure)); }
      finally { setBusy(false); }
    }}>
      <fieldset className="evidence-pair">
        <legend>Choose which instruction to keep</legend>
        {opposing.map((note, index) => <label className="conflict-option" key={note.id}>
          {images[index] && <img src={images[index]} alt={`Annotated frame for note ${index + 1}`} />}
          <span>{note.subtaskKey ?? cut.label} · {formatTimecode(note.frame, cut.fps, cut.dropFrame)}</span>
          <span><input type="radio" name="keep-note" value={note.id} checked={keep === note.id}
            disabled={busy} onChange={() => setKeep(note.id)} /> {note.body}</span>
        </label>)}
      </fieldset>
      <label>Decision rationale <textarea required maxLength={2000} value={rationale}
        onChange={(event) => setRationale(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="action-row">
        <button className="button primary" disabled={busy || !keep || !rationale.trim()}>Record decision</button>
        {rovo && <button className="text-button" type="button" onClick={() => void api.askCutDirector(issueKey,
          formatTimecode(opposing[0]!.frame, cut.fps, cut.dropFrame)).catch((failure) => setError(errorMessage(failure)))}>
          Ask Cut Director</button>}
      </div>
    </form>
  </section>;
}
