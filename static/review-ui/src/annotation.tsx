import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { Category, Note, Point, Shape } from '@framemark/core';
import { clamp } from './media';
import { categoryColors } from './ui';

export type Tool = Shape['kind'] | 'select';
export const toolNames: Record<Tool, string> = {
  select: 'Select', rect: 'Rectangle', ellipse: 'Ellipse', arrow: 'Arrow', freehand: 'Freehand', pin: 'Pin',
};

export function draw(context: CanvasRenderingContext2D, shape: Shape, color: string, opacity: number, scale = 1) {
  const { width, height } = context.canvas;
  context.globalAlpha = opacity;
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = 4 * scale;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.shadowColor = '#170b28';
  context.shadowBlur = 4 * scale;
  context.beginPath();
  const move = (point: Point) => context.moveTo(point.x * width, point.y * height);
  const line = (point: Point) => context.lineTo(point.x * width, point.y * height);
  switch (shape.kind) {
    case 'rect': {
      const bounds = shape.bounds;
      context.rect(bounds.x * width, bounds.y * height, bounds.width * width, bounds.height * height);
      break;
    }
    case 'ellipse': {
      const { x, y, width: w, height: h } = shape.bounds;
      context.ellipse((x + w / 2) * width, (y + h / 2) * height, w * width / 2, h * height / 2, 0, 0, 2 * Math.PI);
      break;
    }
    case 'arrow': {
      move(shape.from);
      line(shape.to);
      const angle = Math.atan2((shape.to.y - shape.from.y) * height, (shape.to.x - shape.from.x) * width);
      for (const offset of [-0.52, 0.52]) {
        move(shape.to);
        context.lineTo(shape.to.x * width - 24 * scale * Math.cos(angle + offset), shape.to.y * height - 24 * scale * Math.sin(angle + offset));
      }
      break;
    }
    case 'freehand':
      if (shape.points[0]) move(shape.points[0]);
      for (let i = 1; i < shape.points.length; i++) line(shape.points[i]!);
      break;
    case 'pin':
      context.arc(shape.at.x * width, shape.at.y * height, 9 * scale, 0, 2 * Math.PI);
      context.fill();
      context.strokeStyle = '#fff';
      break;
  }
  context.stroke();
  context.shadowBlur = 0;
  context.globalAlpha = 1;
}

function makeShape(tool: Tool, start: Point, end: Point, points: Point[]): Shape | null {
  if (tool === 'select') return null;
  if (tool === 'pin') return { kind: tool, at: end };
  if (tool === 'arrow') return { kind: tool, from: start, to: end };
  if (tool === 'freehand') return { kind: tool, points };
  return { kind: tool, bounds: {
    x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y),
  } };
}

interface Props {
  tool: Tool;
  notes: readonly Note[];
  selectedId?: string;
  timeMs: number;
  category: Category;
  draft: Shape | null;
  aspect: number;
  onStart: () => void;
  onDraw: (shape: Shape) => void;
}

