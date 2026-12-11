# FrameMark performance

## Baseline

Measured before application changes with Node 26.15.0 and Chromium on Windows. Asset sizes are exact bytes from the Forge build. Gzip uses Node zlib defaults on each file. The static total sums the complete manifest resource directory, including media and HTML.

| Forge static asset | Raw bytes | Gzip bytes |
| --- | ---: | ---: |
| assets/app-Bv0ikhRA.js | 264858 | 82927 |
| assets/app-Dg2EXmf2.css | 31397 | 7602 |
| assets/iframe-resizer-D35m0fNS.js | 29169 | 10198 |
| assets/issue-poo-afht.js | 49 | 69 |
| assets/out-DwEoc-a0.js | 61177 | 17828 |
| assets/project-C1xtQ3Kz.js | 51 | 71 |
| assets/review-Cji84hE2.js | 80580 | 26376 |
| demo/coverline-desk-v1.mp4 | 319550 | 250789 |
| demo/coverline-desk-v1.png | 120999 | 116891 |
| demo/coverline-desk-v1.vtt | 445 | 264 |
| demo/coverline-desk-v1.webm | 419864 | 374192 |
| demo/coverline-desk-v2.mp4 | 308959 | 237857 |
| demo/coverline-desk-v2.png | 120999 | 116891 |
| demo/coverline-desk-v2.vtt | 445 | 260 |
| demo/coverline-desk-v2.webm | 410413 | 363112 |
| demo/coverline-desk-v3.mp4 | 308132 | 237003 |
| demo/coverline-desk-v3.png | 120999 | 116891 |
| demo/coverline-desk-v3.vtt | 445 | 259 |
| demo/coverline-desk-v3.webm | 411130 | 363282 |
| demo/fingerprints.json | 445 | 274 |
| demo/lumo-v1.mp4 | 667525 | 605509 |
| demo/lumo-v1.png | 145030 | 144357 |
| demo/lumo-v1.vtt | 446 | 274 |
| demo/lumo-v1.webm | 596790 | 562259 |
| demo/lumo-v2.mp4 | 666659 | 604430 |
| demo/lumo-v2.png | 145030 | 144357 |
| demo/lumo-v2.vtt | 446 | 273 |
| demo/lumo-v2.webm | 596767 | 561449 |
| demo/notes.json | 5393 | 1053 |
| index.html | 540 | 324 |
| issue-panel.html | 533 | 317 |
| Deployed static total | 5835265 | 4947638 |

| Cold navigation | Initial JavaScript raw bytes | Initial JavaScript gzip bytes | Context calls | Theme calls |
| --- | ---: | ---: | ---: | ---: |
| project | 326086 | 100826 | 2 | 2 |
| issue | 406664 | 127200 | 2 | 2 |

- project loads assets/app-Bv0ikhRA.js, assets/out-DwEoc-a0.js, assets/project-C1xtQ3Kz.js.
- issue loads assets/app-Bv0ikhRA.js, assets/issue-poo-afht.js, assets/out-DwEoc-a0.js, assets/review-Cji84hE2.js.

Initial JavaScript counts completed script requests through ready UI and network idle in a fresh Chromium context with the production Forge bundle and a local bridge fixture. The issue fixture loads one bundled cut and invokes getReview once.

| Handler fixture | SQL executions | Jira REST | Confluence REST |
| --- | ---: | ---: | ---: |
| loadDemo | 42 | 21 | 0 |
| getReview | 5 | 5 | 0 |
| listReviews | 13 | 2 | 0 |
| createNote P3 local | 7 | 2 | 0 |
| createNote P1 tracked with PNG | 12 | 7 | 0 |
| checkApproval | 2 | 4 | 0 |
| validateApproval | 2 | 0 | 0 |
| getReviewNotes | 6 | 5 | 0 |
| detectConflicts | 5 | 5 | 0 |
| draftFixList | 6 | 5 | 0 |
| checkGuidelines | 0 | 1 | 1 |
| markNoteStatus | 7 | 4 | 0 |

The fixture executes the real SQL against in-memory SQLite and counts Forge SQL and REST calls around each invocation. listReviews uses 12 visible reviews. getReview and checkApproval use three distinct assigned accounts. loadDemo starts with an empty project.

