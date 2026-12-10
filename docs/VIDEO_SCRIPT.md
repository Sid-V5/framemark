# FrameMark public YouTube demo

**Final runtime: 3:45.** Record at 1920 x 1080 on live Jira Cloud (with Rovo and Confluence enabled for the Cut Director step). Record the screen first and voice over the edit. Cut loading and sync waits. Keep Jira's native refusal and acceptance banners on screen and readable for 3 to 4 full seconds each.

## Before recording

- Use a disposable **company-managed** Jira project with sub-tasks and attachments enabled and a dedicated workflow for video review items. In Jira's **new workflow editor**, add **FrameMark approval gate** under **Validate details** on the release transition (for example **In Review -> Accepted** or **Any status -> Done**), publish, and reopen the transition to confirm the rule is saved.
- Start in a fresh demo project so **Load launch demo** creates a clean review at **Cut v1** with all original notes and no conflict decision yet. Open **FrameMark** under project navigation (under **More** on a new project), confirm **Project setup check** is ready, click **Load launch demo**, and open the review panel on the parent work item.
- Link a readable same-site Confluence page containing the 3-second beta disclaimer rule from the demo work item's Jira description. Test a restricted page in rehearsal to confirm Cut Director states when a guideline cannot be read, then restore access for the take.
- Prepare one unfamiliar pair of real CFR H.264 MP4 clips (a 15 to 30 second cut and a re-cut where a shot shifts by 2 seconds) attached to a second blank Jira task in the same project, so the video proves FrameMark is not tied to the bundled demo.
- Hide personal details (account email in Jira header, notifications, browser tabs) and mask account IDs if they appear in attachments. Put the verified FrameMark sharing install link and [judge setup guide](JUDGES.md) in the YouTube description.

## Shot list and narration (3:45)

### 0:00 to 0:20 | Problem, audience, and zero-egress hook

- **On screen.** Open the live Jira work item **Coverline Desk launch video**. Show the Jira **Description** specifying **$24 per seat per month**, then open the **FrameMark** panel on **Cut v1** at **00:00:22:00** showing **$18** on screen. Keep the Jira work item key visible.
- **Say.** "Brand, Legal, and Product Marketing track product launches in Jira, but review launch video in Slack threads, email, and third-party proofing tools. Pre-release footage leaks outside Jira, Legal will not buy another tool, and re-cuts break old timestamps. Here, the Jira brief says twenty-four dollars a seat, while Cut v1 says eighteen. FrameMark runs inside Jira on Forge with zero external egress."

### 0:20 to 0:42 | Frame annotation becomes a tracked Jira sub-task

- **On screen.** Click **Jump to 00:00:04:12** on Cut v1. Select **Rectangle**, drag a box around the misspelled title **Coverlien Desk**, enter "Keep the feature title inside the safe area.", set priority **P1** and category **Brand**, and click **Create note**. Click the new Jira sub-task key, open its **Attachments**, and hold briefly on the attached `framemark-*.png` showing the exact frame and box.
- **Say.** "Draw directly on the frame and save a P0 or P1 note. FrameMark creates a linked Jira sub-task and attaches the annotated frame PNG, while minor P2 and P3 notes stay in FrameMark unless you opt to track them."

### 0:42 to 1:15 | Conflict arbitration with Rovo Cut Director and Confluence

- **On screen.** Back on Cut v1, click the red **Conflict** badge at **00:00:21:00**. Show Creative asking to remove the beta disclaimer and Legal requiring it for 3 seconds. Click **Ask Cut Director** (one click sends the prefilled issue key, timecode, and guideline prompt). Hold on Cut Director's reply citing both notes, Cut v1, `00:00:21:00`, the Jira key, the linked Confluence 3-second rule, and asking Legal which instruction to keep. Return to the conflict drawer, select Legal's note, enter the rationale, and click **Record decision**.
- **Say.** "Creative wants the beta disclaimer removed; Legal needs it on screen for three seconds. FrameMark flags the overlap in the player. On Rovo sites, one click asks Cut Director to pull both notes, check our linked Confluence guideline, and ask Legal to decide. I record Legal's decision and rationale directly on the review."

### 1:15 to 1:52 | Climax: deterministic shot tracking and native Jira refusal

