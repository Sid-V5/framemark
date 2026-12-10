import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { frameCenterMs, frameToMs, msToFrame, parseVtt } from '@framemark/core';
import type { CaptionCue, Version } from '@framemark/core';
import { api, demoMedia } from './api';
import type { VideoAttachment } from './api';
import type { AttachmentProgress } from './attachment-cache';
import { errorMessage } from './ui';

export interface Media {
  url: string;
  poster?: string;
  captions?: string;
  blob?: Blob;
}
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const bundledMedia = (version: Pick<Version, 'ref'>): Media => ({
  url: demoMedia(version.ref + '.webm'),
  poster: demoMedia(version.ref + '.png'), captions: demoMedia(version.ref + '.vtt'),
});

export function useMedia(version: Version | undefined, local: Record<string, Media>, issueKey: string, files?: VideoAttachment[]) {
  const [attached, setAttached] = useState<{ id: string; token: object; media?: Media; error?: string; progress?: AttachmentProgress }>();
  const attachment = version?.sourceKind === 'attachment' ? version : undefined;
  const attachmentId = attachment?.id;
  const supplied = version && local[version.id];
  const file = files?.find((item) => item.id === attachment?.ref);
  const { id, size, mimeType, playable } = file ?? {};
  const bundledRef = version?.sourceKind === 'bundled' ? version.ref : undefined;
  const bundled = useMemo(() => bundledRef ? bundledMedia({ ref: bundledRef }) : undefined, [bundledRef]);
  const [token, setToken] = useState<object>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!attachmentId || id === undefined || size === undefined ||
      mimeType === undefined || playable === undefined || supplied) return;
    const controller = new AbortController();
    const token = {};
    setToken(token);
    let url: string | undefined;
    void api.attachment(issueKey, { id, size, mimeType, playable }, controller.signal, (progress) => {
      setAttached({ id: attachmentId, token, progress });
    }).then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setAttached({ id: attachmentId, token, media: { url, blob } });
    }).catch((error) => {
      if (!controller.signal.aborted) setAttached({ id: attachmentId, token, error: errorMessage(error) });
    });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [attachmentId, id, size, mimeType, playable, issueKey, supplied, attempt]);
  if (!version) return {};
  if (bundled) return { media: bundled };
  if (attachment && !file) return { error: 'This Jira attachment was removed. Open a local copy to continue.' };
  if (supplied) return { media: supplied };
  if (version.sourceKind === 'local') return { error: 'Open the local video again to watch this cut.' };
  const retry = playable && attached?.error ? () => {
    setAttached(undefined);
    setAttempt((value) => value + 1);
  } : undefined;
  return attached?.id === version.id && attached.token === token
      ? { media: attached.media, error: attached.error, retry, loading: !!attached.progress, progress: attached.progress }
      : { loading: true };
}

export function useCaptions(url: string | undefined, vtt?: string) {
  const [result, setResult] = useState<{ url: string; cues: CaptionCue[]; error?: string }>();
  const inline = useMemo(() => {
    if (!vtt) return;
    const parsed = parseVtt(vtt);
    return { cues: parsed.cues, error: parsed.errors.length ? `${parsed.errors.length} invalid caption blocks.` : undefined };
  }, [vtt]);
  useEffect(() => {
    if (!url || inline) return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal }).then((response) => {
      if (!response.ok) throw new Error('Caption track could not be loaded.');
      return response.text();
    }).then((text) => {
      const parsed = parseVtt(text);
      if (!controller.signal.aborted) setResult({
        url, cues: parsed.cues,
        error: parsed.errors.length ? `${parsed.errors.length} invalid caption blocks.` : undefined,
      });
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ url, cues: [], error: errorMessage(error) });
    });
    return () => controller.abort();
  }, [url, inline]);
  return inline ?? (result?.url === url ? result : undefined);
}

export interface WaveData {
  peaks: number[];
  silence: { startMs: number; endMs: number }[];
}