| Playback probe | Total | Per second |
| --- | ---: | ---: |
| ReviewSession | 70 | 23.32 |
| Timeline | 70 | 23.32 |
| NotesPanel | 70 | 23.32 |
| Window keydown registrations | 70 | 23.32 |

A test-only Vite transform counts React function renders during 3,001.4 ms of forward playback at 1x. The media clock advanced 2.944 seconds. The probe counts new registrations on window during the same interval.

| Command or suite | Duration | Result |
| --- | ---: | --- |
| npm test wall time | 31.090 s | 68 passed |
| Core Vitest | 0.776 s | 40 passed |
| Forge Vitest | 0.926 s | 16 passed |
| Playwright | 24.3 s | 12 passed |
| npm run build:forge wall time | 8.893 s | Passed |

Captured eight project screenshots and eight issue panel screenshots with the Forge bridge fixture, plus eight standalone issue panel screenshots. Each matrix covers 340, 480, 760, and 1000 px in light and dark.

## Before and after

Gain is the reduction from baseline. Negative values show increases. A baseline of zero has no percentage gain. Timing rows are individual local runs and include run-to-run variation.

| Metric | Before | After | Gain |
| --- | ---: | ---: | ---: |
| Project initial JavaScript raw bytes | 326,086 | 222,526 | 31.76% |
| Project initial JavaScript gzip bytes | 100,826 | 70,497 | 30.08% |
| Issue panel initial JavaScript raw bytes | 406,664 | 404,949 | 0.42% |
| Issue panel initial JavaScript gzip bytes | 127,200 | 126,577 | 0.49% |
| Deployed static raw bytes | 5,835,265 | 3,555,319 | 39.07% |
| Deployed static gzip bytes | 4,947,638 | 3,009,859 | 39.17% |
| getContext calls on project mount | 2 | 1 | 50.00% |
| getContext calls on issue mount | 2 | 1 | 50.00% |
| enableTheming calls on project mount | 2 | 1 | 50.00% |
| enableTheming calls on issue mount | 2 | 1 | 50.00% |
| getReview calls on issue mount | 1 | 1 | 0.00% |
| ReviewSession renders/s | 23.32 | 0.00 | 100.00% |
| NotesPanel renders/s | 23.32 | 0.00 | 100.00% |
| Timeline renders/s | 23.32 | 0.00 | 100.00% |
| Window keydown registrations during playback | 70 | 0 | 100.00% |
| npm test wall time (s) | 31.090 | 29.791 | 4.18% |
| Core Vitest (s) | 0.776 | 0.805 | -3.74% |
| Forge Vitest (s) | 0.926 | 0.997 | -7.67% |
| Playwright (s) | 24.300 | 22.900 | 5.76% |
| npm run build:forge wall time (s) | 8.893 | 9.216 | -3.63% |

- Project JavaScript after the change loads assets/app-BbYEJahV.js, assets/out-B2V7-xOL.js, assets/project-FORyvMys.js.
- Issue panel JavaScript after the change loads assets/app-BbYEJahV.js, assets/issue-Cp2nQfxK.js, assets/out-B2V7-xOL.js, assets/review-CrvwyUwg.js.

The issue panel still needs the review and validation code. Moving that code off the project entry accounts for the larger savings on the project page.

The after probe observed 3,014.4 ms of forward playback and 2.958 seconds of media progress. ReviewSession, NotesPanel, and Timeline rendered zero times in that window. The player, scrubber, playhead, and composer time still subscribe to video frame updates.

### Forge static resource inventory

Hashed chunks are matched by their logical entry. Filenames below are from the after build or the baseline for removed files. Byte counts cover the full static resource in the manifest.

