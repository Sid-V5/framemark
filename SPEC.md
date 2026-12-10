# FrameMark, frame-accurate video review inside Jira (Codegeist 2026)

**Category:** Apps for Business Teams (marketing, creative ops, agencies, product-launch, game studios).
**One-liner:** Review video cuts frame-by-frame inside the Jira work item. Draw on the frame, every note becomes trackable work,
compare Cut v1 vs v2 with a wipe slider, export markers straight to Premiere/Resolve, and let the Rovo "Cut Director"
reconcile conflicting stakeholder notes against your brand & legal guidelines.

**Problem:** Teams plan launches in Jira but review video in Frame.io/Filestage ($15–40/user/mo), then copy timecoded notes
back into tickets by hand. Notes lose context ("which frame?"), contradict each other (Legal vs Brand), and nobody knows if v2 fixed v1's notes.

## Judge path (must work on a plain Jira site, no JSM/Confluence/Rovo required, < 60 s)
1. Open project page **FrameMark** → click **Load launch demo** → creates project-scoped demo work item(s) "Coverline Desk launch video" with Cut v1 & v2 (bundled clips) + 6 seeded notes.
2. Open the work item → **FrameMark panel**: player, timeline with note markers, waveform, captions track.
3. Scrub to a frame, draw a box → type note → **Create** → a real Jira sub-task is created, linked to timecode + region, with PNG frame snapshot attached.
4. Switch to **Compare v1 ↔ v2** (wipe slider / side-by-side, synced) → mark v1 notes as fixed/still-present.
5. **Export markers** → download Premiere CSV / Resolve EDL (CMX3600) of open notes.
6. Try transitioning to "Approved" with an open P0 note → blocked by workflow validator with a clear message.
7. (If Rovo) Ask Cut Director "What must the editor fix before v3?" → conflict-aware fix list with timecodes.

## Architecture
```
framemark/
  packages/core/        pure TS, no Forge imports, vitest (timecode, EDL/CSV export, caption QC, conflict detection, approval rules)
  static/review-ui/     Vite + React 18 + TS Custom UI (issue panel + project page entry points), @atlaskit tokens/components
  src/                  Forge backend (resolvers, triggers, validator, rovo actions, connector, SQL migrations)
  demo-assets/          generated demo clips (v1, v2), VTT captions, and posters generated with FFmpeg
  manifest.yml
```
- **UI ↔ backend** via `@forge/bridge invoke`; UI must also run standalone (`npm run dev`) with a mock bridge adapter for fast iteration and screenshots.
- **Storage:** Forge SQL tables: `asset(id, issue_key, title)`, `version(id, asset_id, label, source_kind[bundled|attachment|local], ref, fps, duration_ms)`,
  `note(id, version_id, issue_key, subtask_key, t_in_ms, t_out_ms, frame, region_json, shape_json, body, priority P0-P3, category[brand|legal|caption|edit|audio|color], status[open|fixed|wontfix|carried], author_account_id, created_at)`,
  `reply(...)`, `audit(...)`. Never store display names (look up at render). Personal-data reporting cleanup job.
- **Video sources:** (a) bundled demo clips in static resources; (b) video already attached to the Jira issue (fetch via `requestJira` → Blob → object URL; verify size limits); (c) local drag-drop file → `URL.createObjectURL` (review without upload; notes still saved). CSP: `blob:` for media/img.
- **Frame accuracy:** fps per version; display SMPTE `HH:MM:SS:FF`; step ±1 frame (`,`/`.` keys), J/K/L shuttle, `requestVideoFrameCallback` where available; seek to frame center `(f+0.5)/fps`.
- **Annotation canvas:** rect, ellipse, arrow, freehand, pin; normalized coords (0–1) so they scale; color per category; ghosting of nearby notes.
- **Compare:** two synced `<video>`s, wipe (clip-path) + side-by-side + onion-skin opacity; v1 notes listed with "Fixed in v2?" toggles; a carried-over note keeps its history.
- **Waveform:** decode audio with Web Audio API (bundled/local) → peaks → canvas; silence/dead-air detection.
- **Caption QC (core):** reading speed > 17 cps (configurable), min duration < 1 s, line length > 42, overlaps, gaps; plus "legal super must be on screen ≥ N s" rule.
- **Export (core):** Premiere marker CSV, DaVinci Resolve EDL (CMX3600 with `|C:ResolveColorBlue |M:note |D:1` comment lines), plain CSV, Markdown fix list.
- **Workflow validator:** `jira:workflowValidator` blocks transition to statuses configured as "approved" while open P0 notes exist on the latest version.
- **Rovo "Cut Director" agent** (`rovo:agent` + `action`s): `get_review_notes`, `detect_note_conflicts` (overlapping time/region with opposing intents, detected in core and explained by Cut Director), `check_guidelines` (reads a Confluence brand/legal guideline page if linked), `draft_editor_fix_list`, `mark_note_status`. Agentic actions write back to Jira.
- **MCP:** `rovo:mcp` exposing the same actions + open-source `SKILL.md` (e.g. an editor's Claude pulls markers into Resolve).
- **Distribution:** App ID #1 "FrameMark" (Sharing link for judges, never licensed). App ID #2 "FrameMark for Jira" (Jira-only, Marketplace submission for review ticket).

## Demo content (IP-clean)
Two 30-second cuts for Coverline Desk, a support handoff add-on from fictional Veyldock Systems. Render at 1280 × 720 and 24 fps with FFmpeg.
Cut v1 has a product name typo, a customer email and internal Slack channel in the screen recording, a 23.3 characters-per-second caption with a typo, a 0.75-second beta disclaimer, an $18 price card against approved pricing of $24 per seat per month, and 2 seconds of dead air before the end card.
Cut v2 fixes the title, privacy, caption, disclaimer and audio issues. It keeps the wrong price, moves the price card 2 seconds earlier and adds an incorrect URL at 00:00:26:00.

## Quality bar
Feels like a Marketplace vendor product (Frame.io-grade): dark player chrome, keyboard shortcuts, empty/loading/error states, light+dark Jira themes, a11y labels, no console errors.
Core lib ≥ 90% test coverage. UI smoke-tested with Playwright in standalone mode.
