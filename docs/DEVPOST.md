# FrameMark

FrameMark is for launch teams that manage releases in Jira Cloud. Brand, Legal and Product Marketing approve a specific video cut on the launch work item. If the latest registered cut still has an open P0 or lacks the required sign-offs, Jira refuses the native release transition.

In the demo, Product Marketing approved $24 per seat, but the video says $18. The editor delivers a re-cut and the price card moves two seconds earlier. FrameMark suggests a matching frame, and the reviewer carries the blocker forward with the same Jira sub-task key. Jira rejects the release transition on Cut v2. On Cut v3, the reviewer verifies the $24 fix and clears the other P0s. After the required sign-offs, the same Jira transition passes.

## Review and release in Jira

- **Leave frame evidence.** Draw on a frame and save the note with its timecode and annotated PNG. P0 and P1 notes create Jira sub-tasks when the project supports them. P2 and P3 stay in FrameMark unless you select **Track in Jira**. If Jira cannot create the sub-task, the parent comment and PNG fallback requires Add comments and Create attachments permissions.
- **Review the re-cut.** FrameMark compares visual fingerprints around a note, suggests a matching frame and flags changes in the marked region. Play the cut to check that a blur covers the whole shot or a disclaimer stays up for three seconds. Changed Jira attachments require explicit re-checks of previously resolved P0s on the new cut.
- **Release the approved cut.** The configured Jira validator checks the latest registered cut, FrameMark P0 status and signatures tied to the cut ID and SHA-256. The fresh launch demo uses Brand, Legal and Product Marketing. A legacy review with the default policy uses the review owner's sign-off. Only the note author or an assigned reviewer can close a P0, including through a linked sub-task's Jira status change. Moving that sub-task out of the Done category reopens the note.
- **Record the decision.** Once the gate is ready, a reviewer can manually attach a Markdown record of the sign-offs, frame locators and conflict decisions. Jira history records who ran the transition and when.
- **Resolve competing instructions.** FrameMark flags conflicts using English keyword pairs and overlap in time and on screen. Reviewers choose which instruction to keep and record why. On a Rovo-enabled site, Cut Director returns note references and timecodes and can check a linked Confluence guideline the reviewer can read.
- **Send fixes to the editor.** Download a Premiere marker CSV, DaVinci Resolve EDL, review CSV or Markdown fix list with the selected cut's timecodes.

Registering a new cut requires fresh sign-offs. An already Accepted Jira work item retains its Jira status. If a P0 reopens and is resolved again on the same cut, its existing sign-offs can still apply.

## Try the installed demo

Allow about **60 seconds** for the carry-forward preview in a project where FrameMark is already installed. Open **FrameMark** in project navigation, select **Load launch demo**, then **Open review**. Load Cut v2, find the $18 note at **00:00:20:00**, and select **Confirm carry**. Check that the Jira key stays the same. For the native rejection and release, publish the gate first using the separate setup in the [judge guide](JUDGES.md).

Use a browser-supported constant-frame-rate (CFR) H.264 MP4 for shared review. FrameMark accepts Jira video attachments up to **50 MiB**. Each reviewer using a local cut needs a matching copy of the file.

## How it runs

Core review uses zero external egress. Forge hosts the app, Forge SQL stores review decisions, and Jira holds shared media and frame evidence. The previously verified build is eligible for Runs on Atlassian. [Runs on Atlassian](https://developer.atlassian.com/platform/forge/runs-on-atlassian/)
