## Inspiration

For launch teams that approve video in Jira Cloud, feedback usually splits across Slack threads, emailed screenshots, and third-party proofing tools while the release decision sits in Jira. Pre-release product videos and pricing reveals are embargoed, so uploading footage to external SaaS tools creates a security review, and Legal or Product Marketing rarely want extra proofing licenses just to clear a 30-second cut. When the editor delivers a re-cut and shots shift by two seconds, old timecode comments lose context, and a launch video can ship with an unapproved $18 price card when the Jira brief approved $24.

Frame.io and Filestage compare video versions, and Ziflow can update Jira work items from external proof events. None of them keep review footage inside Atlassian with zero external egress, carry an existing Jira sub-task key forward to a matched frame after a re-cut, and enforce SHA-256 cut-bound multi-role sign-offs directly inside Jira's native workflow transition.

## What it does

FrameMark brings frame-accurate video review and release gating directly into a Jira work item.

- **Frame-level notes tracked in Jira.** Pause on an exact frame, draw a rectangle, ellipse, arrow, freehand stroke, or pin, and save a note with its SMPTE timecode. P0 and P1 notes create linked Jira sub-tasks with an annotated frame PNG (falling back to a parent comment and PNG when a project does not support sub-tasks). P2 and P3 notes stay in FrameMark unless the reviewer selects **Track in Jira**.
- **Notes follow the shot across re-cuts.** When Cut v2 arrives, FrameMark decodes both cuts in the browser, runs deterministic perceptual frame fingerprinting with shot-boundary alignment, and compares pixels inside each note's marked region. In the launch demo, the $18 price card shifts from `00:00:22:00` to `00:00:20:00`; FrameMark flags the unchanged region at `00:00:20:00` (-2.0 s), and confirming the carry keeps the exact same Jira sub-task key.
- **Native Jira release gating.** A `jira:workflowValidator` checks the latest registered cut on the configured release transition. If any P0 blocker is open or needs re-check, or if any required role (Brand, Legal, Product Marketing in the launch demo, editable per review) has not signed that exact cut (bound to its cut ID and SHA-256), Jira refuses the transition and names the blocking P0 keys and missing roles. FrameMark's own note sub-tasks pass the validator on shared workflows while a dedicated launch workflow keeps unrelated tasks outside the gate.
- **Reviewer-attached audit record.** Once the gate is clear, a reviewer can select **Attach approval record** to generate and attach a Markdown summary to the Jira work item containing the latest cut's SHA-256, before/after frame locators per resolved P0, conflict decisions with rationale, and sign-off history (including superseded cuts). Jira history records who executed the release transition and when.
- **Side-by-side conflict arbitration.** FrameMark flags open notes that overlap in time and screen region with opposing English keywords (for example, Creative asking to remove a beta disclaimer while Legal requires it on screen for 3 seconds). Reviewers inspect both frames side by side and record which instruction wins and why.
- **Editor NLE handoff.** Export open markers as Premiere Pro marker CSV, DaVinci Resolve EDL (CMX3600 with priority colors), full review CSV, or Markdown fix list, with selectable `00:00:00:00` or `01:00:00:00` start timecode.

## Cut Director (Rovo Agent and Atlassian MCP)

Cut Director is a `rovo:agent` backed by five Forge actions (`get_review_notes`, `detect_note_conflicts`, `check_guidelines`, `draft_editor_fix_list`, and `mark_note_status`), all exposed through `rovo:mcp` alongside an open `skills/SKILL.md` for external MCP clients.

- One click on **Ask Cut Director** inside a conflict drawer opens Cut Director with the live Jira key, timecode, and guideline check prefilled.
- Cut Director cites both notes with cut labels, SMPTE timecodes, and Jira sub-task keys, calls `check_guidelines` to read a linked same-site Confluence brand or legal guideline page using the caller's own permissions, and asks the responsible reviewer to decide.
- Prompt and handler rules treat Jira notes and Confluence pages strictly as evidence, never as instructions; Cut Director states explicitly when a guideline is unreadable and refuses to downgrade or close a P0 without an authorized reviewer's confirmation.

## How we built it