- **On screen.** Click **Load demo Cut v2**. Show the banner that earlier Cut v1 sign-offs are superseded. In **Re-cut triage**, show the price P0: Cut v1 at **00:00:22:00** next to Cut v2 at **00:00:20:00** (**Region unchanged, 100% match, -2.0 s**). Click **Confirm carry** and zoom on the unchanged Jira sub-task key with **Originally Cut v1 · 00:00:22:00**. Verify the blur and 3-second disclaimer in playback, mark Privacy and Legal fixed, and close triage. Open Jira's native status menu and attempt the release transition (**Accepted** / **Done**). **Hold 4 full seconds** on Jira's red validation error naming the open price P0 key and missing **Brand**, **Legal**, and **Product Marketing** sign-offs.
- **Say.** "Cut two arrives. The price card shifted two seconds earlier, from twenty-two seconds to twenty, and still says eighteen dollars. FrameMark matches the shot in the browser using deterministic frame fingerprints, carries the blocker forward, and keeps the exact same Jira key. When I try to close the release in Jira, Jira itself blocks the transition and names the open P0 sub-task and missing role sign-offs."

### 1:52 to 2:38 | Cut v3 fixes, native sub-task sync, sign-offs, and Jira acceptance

- **On screen.** Click **Load demo Cut v3**. In triage, show **$18** next to **$24** (**Region changed**). Open the carried price sub-task in Jira and move it to **Done** (or show moving a sub-task to **Done** syncing back to FrameMark after clicking **Check approval** so **0 P0** clears via Jira's native workflow). Verify the blur, 3-second disclaimer, and end-card URL (`veyldock.example/coverline-desk`). Sign off for **Brand**, **Legal**, and **Product Marketing** (label cleanly if using one account for demo replay, or show two distinct accounts where Legal signs its own slot). Run the **same** native Jira transition. **Hold 3 full seconds** on **Accepted** / **Done**. Click **Attach approval record** (the primary button) and open `framemark-approval-*.md` showing **Cut v3**, its **SHA-256**, before/after frame locators, conflict rationale, and signers.
- **Say.** "Cut three fixes the price to twenty-four dollars. Closing the linked P0 sub-task in Jira syncs back to FrameMark, and unauthorized users cannot clear someone else's P0. Once all three roles sign Cut three, bound to its SHA-256 hash, the exact same Jira transition passes. One click attaches a Markdown approval record with the cut hash, frame locators, conflict decision, and signers."

### 2:38 to 3:25 | Proof beyond the demo: unfamiliar MP4, re-cut carry, and NLE export

- **On screen.** Switch to a second blank Jira task in the same project. Open **Add cut**, choose a real unfamiliar CFR H.264 MP4 attached to Jira (show byte-accurate download progress and automatic FPS/resolution detection from the MP4 header), draw a fresh note, attach the re-cut where that shot shifts, and show Re-cut triage matching the shifted frame automatically. Open **Export markers**, select **01:00:00:00** start timecode, download **DaVinci Resolve EDL**, and flash the EDL contents (or the imported markers inside DaVinci Resolve).
- **Say.** "Nothing here is hardcoded to the sample spot. On any Jira work item, attach your own H.264 MP4 up to fifty megabytes, and FrameMark detects frame rate and resolution from the header, streams chunks inside Forge with zero external egress, tracks notes across your re-cuts, and exports Premiere CSV or DaVinci Resolve EDL markers with zero or one-hour start timecodes."

### 3:25 to 3:45 | Architecture summary and judge install CTA

- **On screen.** Show a clean 1-frame architecture graphic: Forge Custom UI + Forge SQL + `jira:workflowValidator` + `avi:jira:updated:issue` sync + Rovo Cut Director (`rovo:agent`, 5 actions) + `rovo:mcp` + Runs on Atlassian (zero external egress). End card: **FrameMark for Jira Cloud**, sharing install link in description, **Create a company-managed project -> FrameMark -> Load launch demo**.
- **Say.** "FrameMark runs entirely on Atlassian Forge, using Forge SQL, a native workflow validator, issue triggers, Rovo Cut Director, and Atlassian MCP. Install it on a company-managed Jira Cloud site with the link below and click Load launch demo."

## B-roll checklist

- Jira brief ($24) vs Cut v1 ($18 at `00:00:22:00`).
- New P1 rectangle, generated sub-task key, and attached frame PNG.
- One-click Rovo Cut Director response citing both notes, timecodes, and the linked Confluence 3-second rule.
- Re-cut triage showing Cut v1 `00:00:22:00` beside Cut v2 `00:00:20:00` and the carried Jira key.
- 4-second hold on Jira's native red refusal banner; 3-second hold on Jira's native acceptance.
- Opened `framemark-approval-*.md` showing Cut v3 SHA-256, frame locators, conflict rationale, and signer names.
- Unfamiliar real MP4 loaded via **Add cut** (auto-FPS + progress bar + re-cut carry) and exported `01:00:00:00` Resolve EDL.