| Asset | Raw before | Raw after | Raw gain | Gzip before | Gzip after | Gzip gain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| assets/app-BbYEJahV.js | 264,858 | 161,298 | 39.10% | 82,927 | 52,594 | 36.58% |
| assets/app-BPiI7BaM.css | 31,397 | 29,829 | 4.99% | 7,602 | 7,358 | 3.21% |
| assets/iframe-resizer-0YSl48p-.js | 29,169 | 29,169 | 0.00% | 10,198 | 10,199 | -0.01% |
| assets/issue-Cp2nQfxK.js | 49 | 49 | 0.00% | 69 | 69 | 0.00% |
| assets/out-B2V7-xOL.js | 61,177 | 61,177 | 0.00% | 17,828 | 17,832 | -0.02% |
| assets/project-FORyvMys.js | 51 | 51 | 0.00% | 71 | 71 | 0.00% |
| assets/review-CrvwyUwg.js | 80,580 | 182,425 | -126.39% | 26,376 | 56,082 | -112.63% |
| demo/coverline-desk-v1.mp4 (removed) | 319,550 | 0 | 100.00% | 250,789 | 0 | 100.00% |
| demo/coverline-desk-v1.png | 120,999 | 120,999 | 0.00% | 116,891 | 116,891 | 0.00% |
| demo/coverline-desk-v1.vtt | 445 | 445 | 0.00% | 264 | 264 | 0.00% |
| demo/coverline-desk-v1.webm | 419,864 | 419,864 | 0.00% | 374,192 | 374,192 | 0.00% |
| demo/coverline-desk-v2.mp4 (removed) | 308,959 | 0 | 100.00% | 237,857 | 0 | 100.00% |
| demo/coverline-desk-v2.png | 120,999 | 120,999 | 0.00% | 116,891 | 116,891 | 0.00% |
| demo/coverline-desk-v2.vtt | 445 | 445 | 0.00% | 260 | 260 | 0.00% |
| demo/coverline-desk-v2.webm | 410,413 | 410,413 | 0.00% | 363,112 | 363,112 | 0.00% |
| demo/coverline-desk-v3.mp4 (removed) | 308,132 | 0 | 100.00% | 237,003 | 0 | 100.00% |
| demo/coverline-desk-v3.png | 120,999 | 120,999 | 0.00% | 116,891 | 116,891 | 0.00% |
| demo/coverline-desk-v3.vtt | 445 | 445 | 0.00% | 259 | 259 | 0.00% |
| demo/coverline-desk-v3.webm | 411,130 | 411,130 | 0.00% | 363,282 | 363,282 | 0.00% |
| demo/fingerprints.json (removed) | 445 | 0 | 100.00% | 274 | 0 | 100.00% |
| demo/lumo-v1.mp4 (removed) | 667,525 | 0 | 100.00% | 605,509 | 0 | 100.00% |
| demo/lumo-v1.png | 145,030 | 145,030 | 0.00% | 144,357 | 144,357 | 0.00% |
| demo/lumo-v1.vtt | 446 | 446 | 0.00% | 274 | 274 | 0.00% |
| demo/lumo-v1.webm | 596,790 | 596,790 | 0.00% | 562,259 | 562,259 | 0.00% |
| demo/lumo-v2.mp4 (removed) | 666,659 | 0 | 100.00% | 604,430 | 0 | 100.00% |
| demo/lumo-v2.png | 145,030 | 145,030 | 0.00% | 144,357 | 144,357 | 0.00% |
| demo/lumo-v2.vtt | 446 | 446 | 0.00% | 273 | 273 | 0.00% |
| demo/lumo-v2.webm | 596,767 | 596,767 | 0.00% | 561,449 | 561,449 | 0.00% |
| demo/notes.json (removed) | 5,393 | 0 | 100.00% | 1,053 | 0 | 100.00% |
| index.html | 540 | 540 | 0.00% | 324 | 322 | 0.62% |
| issue-panel.html | 533 | 533 | 0.00% | 317 | 321 | -1.26% |
| Deployed static total | 5,835,265 | 3,555,319 | 39.07% | 4,947,638 | 3,009,859 | 39.17% |

### Handler call counts