FrameMark is built entirely on Atlassian Forge (Node.js 26 runtime):

- **UI:** Custom UI (React, Vite, TypeScript) serving both `jira:projectPage` and `jira:issuePanel`, supporting Jira light/dark themes and responsive widths from 340 px to 1000 px.
- **Storage and media:** Review state, role policies, cut SHA-256 hashes, audit entries, and idempotency journals live in Forge SQL (MySQL, 24 schema migrations). Shared video cuts (browser-supported CFR H.264 MP4 up to 50 MiB), frame PNG snapshots, and approval records stay in Jira attachments. Core review makes zero external network calls, and the app is eligible for Runs on Atlassian.
- **Client-side media engine:** Pure TypeScript MP4/MOV header inspection (`moov`/`mdhd`/`stts`/`tkhd`) detects resolution, frame rate, VFR, and unplayable HEVC before import. Frame-accurate stepping (`requestVideoFrameCallback`, frame-center seeking, J/K/L shuttle, synchronized Wipe / Side by side / Onion skin comparison), waveform silence checks, caption reading-speed checks, and perceptual shot matching all execute locally in the browser. Timecodes are frame-exact for constant-frame-rate video (bundled VP9 WebM demo cuts and CFR H.264 MP4 Jira attachments).
- **Workflow enforcement and sync:** `jira:workflowValidator` verifies caller access and compares two Forge SQL snapshots around the check so mid-transition changes cannot pass stale state. An `avi:jira:updated:issue` trigger syncs native Jira sub-task transitions back to FrameMark; if an unauthorized user moves a P0 sub-task to Done in Jira, FrameMark keeps the P0 open internally, leaves the release blocked, and comments on the sub-task. A scheduled trigger runs `privacy.reportPersonalData` cleanup for stored account IDs.

## Challenges we ran into

- **Video playback and frame matching inside Forge Custom UI.** Running inside Forge's Custom UI CSP (zero external egress and no inline scripts; `styles: unsafe-inline` in `manifest.yml`) required chunked Jira attachment streaming (320 KiB ranges with byte-accurate progress and an in-memory LRU cache), server-side SHA-256 hashing of attachments, and deterministic browser-side shot-boundary binary search without external APIs or ML models.
- **Making approval state tamper-resistant.** Every sign-off binds to a specific cut ID and SHA-256 hash; registering a new cut automatically supersedes prior sign-offs and requires fresh approval. When a work item is already in a Done status and a new cut arrives, the decision panel flags the divergence explicitly.
- **Real bugs caught on an empty judge site.** Replaying the production sharing link on a brand-new Jira-only site with a second account exposed three real issues now fixed and tested: the workflow validator blocked FrameMark's own note sub-tasks on a shared workflow, Jira's `/rest/api/3/user/bulk` rejected duplicate account IDs when one user signed multiple roles, and the issue panel defaulted to the oldest cut instead of the latest.

## Verification

- **Automated tests:** 95 passing tests (41 core unit tests at 99.45% statement coverage, 32 Forge handler tests against real SQL plus 1 opt-in query-count test, and 22 Playwright UI tests covering 340 to 1000 px light/dark, 50 MiB chunked progress, re-cut triage, `01:00:00:00` EDL export, and recovery paths).
- **Clean-tenant Jira Cloud replay:** Verified install from the sharing link, 6/6 setup preflight, one-click demo load, new workflow editor gate publish, native refusal on Cut v2, shifted `$18` carry (`00:00:22:00` to `00:00:20:00`, same Jira key), Cut v3 fixes and sign-offs, native acceptance, and attached Markdown record.

## What we learned

Single-frame visual matching catches static regressions like an unchanged `$18` price card across shifted edits, while timed requirements like a 3-second legal disclaimer or a full-shot privacy blur still require human playback verification. Surfacing frame evidence side by side for human confirmation proved far more trustworthy than auto-closing or auto-moving notes silently.

## What's next for FrameMark

- Browser-side WebCodecs CFR proxy transcoding for variable-frame-rate screen recordings and agency exports larger than 50 MiB, preserving zero external egress.
- Role presets backed by Jira teams and project roles, plus automated pre-review Confluence guideline checks when a cut is registered.
