import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, DetailsHTMLAttributes, ReactNode } from 'react';
import { Ellipsis, Focus, Moon, Sun, Video } from 'lucide-react';
import type { Category, NoteStatus } from '@framemark/core';
import { standalone } from './api';
import type { AttachmentProgress } from './attachment-cache';

export const categoryNames: Record<Category, string> = {
  brand: 'Brand', legal: 'Legal', caption: 'Caption', edit: 'Edit', audio: 'Audio', color: 'Color', privacy: 'Privacy',
};
export const categoryColors: Record<Category, string> = {
  brand: '#ba9aff', legal: '#ff9e95', caption: '#79caff', edit: '#ffd589', audio: '#71e5bd', color: '#f7a5dc', privacy: '#f99fbe',
};
export const statusNames: Record<NoteStatus, string> = {
  open: 'Open', fixed: 'Fixed', wontfix: 'Won’t fix', carried: 'Carried over',
};

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Try again. If the problem persists, reopen FrameMark from Jira.';

export function IconButton({ label, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>
  & { label: string; children: ReactNode }) {
  return <button type="button" title={label} aria-label={label} className={`icon-button ${className}`} {...props}>{children}</button>;
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><Video size={24} aria-hidden="true" /><h2>{title}</h2>{children}</div>;
}

export function VideoDownload({ progress: { received, total }, label }: { progress: AttachmentProgress; label: string }) {
  const mib = (bytes: number) => (bytes / 1024 ** 2).toFixed(2);
  const percent = Math.floor(100 * received / total);
  return <div className="notice video-download">
    <span>{label} · {mib(received)} of {mib(total)} MiB ({percent}%)</span>
    <progress aria-label={label} max={total} value={received} />
  </div>;
}

export function useDetailsDismiss(consumeEscape = true) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback((focus = true) => {
    if (!ref.current?.open) return;
    ref.current.open = false;
    if (focus) ref.current.querySelector('summary')?.focus();
  }, []);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) close(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [close, open]);
  const events: Pick<DetailsHTMLAttributes<HTMLDetailsElement>, 'onToggle' | 'onKeyDown'> = {
    onToggle: (event) => setOpen(event.currentTarget.open),
    onKeyDown: (event) => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return;
      if (consumeEscape) { event.preventDefault(); event.stopPropagation(); }
      close();
    },
  };
  return { details: { ref, ...events }, close };
}

export function Overflow({ label, className, children }: {
  label: string; className: string; children: (close: () => void) => ReactNode;
}) {
  const { details, close } = useDetailsDismiss();
  return <details {...details} className={'overflow ' + className}>
    <summary className="button" aria-label={label}><Ellipsis size={18} aria-hidden="true" /> <span>{label}</span></summary>
    <div className="overflow-options">{children(close)}</div>
  </details>;
}

export function ReviewSkeleton() {
  return <main className="review-page" role="status">
    <span className="sr-only">Loading review</span>
    <div className="skeleton-line" />
    <div className="skeleton-line skeleton-title" />
    <div className="skeleton-line skeleton-tabs" />
    <div className="review-grid"><div className="cut-skeleton" /><div className="notes-skeleton" /></div>
  </main>;
}

function StandaloneHeaderTools() {
  const [dark, setDark] = useState(() => {
    const preferred = matchMedia('(prefers-color-scheme: dark)').matches;
    try {
      const stored = localStorage.getItem('framemark-theme');
      return stored ? stored === 'dark' : preferred;
    } catch { return preferred; }
  });
  useLayoutEffect(() => {
    document.documentElement.dataset.colorMode = dark ? 'dark' : 'light';
    try { localStorage.setItem('framemark-theme', dark ? 'dark' : 'light'); }
    catch { /* Theme still applies when browser storage is unavailable. */ }
  }, [dark]);
  return <><span className="workspace-label"><i /> Demo workspace</span>
    <span className="topbar-divider" />
    <IconButton label={dark ? 'Switch to light theme' : 'Switch to dark theme'} onClick={() => setDark(!dark)}>
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </IconButton></>;
}

export function Header({ onProject }: { onProject: () => void }) {
  return <header className="topbar">
    {standalone
      ? <button className="wordmark" onClick={onProject}><span className="brand-symbol"><Focus size={20} /></span>FrameMark</button>
      : <div className="wordmark"><span className="brand-symbol"><Focus size={20} /></span>FrameMark</div>}
    <div className="topbar-right">{standalone && <StandaloneHeaderTools />}</div>
  </header>;
}

export function download(name: string, content: Blob) {
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.download = name;
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
