# FrameMark

FrameMark is a frame-accurate video review workspace for Jira. The demo follows the fictional Veyldock Systems launch of Coverline Desk, a support handoff add-on. The standalone preview uses the same cuts and an in-memory review API.

## Run locally

Use Node.js 22.12 or newer and npm. The generated [Cut v1](demo-assets/out/coverline-desk-v1.webm), [Cut v2](demo-assets/out/coverline-desk-v2.webm), [Cut v3](demo-assets/out/coverline-desk-v3.webm), posters, captions and notes are included. Older bundled cuts support reviews already created on Jira sites.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. At `/`, choose **Load launch demo**, then **Open review**. The issue panel also opens directly at `/issue-panel.html?issue=VDK-24`. Standalone edits survive navigation within the app and reset on a full reload.

- Click a timeline marker or note to seek. Use the **left** and **right** arrows to step one frame, **J** and **L** to shuttle, **K** to stop, and **Space** to play or pause. Press **I** and **O** to mark the start and end of a note range.
- Choose **Rectangle** and drag a box on the video. For keyboard input, focus the canvas, move with the arrow keys, and press **Enter** to place points. P0 and P1 notes create Jira sub-tasks with a frame PNG. For a P2 or P3 note, select **Track in Jira** when it needs a task.
- Load the next cut to open **Re-cut triage**. Check the suggested frame and select **Confirm carry** to keep the Jira key, or **Mark fixed**. Open **Compare cuts** for synchronized **Wipe**, **Side by side** and **Onion skin** views.
- Choose **Add cut** to select a Jira attachment or open a local video. FrameMark reads MP4 and MOV metadata. Use **Advanced** to override the detected frame rate or set it for WebM. Frame-accurate playback requires a constant frame rate.
- **Export markers** offers **Premiere marker CSV**, **DaVinci Resolve EDL**, **Review CSV** and **Markdown fix list** for the active cut. Review CSV includes resolved notes. For Resolve, use **Timelines → Import → Timeline Markers from EDL** on a timeline with matching rate and start timecode. Exports from the UI use a zero start timecode. The core exporter also accepts a frame offset. Premiere marker CSV uses Premiere’s marker export columns and can be read by compatible marker-import tools. [Resolve marker workflow](https://www.preframe-app.com/guides/song-sections-to-markers/) · [Premiere marker CSV columns](https://community.adobe.com/questions-729/how-to-export-markers-with-names-and-comments-1413270)

## Checks and build

```sh
npx playwright install chromium
npm test
npm run build
```

Vitest enforces 90% coverage for lines, branches, functions and statements in `packages/core`. Playwright starts the standalone server and exercises the review flow, keyboard playback and local video import. It writes screenshots to `static/review-ui/screenshots/`. Set `FRAMEMARK_TEST_PREVIEW=1` after building to smoke-test the production bundle.

The build emits the project entry at `static/review-ui/dist/index.html` and the issue entry at `static/review-ui/dist/issue-panel.html`, with relative URLs. Serve the build locally with `npm run preview -w @framemark/review-ui`.

## Regenerate the demo

```sh
npm run generate:demo
```

The script uses FFmpeg with FreeType/drawtext, the drawbox and boxblur filters, libx264, libvpx-vp9 and libvorbis. It checks the installed Windows path `C:/ffmpeg/bin/ffmpeg.exe` before using `ffmpeg` on PATH. Set `FFMPEG` to override it, or set `DEMO_FONT_BOLD` and `DEMO_FONT_REGULAR` to choose local TrueType fonts.

All three cuts are 30 seconds at 1280 × 720 and 24 fps. Each MP4 and WebM is under 1 MB. The demo seeds eight notes across the first two cuts.

| Cut v1 | What to check |
| --- | --- |
| `00:00:04:12` | The title says “Coverlien Desk.” |
| `00:00:09:00` | The screen recording exposes `jordan.lee@example.com` and `#support-escalations`. Both are fictional. |
| `00:00:12:00` | “Ticktes” is misspelled, and the caption reads at 23.3 characters per second against a 20-character limit. |
| `00:00:21:00` | The beta disclaimer lasts 0.75 seconds. Legal requires 3 seconds. Creative asks to remove the line. |
| `00:00:22:00` | The price card shows $18 per seat per month. The pricing page value in the Jira description is $24. |
| `00:00:24:00` | The music drops out for 2 seconds before the call to action. |

Cut v2 fixes the title, caption, privacy leak, disclaimer timing and music. It still shows $18 and starts the price card 2 seconds earlier. The new call-to-action URL is wrong at `00:00:26:00`. Cut v3 shows $24, the correct URL and a three-second disclaimer, with the email and Slack channel blurred.

## Forge handoff

Run `npm run build:forge` before a Forge deployment. The same Custom UI serves the project page and issue panel using Forge context. The backend stores review data in Forge SQL and reads Jira video attachments of up to 50 MB. Local video stays in the browser.

In a company-managed Jira project, open **Set up approval gate** from the FrameMark project page. In the Jira workflow editor, add **FrameMark approval gate** to the release transition and publish it. Jira lists blocking P0 keys and missing roles if the latest cut is incomplete. After the checks and signatures are complete, attach the Markdown approval record to the work item.

The **Cut Director** agent in Rovo drafts a fix list with cut names, timecodes and Jira sub-task keys. The manifest declares no external egress or remotes. Run `forge eligibility` to check Runs on Atlassian eligibility. [Runs on Atlassian](https://developer.atlassian.com/platform/marketplace/runs-on-atlassian/)

See [Deploy FrameMark](docs/DEPLOY.md) for installation and workflow configuration, [the judge walkthrough](docs/JUDGES.md) for the demo and optional integrations, and [the MCP skill](skills/SKILL.md) for tool setup and inputs.

## Credits

- Veyldock Systems, Coverline Desk, the artwork, music bed, captions and notes are original demo material generated by the code in this repo.
- FrameMark uses React, Vite, TypeScript and Zod. In Jira it follows the host light or dark theme. [React](https://react.dev/) · [Vite](https://vite.dev/) · [TypeScript](https://www.typescriptlang.org/) · [Zod](https://zod.dev/) · [Atlassian Design System](https://atlassian.design/)
- UI icons are from Lucide. [Lucide license](https://lucide.dev/license)
- Demo rendering uses FFmpeg, the installed Segoe UI, DejaVu Sans or Arial fonts, and FFmpeg’s H.264, VP9, AAC and Vorbis encoders. [FFmpeg](https://ffmpeg.org/)
