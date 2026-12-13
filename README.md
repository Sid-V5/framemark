# FrameMark

[![CI](https://github.com/Sid-V5/framemark/actions/workflows/ci.yml/badge.svg)](https://github.com/Sid-V5/framemark/actions/workflows/ci.yml)

FrameMark is a Forge app for Jira Cloud that lets Brand, Legal, and Product Marketing review video frame by frame inside the launch work item, carry unresolved notes across re-cuts without losing their Jira sub-task keys, and block Jira's release transition until the latest cut has every required sign-off and zero open P0 blockers.

Core video review makes zero external network calls (Runs on Atlassian eligible). Shared video cuts (browser-supported CFR H.264/VP9 MP4 up to 50 MiB; VFR and HEVC rejected cleanly), frame PNG snapshots, and approval records stay inside your Jira Cloud site (or local browser memory for local cuts); review metadata and SHA-256 cut signatures live in Forge SQL. Atlassian-hosted Rovo processes review text only when invoked, and external MCP clients receive requested review text only after a site admin enables MCP tool exposure.

## Product preview

| Re-cut triage (same Jira key after 2 s shift) | Frame-accurate review and approval gate |
| --- | --- |
| ![Deterministic re-cut triage matching shifted $18 price card](static/review-ui/screenshots/recut-triage.png) | ![Frame-accurate issue panel and approval gate in Jira light theme](static/review-ui/screenshots/issue-panel-light.png) |

## Why FrameMark vs. external proofing tools

Frame.io and Filestage compare video versions, and Ziflow can update Jira work items from external proofs. FrameMark differs in three ways built natively on Atlassian Forge:

1. **Zero external egress for embargoed launches:** Pre-release footage stays in Jira attachments (or local browser memory) and Forge SQL, without uploading unreleased pricing or product launches to third-party proofing clouds or buying extra seats for Legal and Brand.
2. **Jira sub-task keys survive re-cuts:** Deterministic browser-side perceptual fingerprinting with shot-boundary alignment matches shifted shots on Cut v2 and carries the exact Jira sub-task key forward with its origin timecode.
3. **Cryptographic Jira workflow gating:** A native `jira:workflowValidator` enforces zero open P0s and per-role sign-offs bound to the latest cut's ID and SHA-256 hash directly inside Jira's release transition.

## Getting started in Jira Cloud

1. Install FrameMark on a Jira Cloud site and open or create a **company-managed** project (required for workflow validators).
2. Open **FrameMark** in project navigation (under **More** on a new project), inspect **Project setup check**, click **Load launch demo**, then **Open review**.
3. Follow [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md) to publish **FrameMark approval gate** on a dedicated launch workflow transition in Jira's new workflow editor and run through the full loop (Cut v1 conflict -> Cut v2 auto-matched `$18` carry -> native Jira refusal -> Cut v3 fixes, 3 role sign-offs, native Jira acceptance, and attached SHA-256 approval record).
4. To test beyond the bundled demo, attach any browser-supported constant-frame-rate (CFR) H.264 MP4 up to **50 MiB** to a Jira work item and open it through **Add cut** (or drop a local video file directly into the player).

## Forge architecture

| Forge module | Key | Purpose |
| --- | --- | --- |
| `jira:projectPage` | `framemark-project` | Project review list, 6-point setup preflight, workflow gate setup guide, one-click demo loader |
| `jira:issuePanel` | `framemark-issue` | Frame-accurate video player, annotation canvas, re-cut triage, synchronized comparison, decision panel |
| `jira:workflowValidator` | `framemark-approval` | Blocks release transitions on work items with a registered cut when P0 blockers remain or required role sign-offs for the latest cut SHA-256 are missing; ordinary tasks without a cut and FrameMark note sub-tasks pass untouched |
| `sql` (MySQL) | `framemark-sql` | 24 schema migrations storing cuts, SHA-256 hashes, notes, role policies, signatures, locks, and Jira idempotency journals |
| `trigger` | `framemark-subtask-status` | Syncs native Jira sub-task Done/reopen transitions back to FrameMark (cleaning stale labels on reopen) while refusing unauthorized P0 closures with a comment; marking a note fixed in FrameMark also transitions the Jira sub-task to Done |
| `trigger` / `scheduledTrigger` | `framemark-init`, `framemark-demo-deleted`, `framemark-maintenance` | Schema migrations, demo cleanup on delete, and hourly `privacy.reportPersonalData` account cleanup |
| `rovo:agent` + 5 `action`s | `cut-director` | Reconciles conflicting notes, cites cut/timecode/sub-task keys, checks linked Confluence guidelines with caller permissions, drafts editor fix lists |
| `rovo:mcp` | `framemark-tools` | Exposes the same 5 review actions via the Atlassian MCP server (`https://mcp.atlassian.com/forge/<app-uuid>`) with an open-source [skills/SKILL.md](skills/SKILL.md) |

## Atlassian MCP server (`rovo:mcp`) and agent skill

FrameMark exposes all five review actions (`get_review_notes`, `detect_note_conflicts`, `check_guidelines`, `draft_editor_fix_list`, `mark_note_status`) through Atlassian's managed Forge MCP server (`rovo:mcp`, key `framemark-tools`), paired with a portable [skills/SKILL.md](skills/SKILL.md) file for external AI agents (Codex CLI, Claude Code, Cursor, VS Code).

1. Enable external tools for FrameMark under **Atlassian Administration -> Apps -> Sites -> [Your Site] -> Connected apps -> FrameMark -> Tools -> Expose tools to MCP-compatible apps**.
2. Connect your MCP client via OAuth 2.1 to `https://mcp.atlassian.com/forge/6a2ac37f-8d70-4552-98b0-4fd1f9459d47` (or your own Forge app UUID).
3. Load [skills/SKILL.md](skills/SKILL.md) so the agent preserves SMPTE timecodes, checks Confluence guidelines with caller permissions (`api.asUser()`), and confirms before mutating note status.

## Key capabilities

- **Frame-accurate playback and QC:** SMPTE timecodes (`23.976`, `24`, `25`, `29.97` NDF/DF, `30`, `50`, `59.94` NDF/DF, `60` fps), `,`/`.` single-frame stepping, `J`/`K`/`L` shuttle, `I`/`O` range markers, Web Audio waveform + dead-air detection, WebVTT caption reading-speed and legal-super checks, and synchronized **Wipe**, **Side by side**, and **Onion skin** comparison.
- **Signal over sub-task spam:** P0 and P1 notes automatically create Jira sub-tasks with attached frame PNGs (or fall back to parent comments + PNG if sub-tasks are unavailable); P2 and P3 notes stay in FrameMark unless **Track in Jira** is selected.
- **Deterministic re-cut triage:** Computes 64-bit luma + RGB fingerprints in the browser, aligns shot boundaries by binary search, and runs localized bounding-box pixel diffs (including ellipse masks) without ML or external calls.
- **Editor handoff:** Downloads Premiere Pro marker CSV, DaVinci Resolve EDL (CMX3600 with Resolve priority colors), Review CSV, and Markdown fix list with `00:00:00:00` or `01:00:00:00` start timecode.

## Verification and performance

- **Automated tests (`npm test`):** 108 passing tests verified in GitHub Actions CI: 52 core Vitest tests (99.46% statement coverage, 90.54% branch coverage), 34 Forge handler tests (+1 opt-in SQL/REST counter) against local SQLite with mocked Jira/Forge boundaries, and 22 Playwright UI tests across 340 to 1000 px in light and dark themes.
- **Live Cloud verification:** Passes `forge lint` (0 issues) and `forge eligibility --environment production` (Runs on Atlassian). Live native workflow gating, SHA-256 approval record verification, fresh unfamiliar MP4 imports, live Rovo Cut Director + Confluence guideline resolution (`api.asUser()`), and external OAuth 2.1 Atlassian MCP execution (`skills/SKILL.md`) are verified on Atlassian Cloud.
- **Performance:** See [docs/PERF.md](docs/PERF.md) for bundle sizes, playback render probes, SQL/REST call counts, and 50 MiB chunked download tests.

## Run locally (standalone preview)

The standalone preview uses the bundled Coverline Desk cuts and an in-memory review API (edits reset on full page reload). Requires Node.js 22.12+.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite, click **Load launch demo**, then **Open review** (or open `/issue-panel.html?issue=VDK-24` directly).

```sh
npx playwright install chromium
npm test
npm run build:forge
```

## Regenerate demo assets

```sh
npm run generate:demo
```

Requires FFmpeg with FreeType (`drawtext`), `drawbox`, `boxblur`, `libx264`, `libvpx-vp9`, and `libvorbis`. Renders three 30-second 1280 x 720 24 fps cuts (all under 1 MB) for the fictional Veyldock Systems Coverline Desk launch:

| Cut v1 timecode | Seeded issue |
| --- | --- |
| `00:00:04:12` | Title card misspells "Coverlien Desk" (P1). |
| `00:00:09:00` | Screen recording exposes fictional `jordan.lee@example.com` and `#support-escalations` (P0). |
| `00:00:12:00` | Caption misspells "ticktes" at 23.3 chars/sec against a 20 cps limit (P2). |
| `00:00:21:00` | Beta disclaimer lasts 0.75 s; Legal requires 3 s (P0) while Creative asks to remove it (P2 conflict). |
| `00:00:22:00` | Price card shows `$18` per seat/month instead of the Jira brief's approved `$24` (P0). |
| `00:00:24:00` | Music drops out for 2 seconds of silence before the end card (P1). |

Cut v2 fixes the title, privacy blur, caption, disclaimer timing, and audio, but shifts the `$18` price card two seconds earlier (`00:00:20:00`) and introduces a wrong CTA URL at `00:00:26:00`. Cut v3 fixes the price (`$24`) and CTA URL (`veyldock.example/coverline-desk`).

## Documentation

- [Walkthrough](docs/WALKTHROUGH.md)
- [Deploy and Marketplace variants](docs/DEPLOY.md)
- [Performance measurements](docs/PERF.md)
- [External MCP skill](skills/SKILL.md)
- [Privacy](https://sid-v5.github.io/framemark/privacy.html) · [Security](https://sid-v5.github.io/framemark/security.html) · [Support](https://sid-v5.github.io/framemark/support.html) · [Terms](https://sid-v5.github.io/framemark/terms.html)
- [MIT License](LICENSE)

## Credits

- Veyldock Systems, Coverline Desk, video artwork, music bed, captions, and seed notes are original demo material generated by `demo-assets/generate.mjs`.
- Built with [React](https://react.dev/), [Vite](https://vite.dev/), [TypeScript](https://www.typescriptlang.org/), [Zod](https://zod.dev/), [Lucide](https://lucide.dev/license), and [FFmpeg](https://ffmpeg.org/).
