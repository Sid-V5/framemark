import { z } from 'zod';
import { FRAME_RATES } from './timecode.js';

export const PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export const CATEGORIES = ['brand', 'legal', 'caption', 'edit', 'audio', 'color', 'privacy'] as const;
export const STATUSES = ['open', 'fixed', 'wontfix', 'carried'] as const;
export const prioritySchema = z.enum(PRIORITIES);
export const categorySchema = z.enum(CATEGORIES);
export const statusSchema = z.enum(STATUSES);
export const fpsSchema = z.literal(FRAME_RATES);
const id = z.string().min(1).max(255);
const coordinate = z.number().min(0).max(1);
export const pointSchema = z.object({ x: coordinate, y: coordinate });
export const regionSchema = pointSchema.extend({ width: coordinate, height: coordinate })
  .refine((region) => region.x + region.width <= 1.000000001 && region.y + region.height <= 1.000000001,
    'Region must fit inside the frame');
export const shapeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rect'), bounds: regionSchema }),
  z.object({ kind: z.literal('ellipse'), bounds: regionSchema }),
  z.object({ kind: z.literal('arrow'), from: pointSchema, to: pointSchema }),
  z.object({ kind: z.literal('freehand'), points: z.array(pointSchema).min(2).max(2_048) }),
  z.object({ kind: z.literal('pin'), at: pointSchema }),
]);

const noteFields = {
  versionId: id,
  issueKey: id,
  tInMs: z.number().nonnegative(),
  tOutMs: z.number().nonnegative(),
  frame: z.number().int().nonnegative(),
  region: regionSchema.nullable(),
  shape: shapeSchema.nullable(),
  body: z.string().trim().min(1).max(2_000),
  priority: prioritySchema,
  category: categorySchema,
};
function validTimeRange(note: { tInMs: number; tOutMs: number }) {
  return note.tOutMs >= note.tInMs;
}
export const noteInputSchema = z.object(noteFields)
  .refine(validTimeRange, { path: ['tOutMs'], message: 'Out time must follow in time' });
export const resolutionSchema = z.object({
  versionId: id,
  result: z.enum(['fixed', 'carried', 'verified', 'reopened', 'conflict']),
  at: z.iso.datetime(),
  frame: z.int().nonnegative().optional(),
  decision: z.object({ keptNoteId: id, rationale: z.string().min(1).max(2000) }).optional(),
});
export const noteSchema = z.object({
  ...noteFields,
  id,
  status: statusSchema,
  subtaskKey: id.optional(),
  authorAccountId: id,
  createdAt: z.iso.datetime(),
  parentNoteId: id.optional(),
  origin: z.object({ versionId: id, frame: z.int().nonnegative(), tInMs: z.number().nonnegative() }).optional(),
  history: z.array(resolutionSchema).default([]),
}).refine(validTimeRange, { path: ['tOutMs'], message: 'Out time must follow in time' });

export const versionSchema = z.object({
  id,
  assetId: id,
  label: z.string().min(1),
  sourceKind: z.enum(['bundled', 'attachment', 'local']),
  ref: z.string().min(1),
  fps: fpsSchema,
  durationMs: z.number().positive(),
  dropFrame: z.boolean().optional(),
  contentSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  width: z.int().positive().optional(),
  height: z.int().positive().optional(),
  captionsVtt: z.string().max(24_000).optional(),
  changeWindows: z.array(z.int().min(0).max(89)).max(90).nullable().optional(),
}).refine((version) => !version.dropFrame || version.fps === 29.97 || version.fps === 59.94, 'Drop-frame requires 29.97 or 59.94 fps');

export type Point = z.infer<typeof pointSchema>;
export type Region = z.infer<typeof regionSchema>;
export type Shape = z.infer<typeof shapeSchema>;
export type Note = z.infer<typeof noteSchema>;
export type NoteInput = z.infer<typeof noteInputSchema>;
export type Version = z.infer<typeof versionSchema>;
export type Category = z.infer<typeof categorySchema>;
export type Priority = z.infer<typeof prioritySchema>;
export type NoteStatus = z.infer<typeof statusSchema>;

export function shapeRegion(shape: Shape): Region {
  if ('bounds' in shape) return shape.bounds;
  const points = shape.kind === 'pin' ? [shape.at] : shape.kind === 'arrow' ? [shape.from, shape.to] : shape.points;
  const left = Math.min(...points.map((point) => point.x));
  const top = Math.min(...points.map((point) => point.y));
  const right = Math.max(...points.map((point) => point.x));
  const bottom = Math.max(...points.map((point) => point.y));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function needsWork(note: Pick<Note, 'status'>): boolean {
  return note.status === 'open' || note.status === 'carried';
}