export function buildWaveform(audio: AudioBuffer, bins = 480): WaveData {
  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
  const peaks: number[] = [];
  const silence: WaveData['silence'] = [];
  let silentFrom: number | undefined;
  for (let bin = 0; bin < bins; bin++) {
    const start = Math.floor(bin * audio.length / bins);
    const stop = Math.floor((bin + 1) * audio.length / bins);
    let peak = 0;
    let power = 0;
    for (const channel of channels) {
      for (let sample = start; sample < stop; sample++) {
        const amplitude = Math.abs(channel[sample]!);
        peak = Math.max(peak, amplitude);
        power += amplitude * amplitude;
      }
    }
    peaks.push(peak);
    const rms = Math.sqrt(power / Math.max(1, (stop - start) * channels.length));
    if (rms < 0.003) silentFrom ??= bin;
    if (silentFrom !== undefined && (rms >= 0.003 || bin === bins - 1)) {
      const startMs = silentFrom / bins * audio.duration * 1000;
      const endMs = (rms >= 0.003 ? bin : bin + 1) / bins * audio.duration * 1000;
      if (endMs - startMs >= 750) silence.push({ startMs, endMs });
      silentFrom = undefined;
    }
  }
  const max = Math.max(0.01, ...peaks);
  return { peaks: peaks.map((peak) => peak / max), silence };
}

const bundledWaves = new Map<string, WaveData>();
const blobWaves = new WeakMap<Blob, WaveData>();

export function useWaveform(url: string | undefined, blob?: Blob): { data?: WaveData; error?: string } | undefined {
  const [result, setResult] = useState<{ url: string; data?: WaveData; error?: string }>();
  const cached = blob ? blobWaves.get(blob) : url ? bundledWaves.get(url) : undefined;
  useEffect(() => {
    if (!url || cached) return;
    const controller = new AbortController();
    async function decode(source: string) {
      const context = new OfflineAudioContext(1, 1, 24_000);
      if (blob) return context.decodeAudioData(await blob.arrayBuffer());
      const response = await fetch(source, { signal: controller.signal });
      if (!response.ok) throw new Error('The clip audio could not be loaded.');
      return context.decodeAudioData(await response.arrayBuffer());
    }
    void (async () => {
      try {
        const audio = await decode(url);
        if (controller.signal.aborted) return;
        const data = buildWaveform(audio);
        if (blob) blobWaves.set(blob, data);
        else bundledWaves.set(url, data);
        setResult({ url, data });
      } catch {
        if (!controller.signal.aborted) setResult({ url, error: 'No waveform available' });
      }
    })();
    return () => controller.abort();
  }, [url, blob, cached]);
  return cached ? { data: cached } : result?.url === url ? result : undefined;
}

function createFrameStore() {
  let frame = 0;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => frame,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next: number) {
      if (next === frame) return;
      frame = next;
      for (const listener of listeners) listener();
    },
  };
}

export const usePlaybackFrame = (store: Transport['frameStore']) => useSyncExternalStore(store.subscribe, store.getSnapshot);

