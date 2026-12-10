# FrameMark architecture summary (Codegeist 2026)

**Category:** Apps for Business Teams (Brand, Legal, Product Marketing, Creative Ops).
**Summary:** Frame-accurate video review and native release gating inside Jira Cloud. Notes pin to SMPTE timecodes, P0/P1 blockers create Jira sub-tasks with annotated frame PNGs, deterministic browser-side fingerprinting carries notes across re-cuts without losing their Jira key, a `jira:workflowValidator` refuses release transitions until the latest cut is signed off by all required roles with zero open P0s, and Rovo Cut Director reconciles conflicting notes against linked Confluence guidelines.

## Judge path (company-managed Jira Cloud site, no Confluence/Rovo required)

1. Install via the production sharing link on a Jira Cloud site with a disposable company-managed project.
2. Open **FrameMark** in project navigation (under **More** on a new project), check **Project setup check**, click **Load launch demo**, and open the review work item.
3. Publish **FrameMark approval gate** under **Validate details** on the release transition in Jira's new workflow editor (dedicated workflow for video reviews).
4. Replay Cut v1 (draw annotation -> sub-task + PNG, resolve Legal vs Creative conflict), Cut v2 (confirm `$18` shift from `00:00:22:00` to `00:00:20:00` keeping the same Jira key, observe native Jira refusal), and Cut v3 (clear P0s, sign Brand/Legal/Product Marketing, observe native Jira acceptance, attach Markdown approval record).
5. Optionally attach any browser-supported CFR H.264 MP4 up to 50 MiB to another work item, export Premiere CSV or DaVinci Resolve EDL (`00:00:00:00` or `01:00:00:00`), or test **Ask Cut Director** on a Rovo + Confluence site.

## Repository layout

```
framemark/
  packages/core/        pure TS (timecode, EDL/CSV/Markdown export, caption QC, conflict detection,
                        shot matching, region diff, MP4/MOV header inspection, approval rules & record)
  static/review-ui/     Vite + React + TS Custom UI (project page + issue panel, custom light/dark CSS tokens)
  src/                  Forge backend (resolvers, workflow validator, sub-task sync trigger, Rovo actions,
                        SQL migrations, preflight, approval setup, GDPR privacy cleanup)
  demo-assets/          FFmpeg generator and 3 bundled 30 s Coverline Desk demo cuts, VTT captions, posters, seed notes
  manifests/            template.yml + judge.json / marketplace.json (generated into manifest.yml via scripts/variant.mjs)
  skills/SKILL.md       Atlassian MCP client instructions for rovo:mcp tools
  site/                 GitHub Pages privacy, terms, and support pages
```

## Runtime design

- **UI to backend:** `@forge/bridge invoke`; standalone mode (`npm run dev`) uses `mock-api.ts` for fast local development and Playwright UI verification.
- **Storage:** Forge SQL (MySQL, 24 migrations in `src/schema.ts`), including `asset`, `version`, `note`, `reply`, `audit`, `operation_lock`, `jira_create`, `privacy_report`, `sign_off`, `role_signature`, and `role_subject`. Display names are never stored in SQL; `maintenance.ts` runs hourly `privacy.reportPersonalData` cleanup.
- **Video sources:** (a) bundled VP9 WebM demo cuts in static resources; (b) Jira video attachments up to 50 MiB streamed via 320 KiB chunks through `requestJira` and hashed with SHA-256 server-side; (c) local drag-and-drop video via `URL.createObjectURL` (SHA-256 hashed in the browser, never uploaded externally).
- **Workflow validator:** `jira:workflowValidator` (`src/validator.ts`) passes FrameMark's own note sub-tasks, checks caller Jira access, compares two Forge SQL snapshots around the check, and enforces zero open/unverified P0s plus all required role sign-offs for the latest cut's SHA-256.
- **Sub-task sync:** `avi:jira:updated:issue` (`src/subtask-status.ts`) syncs Done/reopen status changes back to FrameMark and keeps P0s open (posting a comment) if closed by an unauthorized user.
- **Rovo and MCP:** `rovo:agent` (`cut-director`) and `rovo:mcp` (`framemark-tools`) share five actions: `get_review_notes`, `detect_note_conflicts`, `check_guidelines`, `draft_editor_fix_list`, and `mark_note_status`.
- **Distribution:** Judge registration (`manifests/judge.json`) stays on Forge Sharing for judges. Any Atlassian Marketplace submission uses a separate registration (`manifests/marketplace.json`) so the judge sharing link is never disabled.
