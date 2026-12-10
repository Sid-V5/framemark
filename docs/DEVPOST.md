# FrameMark

FrameMark is for launch teams that manage releases in Jira Cloud. Brand, Legal, and Product Marketing review a specific video cut directly on the launch work item. On the configured Jira release transition, the workflow validator checks FrameMark's latest registered cut, P0 status, and required role sign-offs bound to that cut's ID and SHA-256. If any P0 is open or any required sign-off is missing, Jira refuses the transition and names the blockers.

In the launch demo, Product Marketing approved $24 per seat, while Cut v1 shows $18. On Cut v2, the price card shifts two seconds earlier (`00:00:22:00` to `00:00:20:00`). FrameMark matches the frame in the browser, flags the unchanged region, and lets the reviewer carry the blocker forward with the same Jira sub-task key. Jira refuses the release transition on Cut v2. On Cut v3, the reviewer verifies the $24 fix, clears the remaining P0s, signs off for each required role, and the same Jira transition passes.

## Review and release in Jira

- **Leave frame evidence.** Draw on a frame and save a note with its SMPTE timecode and annotated PNG. P0 and P1 notes create Jira sub-tasks when the project supports them; P2 and P3 stay in FrameMark unless you select **Track in Jira**. If sub-tasks are unavailable, FrameMark falls back to a parent comment and PNG attachment (requiring Add comments and Create attachments permissions).
- **Review the re-cut.** FrameMark compares deterministic visual fingerprints around each note, aligns shifted shot boundaries, flags whether the marked region changed or stayed unchanged, and shows both frames side by side. Play the cut to confirm timed requirements such as a full-shot blur or a 3-second disclaimer. Changed Jira attachments require explicit re-checks of previously resolved P0s on the new cut.
- **Release the approved cut.** The `jira:workflowValidator` rechecks the latest registered cut, FrameMark P0 state, and role signatures bound to the cut ID and SHA-256 after verifying caller Jira access. Fresh demos use Brand, Legal, and Product Marketing; legacy reviews use the review owner. Only the note author or an assigned reviewer can resolve a P0. If an unauthorized user moves a linked P0 sub-task to Done in Jira, FrameMark keeps the P0 open internally and adds a comment to the sub-task; moving a closed sub-task out of Done reopens the note.
- **Record the decision.** Once the gate is ready, a reviewer can select **Attach approval record** to attach a Markdown file containing the latest cut's SHA-256, before/after frame locators, conflict decisions, and sign-offs. Jira history records who ran the transition and when.
- **Resolve competing instructions.** FrameMark flags open notes with overlapping time, overlapping screen region, and opposing English keywords. Reviewers choose which instruction to keep and record why. On a Rovo-enabled site, one click on **Ask Cut Director** asks the Rovo agent to cite both notes with cut/timecodes, check a linked Confluence guideline using the caller's permissions, and ask the responsible reviewer to decide.
- **Send fixes to the editor.** Download a Premiere marker CSV, DaVinci Resolve EDL, review CSV, or Markdown fix list with selectable `00:00:00:00` or `01:00:00:00` start timecode.

Registering a new cut supersedes earlier sign-offs and requires fresh signatures. An already Accepted Jira work item retains its Jira status, and the decision panel warns when Jira's status and the latest cut's approval state diverge. If a P0 reopens and is resolved again on the same cut, existing sign-offs for that cut still apply.

## Try the installed demo

Allow about **60 seconds** for the carry-forward preview in a project where FrameMark is already installed. Open **FrameMark** in project navigation (under **More** on a new project), select **Load launch demo**, then **Open review**. Load Cut v2, confirm the `$18` price match at **00:00:20:00**, and select **Confirm carry** to verify the Jira key stays the same. For the native rejection and release, publish the validator on a dedicated company-managed workflow using [docs/JUDGES.md](JUDGES.md).

Use a browser-supported constant-frame-rate (CFR) H.264 MP4 for shared review. FrameMark accepts Jira video attachments up to **50 MiB** (use **Refresh Jira attachments** inside **Add cut** after attaching a new file). Each reviewer using a local cut opens a matching copy of the file.

## How it runs

Core review uses zero external egress. Forge hosts the app, Forge SQL stores review decisions, and Jira holds shared media and frame evidence. FrameMark is eligible for [Runs on Atlassian](https://developer.atlassian.com/platform/forge/runs-on-atlassian/).
