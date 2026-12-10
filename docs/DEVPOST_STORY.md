## Inspiration

Launch videos get approved in the worst possible way. A product marketer leaves "price is wrong at 0:22" in a Slack thread, legal emails a PDF of screenshots, and the editor ships a re-cut where everything moved two seconds. Nobody can tell which notes still apply, and the video goes out with an $18 price on it when the approved price was $24.

Jira already holds the launch work and the release decision. The review itself lives everywhere else. We wanted the approval to happen where the release is decided, and we wanted Jira to refuse to ship a cut that nobody actually signed off.

## What it does

FrameMark adds frame-accurate video review to a Jira work item.

- **Notes on the exact frame.** Draw on a frame and save a note with its timecode and an annotated PNG. P0 and P1 notes become Jira sub-tasks, so the fix list lives in Jira.
- **Notes survive the re-cut.** When the editor delivers Cut v2, FrameMark compares visual fingerprints around each note and suggests where that shot moved. The reviewer confirms the carry and the note keeps its Jira key. In the demo, the $18 price card moves from 00:00:22:00 to 00:00:20:00 and FrameMark finds it.
- **Jira enforces the sign-off.** A workflow validator checks the latest registered cut. If a P0 is open, or Brand, Legal and Product Marketing have not signed that exact cut (bound to its SHA-256), the native Jira transition fails and names the blockers.
- **A record you can audit.** Once the gate is clear, FrameMark attaches a Markdown approval record to the work item with the cut hash, frame locators, conflict decisions and who signed.
- **Conflicting notes get resolved, not buried.** When Creative says "remove the disclaimer" and Legal says "keep it for three seconds", FrameMark flags the overlap and the reviewer records which instruction wins and why. On Rovo sites, the Cut Director agent answers with note references and timecodes.
- **Hand-off to the edit suite.** Export markers for Premiere (CSV) or DaVinci Resolve (EDL).

## How we built it

FrameMark is a Forge app with Custom UI (React) for the issue panel and project page. Review decisions live in Forge SQL, and shared media and evidence stay in Jira attachments. Core review makes no external calls and the app is eligible for Runs on Atlassian.

Frame matching runs in the browser: we decode the cut, sample frames around each note, and compare perceptual fingerprints, so no video ever leaves the user's machine or Jira. Timecodes are frame-exact for constant frame rate H.264. The approval gate is a `jira:workflowValidator` that reads a fresh snapshot after its Jira permission check, so a sign-off that changes mid-transition cannot slip through.

## Challenges we ran into

- **Video in a sandboxed iframe.** Custom UI runs under a strict CSP. Loading Jira attachments, stepping frame by frame and fingerprinting all had to work inside it, with no external calls.
- **Making the gate trustworthy.** A sign-off has to belong to one specific cut. We bind every signature to the cut ID and its SHA-256, require fresh sign-offs on every new cut, and only let the note author or an assigned reviewer close a P0, including when they close it from the Jira sub-task.
- **Empty judge sites.** We tested the install on a brand new Jira site. That run found a real bug: on a default project, the gate also blocked FrameMark's own note sub-tasks. Note sub-tasks now pass the gate while their P0 rules still apply.

## Accomplishments that we're proud of

The full story runs natively in Jira: a wrong price is caught on Cut v1, carried to Cut v2 with the same Jira key, Jira rejects the release, and after Cut v3 and three sign-offs the same transition passes. One click loads the demo on an empty site.

## What we learned

Reviewers do not want another tool, they want their notes to stay true after the edit. Frame matching that suggests and lets a human confirm worked far better than trying to move notes automatically.

## What's next for FrameMark

Frame-rate detection for variable frame rate exports, reviewer assignments from Jira teams, and a Confluence brand-guideline check that runs before a cut reaches review.
