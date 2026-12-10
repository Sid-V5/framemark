import { useState } from 'react';
import type { FormEvent } from 'react';
import { AudioLines, Captions, Check, CircleAlert, GitCompareArrows, Image, MessageSquare, Plus } from 'lucide-react';
import { CATEGORIES, PRIORITIES, formatTimecode, frameToMs, msToFrame, needsWork } from '@framemark/core';
import type { CaptionIssue, Category, Note, Priority, Version } from '@framemark/core';
import type { CompareResult, ReviewNote } from './api';
import type { Tool } from './annotation';
import { toolNames } from './annotation';
import type { WaveData } from './media';
import { usePlaybackFrame } from './media';
import type { Transport } from './media';
import { categoryNames, statusNames } from './ui';

export interface Composer {
  body: string;
  priority: Priority;
  category: Category;
  range: string;
  trackInJira: boolean;
}

interface Props {
  version: Version;
  second?: Version;
  notes: ReviewNote[];
  allNotes: ReviewNote[];
  cuts: Version[];
  selectedId?: string;
  frameStore: Transport['frameStore'];
  draftFrame?: number;
  composer: Composer;
  setComposer: (composer: Composer) => void;
  inPoint?: number;
  clearIn: () => void;
  tool: Tool;
  hasDraft: boolean;
  busy: boolean;
  ready: boolean;
  error: string;
  issues: CaptionIssue[];
  captionError?: string;
  waveError?: string;
  checksLoading: boolean;
  silences: WaveData['silence'];
  seek: (frame: number) => void;
  selectNote: (note: Note) => void;
  create: (event: FormEvent<HTMLFormElement>) => void;
  resolve: (note: Note, result: CompareResult, timecode?: string) => Promise<void>;
  markFixed: (note: Note) => void;
  conflictIds: ReadonlySet<string>;
  openConflict: (note: Note) => void;
  feedback: string;
  retryEvidence: (note: ReviewNote) => void;
}

function ComposerTime({ frameStore, version, inPoint, draftFrame }: Pick<Props, 'frameStore' | 'version' | 'inPoint' | 'draftFrame'>) {
  const frame = usePlaybackFrame(frameStore);
  return <span className="time-pill">{inPoint !== undefined ? 'In ' : ''}{formatTimecode(draftFrame ?? inPoint ?? frame, version.fps, version.dropFrame)}</span>;
}

function OutTime({ frameStore, version, inPoint, draftFrame, composer, setComposer, busy }:
Pick<Props, 'frameStore' | 'version' | 'inPoint' | 'draftFrame' | 'composer' | 'setComposer' | 'busy'>) {
  const frame = usePlaybackFrame(frameStore);
  return <label className="range-field">Out time <input
    placeholder={formatTimecode(draftFrame ?? inPoint ?? frame, version.fps, version.dropFrame)} value={composer.range}
    disabled={busy} onChange={(event) => setComposer({ ...composer, range: event.target.value })} /></label>;
}