export function Annotation({ tool, notes, selectedId, timeMs, category, draft, aspect, onStart, onDraw }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<{ start: Point; end: Point; points: Point[]; rect: DOMRect; paint?: number }>();
  const keyboardStart = useRef<Point>();
  const [cursor, setCursor] = useState<Point>();
  const [preview, setPreview] = useState<Shape | null>(null);
  const interactive = tool !== 'select';
  const painted = useRef<{ visible: { note: Note; active: boolean }[]; staged: Shape | null;
    color: string | undefined; cursor?: Point; aspect: number }>();

  useEffect(() => {
    keyboardStart.current = undefined;
    setPreview(null);
    return cancelStroke;
  }, [tool]);

  useEffect(() => {
    const visible = notes.filter((note) => {
      if (!note.shape) return false;
      if (note.id === selectedId) return timeMs >= note.tInMs - 500 && timeMs <= note.tOutMs + 500;
      return note.tOutMs > note.tInMs
        ? timeMs >= note.tInMs && timeMs < note.tOutMs
        : timeMs >= note.tInMs - 500 && timeMs <= note.tOutMs + 500;
    }).slice(0, 12).map((note) => ({
      note,
      active: note.id === selectedId || (note.tOutMs > note.tInMs
        ? timeMs >= note.tInMs && timeMs < note.tOutMs
        : Math.abs(timeMs - note.tInMs) < 1),
    }));
    const staged = preview ?? draft;
    const marker = interactive ? cursor : undefined;
    const color = staged || marker ? categoryColors[category] : undefined;
    const previous = painted.current;
    if (previous?.aspect === aspect && previous.staged === staged && previous.cursor === marker && previous.color === color &&
      previous.visible.length === visible.length && visible.every(({ note, active }, index) =>
        previous.visible[index]?.note === note && previous.visible[index]?.active === active)) return;
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    painted.current = { visible, staged, color, cursor: marker, aspect };
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    for (const { note, active } of visible) {
      draw(context, note.shape!, categoryColors[note.category], active ? 0.95 : 0.28);
    }
    if (staged) draw(context, staged, categoryColors[category], 1);
    if (marker) draw(context, { kind: 'pin', at: marker }, categoryColors[category], 0.7);
  }, [notes, selectedId, timeMs, category, draft, preview, aspect, interactive, cursor]);

  function cancelStroke() {
    const pending = stroke.current?.paint;
    if (pending !== undefined) cancelAnimationFrame(pending);
    stroke.current = undefined;
  }
  function point(event: PointerEvent<HTMLCanvasElement>, rect: DOMRect): Point {
    return { x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1) };
  }
  function down(event: PointerEvent<HTMLCanvasElement>) {
    if (!interactive || event.button !== 0 || !event.isPrimary) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const start = point(event, rect);
    event.currentTarget.setPointerCapture(event.pointerId);
    onStart();
    stroke.current = { start, end: start, points: [start], rect };
    setPreview(makeShape(tool, start, start, [start]));
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    const current = stroke.current;
    if (!current || !event.isPrimary) return;
    const end = point(event, current.rect);
    current.end = end;
    if (tool === 'freehand' && current.points.length < 2_047) current.points.push(end);
    current.paint ??= requestAnimationFrame(() => {
      current.paint = undefined;
      setPreview(makeShape(tool, current.start, current.end, tool === 'freehand' ? current.points.slice() : []));
    });
  }
  function up(event: PointerEvent<HTMLCanvasElement>) {
    const current = stroke.current;
    if (!current || !event.isPrimary) return;
    const end = point(event, current.rect);
    const shape = makeShape(tool, current.start, end, [...current.points, end]);
    if (shape && (tool === 'pin' || Math.hypot(end.x - current.start.x, end.y - current.start.y) > 0.005 || current.points.length > 2)) {
      onDraw(shape);
    }
    cancelStroke();
    setPreview(null);
  }

  function keydown(event: KeyboardEvent<HTMLCanvasElement>) {
    const previous = cursor ?? { x: 0.5, y: 0.5 };
    const delta = event.shiftKey ? 0.05 : 0.01;
    const steps: Record<string, Point> = {
      ArrowLeft: { x: -delta, y: 0 }, ArrowRight: { x: delta, y: 0 },
      ArrowUp: { x: 0, y: -delta }, ArrowDown: { x: 0, y: delta },
    };
    const step = steps[event.key];
    if (step) {
      event.preventDefault();
      const next = { x: clamp(previous.x + step.x, 0, 1), y: clamp(previous.y + step.y, 0, 1) };
      setCursor(next);
      if (keyboardStart.current) setPreview(makeShape(tool, keyboardStart.current, next, [keyboardStart.current, next]));
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!keyboardStart.current && tool !== 'pin') {
        keyboardStart.current = previous;
        onStart();
        return;
      }
      const start = keyboardStart.current ?? previous;
      const shape = makeShape(tool, start, previous, [start, previous]);
      if (shape) onDraw(shape);
      keyboardStart.current = undefined;
      setPreview(null);
    }
  }

  return <canvas ref={canvas} className={`annotation ${interactive ? 'drawing' : ''}`}
    width={1280} height={Math.round(1280 / aspect)}
    aria-hidden={!interactive} aria-label={interactive ? `${toolNames[tool]} annotation canvas. Move with arrow keys and press Enter to place points.` : undefined}
    tabIndex={interactive ? 0 : undefined} data-testid="annotation-canvas"
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { cancelStroke(); setPreview(null); }}
    onKeyDown={keydown} onFocus={() => setCursor({ x: 0.5, y: 0.5 })} onBlur={() => setCursor(undefined)} />;
}