| Handler fixture | SQL before | SQL after | SQL gain | Jira before | Jira after | Jira gain | Confluence before | Confluence after | Confluence gain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| loadDemo | 42 | 42 | 0.00% | 21 | 14 | 33.33% | 0 | 0 | n/a |
| getReview | 5 | 4 | 20.00% | 5 | 3 | 40.00% | 0 | 0 | n/a |
| listReviews | 13 | 2 | 84.62% | 2 | 2 | 0.00% | 0 | 0 | n/a |
| createNote P3 local | 7 | 7 | 0.00% | 2 | 2 | 0.00% | 0 | 0 | n/a |
| createNote P1 tracked with PNG | 12 | 12 | 0.00% | 7 | 6 | 14.29% | 0 | 0 | n/a |
| checkApproval | 2 | 1 | 50.00% | 4 | 2 | 50.00% | 0 | 0 | n/a |
| validateApproval | 2 | 1 | 50.00% | 0 | 0 | n/a | 0 | 0 | n/a |
| getReviewNotes | 6 | 4 | 33.33% | 5 | 1 | 80.00% | 0 | 0 | n/a |
| detectConflicts | 5 | 3 | 40.00% | 5 | 1 | 80.00% | 0 | 0 | n/a |
| draftFixList | 6 | 4 | 33.33% | 5 | 1 | 80.00% | 0 | 0 | n/a |
| checkGuidelines | 0 | 0 | n/a | 1 | 1 | 0.00% | 1 | 1 | 0.00% |
| markNoteStatus | 7 | 7 | 0.00% | 4 | 4 | 0.00% | 0 | 0 | n/a |

The SQL and REST totals include writes and reads made during each invocation. Network latency and hosted Forge cold starts were outside this fixture.

## Verification

- All 68 regular tests passed, including 40 core, 16 Forge, and 12 Playwright tests. The opt-in handler measurement passed separately. All 12 Playwright tests also passed against the standalone production preview in 19.6 s.
- The Forge build passed after each change group. The active and template manifests map all nine handlers to the five local Forge bundles. The validation, attachment ownership, retry, and privacy tests passed with the original scopes.
- Playwright covered forward and reverse playback, frame stepping, I/O shortcuts, captions, waveform and silence checks, triage across cuts, and comparison layouts. A local Forge bridge fixture verified the attachment SHA-256 with native and fallback base64 decoding, retained the video element, frame and note draft across an approval refresh, and exercised all five pointer tools and keyboard drawing.
- All 16 Forge screenshots and seven standalone screenshots matched pixel for pixel at 340, 480, 760, and 1000 px in light and dark. The standalone 760 px light screenshot differed by 28 of 1,885,560 pixels on a single raster row at x=102 through 129, y=487. The largest visible channel delta after compositing was 10.16 of 255. The comparison passed the narrow raster-noise tolerance.

## Deliberate limits

- Approval uploads keep a fresh attachment lookup inside the lock when the resolver snapshot lacks the matching filename. Retried evidence uploads keep that lookup when creation is uncertain. This preserves idempotency after an upload succeeds before a retry starts.
- Triage shares a target decoder and reuses its frame index for each sampling interval. Different intervals retain their original match precision for cuts of different lengths.
- The attachment ownership check, 320 KiB chunk limit, single-statement workflow snapshot, write locks, SQL read validation, frame callbacks, PNG capture, waveform analysis, legacy demo compatibility, hourly migrations, and existing SQL tables were preserved.
- Live Jira and Forge deployment were outside verification. The installed offline Forge schema flags the existing app.rovo metadata with either set of handler mappings. The local bundle and manifest mapping checks passed.

## Reproduce locally

