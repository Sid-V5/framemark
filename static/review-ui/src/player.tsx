import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUpRight, Camera, Captions, ChevronDown, Circle, Columns2, FlipHorizontal2,
  Fullscreen, Keyboard, Layers, MapPin, Maximize, MousePointer2, Pause, Pencil, Play,
  SkipBack, SkipForward, Square, Volume2, VolumeX, X,
} from 'lucide-react';
import { captionText, formatTimecode, frameToMs } from '@framemark/core';
import type { CaptionCue, Category, Note, Shape, Version } from '@framemark/core';
import { Annotation, toolNames } from './annotation';
import type { Tool } from './annotation';
import { captureFrame, usePlaybackFrame } from './media';
import type { Media, Transport } from './media';
import { download, errorMessage, IconButton, Overflow } from './ui';

export type CompareMode = 'none' | 'wipe' | 'side' | 'onion';
const tools = { select: MousePointer2, rect: Square, ellipse: Circle, arrow: ArrowUpRight, freehand: Pencil, pin: MapPin };
const layouts = [
  { id: 'wipe', label: 'Wipe', icon: FlipHorizontal2 },
  { id: 'side', label: 'Side by side', icon: Columns2 },
  { id: 'onion', label: 'Onion skin', icon: Layers },
] as const;

interface Props {
  version: Version;
  second?: Version;
  media: Media;
  secondMedia?: Media;
  secondError?: string;
  transport: Transport;
  captions: CaptionCue[];
  secondCaptions: CaptionCue[];
  notes: readonly Note[];
  selectedId?: string;
  category: Category;
  tool: Tool;
  draft?: { shape: Shape; frame: number };
  mode: CompareMode;
  setMode: (mode: CompareMode) => void;
  setTool: (tool: Tool) => void;
  onDraw: (shape: Shape) => void;
  clearDraft: () => void;
  busy: boolean;
  markIn: () => void;
  markOut: () => void;
}

function activeCaption(captions: CaptionCue[], ms: number) {
  return captions.filter((cue) => cue.startMs <= ms && ms < cue.endMs).map((cue) => captionText(cue.text)).join('\n');
}