export function useTransport(version: Version, compare: boolean) {
  const primary = useRef<HTMLVideoElement>(null);
  const secondary = useRef<HTMLVideoElement>(null);
  const [frameStore] = useState(createFrameStore);
  const [speed, setSpeed] = useState(0);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState('');
  const [muted, setMuted] = useState(false);
  const maxFrame = msToFrame(Math.max(0, version.durationMs - 0.001), version.fps);

  function updateFrame(seconds: number, presentationTimestamp = false) {
    const ms = seconds * 1000;
    const index = presentationTimestamp ? Math.round(ms / frameToMs(1, version.fps)) : msToFrame(ms, version.fps);
    const next = clamp(index, 0, maxFrame);
    frameStore.set(next);
  }

  function seekSecondary(seconds: number, tolerance = 0) {
    const video = secondary.current;
    if (!video || !Number.isFinite(video.duration)) return;
    const target = Math.min(seconds, Math.max(0, video.duration - 0.001));
    if (Math.abs(video.currentTime - target) > tolerance) video.currentTime = target;
  }

  function seek(nextFrame: number) {
    const video = primary.current;
    if (!video || video.readyState < 1) return;
    const next = clamp(Math.round(nextFrame), 0, maxFrame);
    const seconds = Math.min(frameCenterMs(next, version.fps) / 1000, Math.max(0, video.duration - 0.001));
    video.currentTime = seconds;
    seekSecondary(seconds);
    updateFrame(seconds);
  }

  function setPlayback(next: number) {
    const video = primary.current;
    if (!video || !ready) return;
    setFailure('');
    setSpeed(next);
    if (next <= 0) {
      video.pause();
      secondary.current?.pause();
      return;
    }
    if (video.ended) seek(0);
    video.playbackRate = next;
    void video.play().catch((error) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setSpeed(0);
      setFailure(errorMessage(error));
    });
    const second = secondary.current;
    if (second) {
      seekSecondary(video.currentTime);
      second.playbackRate = next;
      void second.play().catch(() => { /* The primary remains playable during comparison loading. */ });
    }
  }

  useEffect(() => {
    const video = primary.current;
    if (!video) return;
    let request: number;
    const tick = (seconds: number) => {
      if (video.seeking || video.paused) return;
      updateFrame(seconds, true);
      if (compare) seekSecondary(video.currentTime, Math.max(0.035, 1 / version.fps));
    };
    const update = () => {
      if (!video.seeking) updateFrame(video.currentTime);
    };
    const ended = () => { setSpeed(0); secondary.current?.pause(); update(); };
    function callback(_now: number, metadata: VideoFrameCallbackMetadata) {
      tick(metadata.mediaTime);
      request = video!.requestVideoFrameCallback(callback);
    }
    if (typeof video.requestVideoFrameCallback === 'function') request = video.requestVideoFrameCallback(callback);
    else video.addEventListener('timeupdate', update);
    video.addEventListener('seeked', update);
    video.addEventListener('ended', ended);
    return () => {
      if (request !== undefined) video.cancelVideoFrameCallback(request);
      video.removeEventListener('timeupdate', update);
      video.removeEventListener('seeked', update);
      video.removeEventListener('ended', ended);
    };
  }, [compare, version.id, version.fps, maxFrame]);

  useEffect(() => {
    if (speed >= 0) return;
    let request: number;
    let last = performance.now();
    const tick = (now: number) => {
      const frames = Math.floor((now - last) * -speed * version.fps / 1000);
      if (frames && !primary.current?.seeking) {
        last += frames * 1000 / (-speed * version.fps);
        if (frameStore.getSnapshot() <= frames) {
          seek(0);
          setSpeed(0);
          return;
        }
        seek(frameStore.getSnapshot() - frames);
      }
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [speed, version.id, version.fps, maxFrame]);

  function step(delta: number) { setPlayback(0); seek(frameStore.getSnapshot() + delta); }
  function alignSecond() {
    const video = primary.current;
    const second = secondary.current;
    if (!video || !second) return;
    seekSecondary(video.currentTime);
    if (speed > 0) {
      second.playbackRate = speed;
      void second.play().catch(() => {});
    }
  }
  return { primary, secondary, frameStore, maxFrame, speed, ready, setReady, failure, setFailure,
    muted, setMuted, seek, step, setPlayback, alignSecond };
}

export type Transport = ReturnType<typeof useTransport>;

export interface FrameOverlay { draw: (context: CanvasRenderingContext2D, scale: number) => void }

export async function captureFrame(video: HTMLVideoElement | null, maxBytes?: number, overlay?: FrameOverlay): Promise<Blob> {
  if (video?.seeking) {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        video.removeEventListener('seeked', done);
        reject(new Error('The frame could not be reached in time.'));
      }, 3_000);
      function done() { clearTimeout(timeout); resolve(); }
      video.addEventListener('seeked', done, { once: true });
    });
  }
  if (!video?.videoWidth || video.readyState < 2) throw new Error('Wait for the video frame to load.');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Frame snapshots are unavailable.');
  for (const width of maxBytes ? [960, 640, 480, 320, 240] : [video.videoWidth]) {
    canvas.width = Math.min(width, video.videoWidth);
    canvas.height = Math.max(1, Math.round(canvas.width * video.videoHeight / video.videoWidth));
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    overlay?.draw(context, Math.max(1, canvas.width / 640));
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob && (!maxBytes || blob.size <= maxBytes)) return blob;
  }
  throw new Error('The PNG snapshot exceeds the attachment limit.');
}

export async function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('The snapshot could not be read.'));
    reader.readAsDataURL(blob);
  });
}