Run the following from the repository root on the corresponding source revision. Use the installed Chromium for Playwright. Replace after with before when capturing the baseline.

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = (Resolve-Path '.playwright').Path
npm.cmd test
npm.cmd run build:forge
$env:FRAMEMARK_PERF_DIR = Join-Path (Get-Location) 'test-results/perf/after'
npm.cmd run test:forge -- -t 'counts SQL'
node static/review-ui/measure-performance.mjs after
```

Raw counts, inventory data, and screenshots are in the before and after subdirectories of test-results/perf.

## 50 MiB cold attachment loading

The player reports bytes received and the total while it downloads a Jira video. It counts only validated chunks, including chunks already in the in-memory cache. At the 50 MiB ceiling, a cold load uses 160 range requests of 320 KiB each, with up to four in flight. The player starts once the browser can decode the assembled Blob. Imports and comparison downloads also show progress.

The local Forge bridge test uses a CFR H.264 MP4 padded to exactly 50 MiB. It pauses requests at the halfway point, checks that the progress bar reports 25.00 of 50.00 MiB, then lets the remaining ranges complete and verifies that playback advances. This exercises the production download and player code against a local fixture. Hosted Jira transfer time remains unmeasured.

Forge's Jira request API gives FrameMark authenticated access to byte ranges, but its resolver returns each range as a separate response to Custom UI. A video element needs a continuous media source it can seek. Pointing it at Jira's attachment endpoint would bypass the authenticated bridge and depend on cross-origin media and redirects. Feeding arbitrary CFR MP4 files to Media Source Extensions would require a browser-side demuxing and re-fragmentation path for ordinary MP4 files, plus verification of seeking and frame capture. The current player uses the complete Blob and byte progress with the existing scopes and no external egress. [Jira attachment content API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-attachments/) · [Forge Custom UI media policy](https://developer.atlassian.com/platform/forge/add-content-security-and-egress-controls/)

The production Forge fixture measured the following after this follow-up. MP4 inspection and frame matching load when the reviewer uses them.

| Forge asset group | Raw bytes | Gzip bytes |
| --- | ---: | ---: |
| Project initial JavaScript | 223,567 | 70,851 |
| Issue initial JavaScript | 401,680 | 125,278 |
| Deployed static total | 3,560,509 | 3,012,147 |

Both entries made one context call and one theme call. The issue made one initial review call. Over 3,006.7 ms of the playback probe, the media advanced 2.950 seconds. ReviewSession, NotesPanel and Timeline rendered zero times, and no window keydown listeners were added during that window. The production fixture also passed attachment hashing, review refresh and drawing checks.

To repeat the follow-up, set `FRAMEMARK_PERF_DIR` to `test-results/perf/current` as an absolute path, run the handler measurement above and use `node static/review-ui/measure-performance.mjs current` after building. The `current` run captures screenshots of the updated interface.

## Current build verification (Dec 11, 2026)

- **Automated tests (`npm test`):** 96 passed (41 core Vitest tests at 99.45% statement coverage and 90.32% branch coverage; 33 Forge handler tests + 1 opt-in query-count test skipped by default; 22 Playwright UI tests across 340, 480, 760, and 1000 px in light and dark modes, 50 MiB chunked progress, `01:00:00:00` EDL export, and Jira status divergence).
- **Forge build (`npm run build:forge`):** Passed in 401 ms (`app` 162.48 kB / 53.67 kB gzip; `review` 179.21 kB / 55.11 kB gzip; `revision-media` 8.23 kB / 3.53 kB gzip).
- **Clean-tenant Jira Cloud replay and Runs on Atlassian:** Production version 2.5.0 was installed via the sharing link on a fresh Jira-only site with a second account and verified end to end (6/6 setup preflight, demo load, new workflow editor gate publish, native refusal on Cut v2, shifted `$18` carry at `00:00:20:00` with unchanged key, Cut v3 fixes and sign-offs, native acceptance, and attached Markdown approval record). Production version 2.8.0 (deployed Dec 11, 2026) passed `forge lint` with zero issues and passed `forge eligibility --environment production` for the Runs on Atlassian program.
- **Live Cloud Confluence, Atlassian MCP, and large-attachment checks:** On a Rovo and Confluence Cloud site (`development` v4.4.0), Cut Director invoked `get_review_notes`, `detect_note_conflicts`, and `check_guidelines` live on `MC-69`, resolved the linked same-site Confluence page (`Coverline Desk Launch Video Guidelines`, page ID `4194335`) via `api.asUser()`, quoted the 3-second beta disclaimer rule verbatim, and asked for reviewer confirmation before marking the conflicting Creative note `wontfix`. After enabling **Expose tools to MCP-compatible apps** in Atlassian Administration Connected Apps, an external MCP client (Antigravity CLI) authenticated over OAuth 2.1 to `https://mcp.atlassian.com/forge/6a2ac37f-8d70-4552-98b0-4fd1f9459d47`, loaded `skills/SKILL.md`, discovered all 5 `framemark-tools` actions, executed `get_review_notes`, `detect_note_conflicts`, `check_guidelines`, and `draft_editor_fix_list` live on `MC-69` (`ok: true` on all four, returning the exact SMPTE frames, signed 3-role approval state, and Confluence page `4194335` text), and held `mark_note_status` for explicit human confirmation. On `MC-80`, a real 19.59 MiB (`20,539,898` bytes) 30 fps CFR H.264 MP4 Jira attachment uploaded and loaded cleanly in FrameMark without external egress.