export function Player({ version, second, media, secondMedia, secondError, transport, captions, secondCaptions,
  notes, selectedId, category, tool, draft: staged, mode, setMode, setTool, onDraw, clearDraft, busy, markIn, markOut }: Props) {
  const [wipe, setWipe] = useState(50);
  const [onion, setOnion] = useState(50);
  const [aspect, setAspect] = useState(16 / 9);
  const [secondAspect, setSecondAspect] = useState(16 / 9);
  const [cc, setCc] = useState(false);
  const [snapshotError, setSnapshotError] = useState('');
  const [secondFailure, setSecondFailure] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  const comparing = mode !== 'none';
  const { speed, ready, failure, setFailure, setReady, step, setPlayback, primary, secondary } = transport;
  const frame = usePlaybackFrame(transport.frameStore);
  const draft = staged?.frame === frame ? staged.shape : null;
  const ms = frameToMs(frame, version.fps);
  const current = formatTimecode(frame, version.fps, version.dropFrame);
  const end = formatTimecode(transport.maxFrame + 1, version.fps, version.dropFrame);
  const caption = cc ? activeCaption(captions, ms) : '';
  const secondCaption = cc ? activeCaption(secondCaptions, ms) : '';

  const keys = useRef({ busy, comparing, markIn, markOut, ready, speed, step, setPlayback, clearDraft, setTool });
  useLayoutEffect(() => {
    keys.current = { busy, comparing, markIn, markOut, ready, speed, step, setPlayback, clearDraft, setTool };
  }, [busy, comparing, markIn, markOut, ready, speed, step, setPlayback, clearDraft, setTool]);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const { busy, comparing, markIn, markOut, ready, speed, step, setPlayback, clearDraft, setTool } = keys.current;
      const target = event.target;
      if (!ready || busy || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented ||
        (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]'))) return;
      const key = event.key.toLowerCase();
      if (key === ' ' && target instanceof HTMLElement && target.closest('button, a, summary')) return;
      switch (key) {
        case 'arrowleft':
        case ',': step(-1); break;
        case 'arrowright':
        case '.': step(1); break;
        case 'i': if (comparing) return; markIn(); break;
        case 'o': if (comparing) return; markOut(); break;
        case 'j': setPlayback(speed < 0 ? Math.max(-4, speed * 2) : -1); break;
        case 'k': setPlayback(0); break;
        case 'l': setPlayback(speed > 0 ? Math.min(4, speed * 2) : 1); break;
        case ' ': setPlayback(speed ? 0 : 1); break;
        case 'escape': clearDraft(); setTool('select'); break;
        default: return;
      }
      event.preventDefault();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  async function snapshot() {
    setSnapshotError('');
    try {
      setPlayback(0);
      download(`framemark-${version.id}-${current.replace(/[:;]/g, '-')}.png`, await captureFrame(primary.current));
    } catch (error) { setSnapshotError(errorMessage(error)); }
  }

  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await panel.current?.requestFullscreen();
    } catch (error) { setSnapshotError(errorMessage(error)); }
  }

  return <div className="player" ref={panel}>
    <div className="player-top">
      {comparing ? <div className="layout-options" aria-label="Compare layout">
        {layouts.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={mode === id}
          className={mode === id ? 'active' : ''} onClick={() => setMode(id)}><Icon size={14} /> {label}</button>)}
      </div> : <div className="tools" aria-label="Annotation tools">
        {(Object.entries(tools) as [Tool, typeof MousePointer2][]).map(([item, Icon]) => <IconButton key={item}
          label={toolNames[item]} aria-pressed={tool === item} disabled={!ready || busy}
          className={tool === item ? 'active' : ''} onClick={() => { setPlayback(0); setTool(item); }}><Icon size={16} /></IconButton>)}
        {draft && <IconButton label="Clear annotation" onClick={clearDraft} disabled={busy}><X size={16} /></IconButton>}
      </div>}
      <div className="player-utilities">
        <IconButton label="Download frame snapshot" onClick={() => void snapshot()} disabled={!ready || busy}><Camera size={16} /></IconButton>
        <IconButton label="Toggle fullscreen" onClick={() => void fullscreen()}><Maximize size={15} /></IconButton>
      </div>
      <Overflow label={comparing ? 'Compare options' : 'Tools'} className="player-overflow">
        {(close) => <>
          {comparing ? layouts.map(({ id, label, icon: Icon }) => <button type="button" key={id}
            aria-pressed={mode === id} onClick={() => { setMode(id); close(); }}><Icon size={15} /> {label}</button>)
            : (Object.entries(tools) as [Tool, typeof MousePointer2][]).map(([item, Icon]) => <button type="button" key={item}
              aria-pressed={tool === item} disabled={!ready || busy} onClick={() => { setPlayback(0); setTool(item); close(); }}>
              <Icon size={16} /> {toolNames[item]}</button>)}
          {!comparing && draft && <button type="button" disabled={busy} onClick={() => { clearDraft(); close(); }}><X size={16} /> Clear annotation</button>}
          <button type="button" disabled={!ready || busy} onClick={() => { void snapshot(); close(); }}><Camera size={16} /> Download frame snapshot</button>
          <button type="button" onClick={() => { void fullscreen(); close(); }}><Maximize size={15} /> Toggle fullscreen</button>
        </>}
      </Overflow>
      <span className="compact-tool">{comparing ? layouts.find(({ id }) => mode === id)?.label : toolNames[tool]}</span>
    </div>
    <div className={`stage ${mode}`}>
      <div className="frame-layer primary-layer" style={{ aspectRatio: aspect, width: `min(100%, calc(100cqh * ${aspect}))` }}>
        <video ref={primary} muted={transport.muted} playsInline preload="auto" poster={media.poster}
          aria-label={`${version.label} video`}
          onLoadedMetadata={(event) => {
            const { videoWidth, videoHeight } = event.currentTarget;
            if (videoHeight) setAspect(videoWidth / videoHeight);
          }}
          onLoadedData={() => { setReady(true); transport.alignSecond(); }}
          onError={() => { setReady(false); setFailure('Couldn’t play this video. Try an H.264 MP4 or VP9 WebM.'); }}>
          <source src={media.url} onError={() => { setReady(false); setFailure('Couldn’t play this video. Try an H.264 MP4 or VP9 WebM.'); }} />
        </video>
        {caption && <div className="caption-overlay">{caption}</div>}
        <Annotation tool={ready && !comparing && !busy ? tool : 'select'} notes={notes} selectedId={selectedId}
          timeMs={ms} category={category} draft={comparing ? null : draft} aspect={aspect}
          onStart={() => setPlayback(0)} onDraw={onDraw} />
        {comparing && <span className="compare-label label-a">{version.label}</span>}
      </div>
      {comparing && <div className="frame-layer second-layer"
        style={mode === 'wipe' ? { clipPath: `inset(0 0 0 ${wipe}%)` } : mode === 'onion' ? { opacity: onion / 100 } : { aspectRatio: secondAspect, width: `min(100%, calc(100cqh * ${secondAspect}))` }}>
        {secondMedia && <video key={secondMedia.url} ref={secondary} muted playsInline preload="auto" poster={secondMedia.poster}
          aria-label={`${second?.label ?? 'Comparison'} video`}
          onLoadedMetadata={(event) => {
            const { videoWidth, videoHeight } = event.currentTarget;
            if (videoHeight) setSecondAspect(videoWidth / videoHeight);
            setSecondFailure(undefined);
            transport.alignSecond();
          }}
          onError={() => setSecondFailure('Couldn’t play the comparison cut. Reopen it or choose another cut.')}>
          <source src={secondMedia.url} onError={() => setSecondFailure('Couldn’t play the comparison cut. Reopen it or choose another cut.')} />
        </video>}
        {secondCaption && <div className="caption-overlay">{secondCaption}</div>}
        <span className="compare-label label-b">{second?.label ?? 'Comparison'}</span>
        {(!secondMedia || secondFailure) && <span className="player-state">{secondFailure ?? secondError ?? 'Loading comparison…'}</span>}
      </div>}
      {mode === 'wipe' && <>
        <div className="wipe-divider" style={{ left: `${wipe}%` }} aria-hidden="true"><span>‹ ›</span></div>
        <input className="wipe-input" type="range" min={0} max={100} value={wipe} aria-label="Wipe position"
          onChange={(event) => setWipe(Number(event.target.value))} />
      </>}
      {!ready && <div className="player-state" role="status">{failure || 'Loading video…'}</div>}
    </div>
    <div className="transport">
      <div className="transport-left">
        <IconButton label="Previous frame" onClick={() => step(-1)} disabled={!ready || busy}><SkipBack size={15} /></IconButton>
        <IconButton label={speed ? 'Pause' : 'Play'} className="play-button" onClick={() => setPlayback(speed ? 0 : 1)} disabled={!ready || busy}>
          {speed ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </IconButton>
        <IconButton label="Next frame" onClick={() => step(1)} disabled={!ready || busy}><SkipForward size={15} /></IconButton>
      </div>
      <div className="time-display"><time data-testid="timecode">{current}</time><span>/</span><span>{end}</span></div>
      {mode === 'onion' && <label className="onion-control">Opacity <input type="range" min={0} max={100} value={onion}
        onChange={(event) => setOnion(Number(event.target.value))} /></label>}
      <div className="transport-right">
        <span className="speed" aria-hidden="true">{speed !== 0 && speed !== 1 ? `${speed}×` : ''}</span>
        <IconButton label={transport.muted ? 'Unmute' : 'Mute'} onClick={() => transport.setMuted(!transport.muted)}>
          {transport.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </IconButton>
        <IconButton label="Closed captions" disabled={!captions.length && !secondCaptions.length} aria-pressed={cc}
          onClick={() => setCc(!cc)}><Captions size={17} /></IconButton>
        <details className="shortcuts"><summary title="Keyboard shortcuts" aria-label="Keyboard shortcuts"><Keyboard size={16} /><ChevronDown size={11} /></summary>
          <div className="shortcut-menu">
            <span><kbd>Space</kbd> Play / pause</span>
            <span><kbd>J</kbd> Reverse / faster</span>
            <span><kbd>K</kbd> Pause</span>
            <span><kbd>L</kbd> Forward / faster</span>
            <span><kbd>←</kbd><kbd>→</kbd> Previous / next frame</span>
            <span><kbd>I</kbd><kbd>O</kbd> Set note in / out time</span>
          </div>
        </details>
        <span className="fps"><Fullscreen size={12} /> {version.fps} fps</span>
      </div>
    </div>
    {ready && failure && <p className="player-error" role="alert">{failure}</p>}
    {snapshotError && <p className="player-error" role="alert">{snapshotError}</p>}
  </div>;
}