export function NotesPanel({ version, second, notes, allNotes, cuts, selectedId, frameStore, draftFrame, composer, setComposer,
  inPoint, clearIn, tool, hasDraft, busy, ready, error, issues, captionError, waveError, checksLoading, silences, seek, selectNote,
  create, resolve, markFixed, conflictIds, openConflict, feedback, retryEvidence }: Props) {
  const [tab, setTab] = useState<'notes' | 'qc'>('notes');
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState('all');
  const [showRange, setShowRange] = useState(false);
  const rangeVisible = showRange || !!composer.range;
  const [carry, setCarry] = useState<{ noteId: string; versionId: string; timecode: string }>();
  const time = (frame: number) => formatTimecode(frame, version.fps, version.dropFrame);
  const visible = notes.filter((note) => (category === 'all' || category === note.category) && (status === 'all' || status === note.status));
  const cutsById = new Map(cuts.map((cut) => [cut.id, cut]));
  const children = new Map<string, ReviewNote>();
  for (const note of allNotes) if (note.parentNoteId && !children.has(note.parentNoteId)) children.set(note.parentNoteId, note);

  return <aside className="notes-panel" aria-label="Review notes and quality checks">
    <div className="panel-tabs" aria-label="Review sidebar">
      <button type="button" className={tab === 'notes' ? 'active' : ''} aria-pressed={tab === 'notes'} onClick={() => setTab('notes')}>
        <MessageSquare size={16} /> Notes <span className="count">{notes.length}</span>
      </button>
      <button type="button" className={tab === 'qc' ? 'active' : ''} aria-pressed={tab === 'qc'} onClick={() => setTab('qc')}>
        <CircleAlert size={15} /> Checks <span className="count">{issues.length + silences.length}</span>
      </button>
    </div>
    {error && <p className="notice error sidebar-error" role="alert">{error}</p>}
    {feedback && <p className="notice success sidebar-error" role="status">{feedback}</p>}
    {tab === 'notes' ? <>
      {second ? <div className="comparison-note"><GitCompareArrows size={17} />
        <p>Check each {version.label} note against {second.label}. Carry open work forward or mark it fixed.</p></div>
        : <form className="composer" onSubmit={create}>
          <div className="composer-heading"><label htmlFor="note-body">New note</label>
            <ComposerTime frameStore={frameStore} version={version} inPoint={inPoint} draftFrame={draftFrame} /></div>
          <textarea id="note-body" rows={3} value={composer.body} maxLength={2000}
            onChange={(event) => setComposer({ ...composer, body: event.target.value })}
            placeholder="What needs to change on this frame?" disabled={busy} />
          {hasDraft && <span className="draft-state"><Check size={13} /> {tool === 'select' ? 'Annotation' : toolNames[tool]} attached</span>}
          <div className="composer-meta">
            <select aria-label="Note priority" value={composer.priority} disabled={busy}
              onChange={(event) => setComposer({ ...composer, priority: event.target.value as Priority })}>
              {PRIORITIES.map((priority) => <option key={priority}>{priority}</option>)}
            </select>
            <select aria-label="Note category" value={composer.category} disabled={busy}
              onChange={(event) => setComposer({ ...composer, category: event.target.value as Category })}>
              {CATEGORIES.map((item) => <option key={item} value={item}>{categoryNames[item]}</option>)}
            </select>
            <button className="text-button" type="button" aria-expanded={rangeVisible} disabled={busy} onClick={() => {
              setShowRange(!rangeVisible);
              if (rangeVisible) setComposer({ ...composer, range: '' });
            }}>{rangeVisible ? 'Clear out time' : 'Set out time'}</button>
          </div>
          {inPoint !== undefined && <button className="text-button clear-in" type="button" onClick={clearIn} disabled={busy}>Clear in time</button>}
          {['P2', 'P3'].includes(composer.priority) && <label className="track-in-jira">
            <input type="checkbox" checked={composer.trackInJira} disabled={busy}
              onChange={(event) => setComposer({ ...composer, trackInJira: event.target.checked })} /> Track in Jira
          </label>}
          {rangeVisible && <OutTime frameStore={frameStore} version={version} inPoint={inPoint} draftFrame={draftFrame}
            composer={composer} setComposer={setComposer} busy={busy} />}
          <button className="button primary" type="submit" aria-busy={busy} disabled={busy || !ready || !composer.body.trim()}>
            <Plus size={15} /> Create note
          </button>
        </form>}
      <div className="list-heading">
        <h2>Review notes</h2>
        <span>{visible.length} of {notes.length}</span>
      </div>
      <div className="filters">
        <select aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="all">All statuses</option>
          {Object.entries(statusNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="Filter by category" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="all">All categories</option>
          {CATEGORIES.map((item) => <option key={item} value={item}>{categoryNames[item]}</option>)}
        </select>
      </div>
      <div className="note-list">
        {!visible.length && <div className="list-empty"><MessageSquare size={20} /><p>{notes.length ? 'No notes match. Change the status or category filter.' : 'No notes yet. Pause on a frame to add one.'}</p></div>}
        {visible.map((note) => {
          const result = second ? note.history.filter((change) => change.versionId === second.id).at(-1)?.result : undefined;
          const original = note.origin && cutsById.get(note.origin.versionId);
          const child = children.get(note.id);
          const editingTime = second && carry?.noteId === note.id && carry.versionId === second.id ? carry : undefined;
          function comparisonTime(ms: number) {
            return second && formatTimecode(msToFrame(Math.min(ms, Math.max(0, second.durationMs - 0.001)), second.fps),
              second.fps, second.dropFrame);
          }
          return <article key={note.id} className={`note-card ${selectedId === note.id ? 'selected' : ''}`}>
            <button type="button" className="note-jump" disabled={busy} onClick={() => selectNote(note)}>
              <span className="note-top"><time>{time(note.frame)}</time>
                <span className={`priority ${note.priority.toLowerCase()}`}>{note.priority}</span>
                <span className={`category category-${note.category}`}>{categoryNames[note.category]}</span>
              </span>
              <span className="note-body">{note.body}</span>
              {original && note.origin && <span className="note-origin">Originally {original.label} · {formatTimecode(note.origin.frame, original.fps, original.dropFrame)}</span>}
              <span className="note-bottom"><span>{note.subtaskKey ?? (note.tracking === 'comment' ? 'Parent Jira comment' :
                ['pending', 'comment-pending'].includes(note.tracking ?? '') ? 'Jira evidence pending' : note.parentNoteId ? 'Carried note' : 'FrameMark note')}</span>
                <span className={`status status-${note.status}`}><i /> {statusNames[note.status]}</span></span>
            </button>
            {conflictIds.has(note.id) && <button type="button" className="conflict-badge" disabled={busy}
              onClick={() => openConflict(note)}>Conflict</button>}
            {note.history.filter((event) => event.decision).map((event) => <p className="recorded-conflict" key={event.at}>
              Decision: {event.decision?.rationale}</p>)}
            {note.snapshotUrl && <a className="snapshot-link" href={note.snapshotUrl}
              target={note.snapshotUrl.startsWith('https:') ? '_blank' : undefined} rel="noreferrer"
              download={`framemark-${note.id}.png`}><Image size={13} /> Frame PNG</a>}
            {!second && note.canRetryEvidence && <button type="button" className="text-button snapshot-link"
              disabled={busy || !ready} onClick={() => retryEvidence(note)}>Retry Jira evidence</button>}
            {second && <div className="resolution" aria-label={`Fixed in ${second.label}?`}>
              <span>Fixed in {second.label}?</span>
              <button type="button" disabled={busy} aria-pressed={result === 'fixed' || result === 'verified'}
                onClick={() => { setCarry(undefined); void resolve(note, 'fixed'); }}>Fixed</button>
              <button type="button" disabled={busy} aria-pressed={result === 'carried'} aria-expanded={!!editingTime}
                onClick={() => setCarry(editingTime ? undefined : {
                  noteId: note.id, versionId: second.id,
                  timecode: comparisonTime(child?.versionId === second.id ? child.tInMs : note.tInMs)!,
                })}>Still present</button>
              {editingTime && <form className="carry-form" onSubmit={(event) => {
                event.preventDefault();
                void resolve(note, 'carried', editingTime.timecode.trim());
              }}>
                <label>Timecode on {second.label} <input value={editingTime.timecode} required disabled={busy}
                  onChange={(event) => setCarry({ ...editingTime, timecode: event.target.value })} /></label>
                <button type="button" disabled={busy} onClick={() => {
                  const frame = draftFrame ?? inPoint ?? frameStore.getSnapshot();
                  setCarry({ ...editingTime, timecode: comparisonTime(frameToMs(frame, version.fps))! });
                }}>
                  Use current frame
                </button>
                <button type="submit" disabled={busy}>Carry note</button>
              </form>}
            </div>}
            {!second && !child && needsWork(note) && <div className="resolution">
              <button type="button" disabled={busy || !ready} onClick={() => markFixed(note)}>Mark fixed</button>
            </div>}
          </article>;
        })}
      </div>
    </> : <div className="qc-list">
      <h2>Quality checks</h2>
      {captionError && <p className="notice error" role="alert">{captionError}</p>}
      {waveError && <p className="notice" role="status">Audio check is unavailable. Play the cut to check for silence.</p>}
      {checksLoading && <p className="notice" role="status">Checking captions and audio…</p>}
      {!checksLoading && !waveError && !captionError && !issues.length && !silences.length &&
        <div className="list-empty"><Check size={20} /><p>No caption or dead-air issues detected.</p></div>}
      {issues.map((issue, index) => <button type="button" key={index} className="qc-item" disabled={busy}
        onClick={() => seek(msToFrame(issue.startMs, version.fps))}>
        <Captions size={17} /><span><strong>{{
          'reading-speed': 'Reading speed', 'min-duration': 'Caption duration', 'line-length': 'Line length',
          overlap: 'Overlapping captions', gap: 'Caption gap', 'legal-super': 'Legal disclaimer',
        }[issue.rule]}</strong><span>{issue.message}</span></span>
        <time>{time(msToFrame(issue.startMs, version.fps))}</time>
      </button>)}
      {silences.map(({ startMs, endMs }) => <button type="button" key={startMs} className="qc-item" disabled={busy}
        onClick={() => seek(msToFrame(startMs, version.fps))}>
        <AudioLines size={17} /><span><strong>Dead air</strong><span>{((endMs - startMs) / 1000).toFixed(1)} seconds of silence.</span></span>
        <time>{time(msToFrame(startMs, version.fps))}</time>
      </button>)}
    </div>}
  </aside>;
}
