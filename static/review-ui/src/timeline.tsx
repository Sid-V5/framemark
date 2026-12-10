import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { AudioLines, Captions, MessageSquare } from 'lucide-react';
import { captionText, formatTimecode, frameToMs, msToFrame } from '@framemark/core';
import type { CaptionCue, CaptionIssue, Note, Version } from '@framemark/core';
import { usePlaybackFrame } from './media';
import type { Transport, WaveData } from './media';
import { categoryColors } from './ui';

function Waveform({ data }: { data: WaveData }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => {
      const context = element.getContext('2d');
      if (!context) return;
      const ratio = window.devicePixelRatio || 1;
      const width = element.clientWidth;
      const height = element.clientHeight;
      element.width = width * ratio;
      element.height = height * ratio;
      context.scale(ratio, ratio);
      context.fillStyle = '#a58af0';
      const stride = Math.max(1, Math.ceil(data.peaks.length / Math.max(1, width / 3)));
      for (let index = 0; index < data.peaks.length; index += stride) {
        const slot = width / data.peaks.length * stride;
        const peak = Math.max(...data.peaks.slice(index, index + stride));
        const bar = Math.max(1, height * peak * 0.82);
        context.fillRect(index * width / data.peaks.length, (height - bar) / 2, Math.max(1, slot - 1.15), bar);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [data]);
  return <canvas className="waveform" ref={canvas} aria-label="Audio waveform" role="img" />;
}

interface Props {
  version: Version;
  frameStore: Transport['frameStore'];
  maxFrame: number;
  notes: readonly Note[];
  selectedId?: string;
  captions: CaptionCue[];
  issues: CaptionIssue[];
  waveform?: WaveData;
  waveError?: string;
  disabled?: boolean;
  seek: (frame: number) => void;
  selectNote: (note: Note) => void;
  conflictIds: ReadonlySet<string>;
  openConflict: (note: Note) => void;
}

function Scrubber({ frameStore, version, maxFrame, disabled, seek }: Pick<Props, 'frameStore' | 'version' | 'maxFrame' | 'disabled' | 'seek'>) {
  const frame = usePlaybackFrame(frameStore);
  return <input aria-label="Timeline scrubber" aria-valuetext={formatTimecode(frame, version.fps, version.dropFrame)}
    type="range" min={0} max={maxFrame} value={frame} disabled={disabled} onChange={(event) => seek(Number(event.target.value))} />;
}

function Playhead({ frameStore, version }: Pick<Props, 'frameStore' | 'version'>) {
  const frame = usePlaybackFrame(frameStore);
  return <div className="playhead" style={{ left: `${Math.min(100, frameToMs(frame, version.fps) / version.durationMs * 100)}%` }} aria-hidden="true" />;
}

export function Timeline({ version, frameStore, maxFrame, notes, selectedId, captions, issues, waveform, waveError, disabled, seek,
  selectNote, conflictIds, openConflict }: Props) {
  const { durationMs, fps, dropFrame } = version;
  const percent = (ms: number) => `${Math.min(100, ms / durationMs * 100)}%`;
  const time = (frameIndex: number) => formatTimecode(frameIndex, fps, dropFrame);
  const ticks = Array.from({ length: 7 }, (_, index) => Math.round(durationMs * index / 6 / 1000));
  const conflictNotes = [...new Map(notes.filter(({ id }) => conflictIds.has(id)).map((note) => [note.frame, note])).values()];
  return <div className="timeline" aria-label="Review timeline">
    <div className="track-labels" aria-hidden="true">
      <span>Tracks</span><span><MessageSquare size={13} /> Notes</span>
      <span><AudioLines size={13} /> Audio</span><span><Captions size={13} /> Captions</span>
    </div>
    <div className="tracks">
      <div className="ruler">
        {ticks.map((seconds, index) => <span key={index} style={{ left: `${index / 6 * 100}%` }}>
          {Math.floor(seconds / 60).toString().padStart(2, '0')}:{(seconds % 60).toString().padStart(2, '0')}
        </span>)}
        <Scrubber frameStore={frameStore} version={version} maxFrame={maxFrame} disabled={disabled} seek={seek} />
      </div>
      <div className="track-row marker-track">
        {notes.map((note, index) => <button type="button" key={note.id}
          className={`timeline-marker ${selectedId === note.id ? 'selected' : ''}`}
          style={{ left: percent(note.tInMs), '--marker-color': categoryColors[note.category], top: 1 + (index % 2) * 10 } as CSSProperties}
          title={`${time(note.frame)} · ${note.body}`} aria-label={`Jump to ${time(note.frame)}: ${note.body}`}
          disabled={disabled} onClick={() => selectNote(note)} />)}
        {conflictNotes.map((note) => <button type="button" key={note.id}
          className="conflict-badge timeline-conflict" aria-label={`Conflict at ${time(note.frame)}: ${note.body}`}
          style={{ left: `clamp(28px, ${percent(note.tInMs)}, 100% - 28px)` }}
          disabled={disabled} onClick={() => openConflict(note)}>Conflict</button>)}
      </div>
      <div className="track-row wave-track">
        {waveform ? <>
          <Waveform data={waveform} />
          {waveform.silence.map(({ startMs, endMs }) => <button key={startMs} type="button" className="silence"
            aria-label={`Seek to dead air at ${time(msToFrame(startMs, fps))}`}
            title={`Dead air · ${((endMs - startMs) / 1000).toFixed(1)} s`}
            style={{ left: percent(startMs), width: percent(endMs - startMs) }} disabled={disabled} onClick={() => seek(msToFrame(startMs, fps))} />)}
        </> : <span className="track-empty">{waveError || 'Loading waveform…'}</span>}
      </div>
      <div className="track-row cue-track">
        {captions.map((cue, index) => <button type="button" key={`${cue.id}-${index}`}
          className={`cue ${issues.some((issue) => issue.cueId === cue.id) ? 'flagged' : ''}`}
          style={{ left: percent(cue.startMs), width: percent(cue.endMs - cue.startMs) }}
          title={captionText(cue.text)} aria-label={`Caption: ${captionText(cue.text)}`}
          disabled={disabled} onClick={() => seek(msToFrame(cue.startMs, fps))} />)}
        {!captions.length && <span className="track-empty">No caption track</span>}
      </div>
      <Playhead frameStore={frameStore} version={version} />
    </div>
  </div>;
}
