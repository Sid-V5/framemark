# FrameMark walkthrough

## Jira Cloud prerequisites and one-time setup

The base walkthrough needs Jira Cloud and the FrameMark installation link. Use a disposable **company-managed project** with a dedicated workflow for the demo work item type. A Jira administrator installs the app, edits the workflow and publishes it. The replay account needs permission to browse the project, create and edit work items, add comments and attachments, and run the release transition. Enable a sub-task work item type to see the Jira key carry forward. If Jira cannot create sub-tasks, the parent comment and PNG fallback uses Add comments and Create attachments permissions.

Time installation and workflow setup separately. Start the five-minute replay after the gate is published and the demo is open.

1. Open the FrameMark installation link, select the Jira site and confirm installation. Open **FrameMark** in the test project's tabs. On a new project it is under **More**. Check **Project setup check**, select **Load launch demo**, then **Open review**. On the work item, open the panel from the app icon under the title and choose **FrameMark**. Use a fresh demo for the three-role replay.
2. In **Project settings → Workflows**, open the demo work item type's workflow in Jira's **new workflow editor**. Select the exact transition that releases the work, such as **Clear for launch** to **Accepted**. On a new Kanban project the **Any status → Done** transition works. FrameMark's own note sub-tasks pass the gate, so a shared workflow still lets reviewers close them.
3. On the selected transition choose **Add rule → Validate details → FrameMark approval gate** and publish. Reopen the published workflow and confirm the validator is attached to that same transition. Ordinary Jira work items with no registered FrameMark cut (and FrameMark's own note sub-tasks) pass the gate untouched, while any work item with a registered cut is enforced strictly. [Jira workflow validator documentation](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/)

## Replay, about five minutes after setup

### 0:00 to 2:15 | Catch the price after the re-cut

1. On **Cut v1**, select the price P0 and read **$18** at **00:00:22:00**. The Jira work item specifies **$24**. Open the Legal note's **Conflict** badge, keep Legal's instruction and record why the beta disclaimer must stay visible for three seconds. Conflict detection uses opposing English keyword pairs and overlap in time and on screen.
2. Select **Load demo Cut v2**. The illustrative v1 Brand entry is superseded. In **Re-cut triage**, find the price note. The suggested match shows the same $18 at **00:00:20:00** (**Region unchanged**, **100% match**, **-2.0 s**). Select **Confirm carry** and check that the Jira key is unchanged. Compare the two frames, then play the relevant sections to verify the blur covers the full shot and the disclaimer stays visible for at least three seconds before marking those fixes. A frame match is evidence to review, not an automatic verification of timed shots.
3. Try the configured transition in Jira's **native status menu**. Jira keeps the current status. The message names the blocking P0 work item and roles still awaiting sign-off. A fresh launch demo uses **Brand**, **Legal**, and **Product Marketing**. A legacy review with the default policy shows **Review owner**.

### 2:15 to 4:15 | Clear the release

4. Select **Load demo Cut v3**. In triage, compare the $18 and $24 frames and select **Mark fixed** after checking the latest cut. Re-check Legal and Privacy if prompted. Play the relevant sections to check the disclaimer's duration and that both the email and Slack channel stay blurred. The end-card CTA is **P1**. Verify **veyldock.example/coverline-desk** to close that note.
5. Close triage and sign off as **Brand**, **Legal**, and **Product Marketing**. The fresh demo assigns all three roles to the loader for the one-account replay. The owner can assign separate Jira reviewers under **Edit required roles**. Reviewers need access to the Jira work item. **Ready for Jira approval** reports that FrameMark's gate is ready on the latest registered cut.
6. Run the same transition from Jira's native status menu. If you choose the transition in FrameMark, Jira may require you to finish on its native transition screen. Check the release status in Jira and select **Check approval** to refresh FrameMark if needed.

### 4:15 to 5:00 | Inspect the attached record

7. Expand **Approval history** to inspect the signers and superseded entries. Once the gate is ready, select **Attach approval record** to generate and attach the Markdown. The file records the latest registered cut's SHA-256, frame locators, conflict rationale and sign-offs. Use Jira history to see who transitioned the work item and when.

## Optional checks

- Move a FrameMark-created Jira sub-task into a status in the **Done** category. The note becomes fixed once the event syncs. For a P0, the transitioning user must be the note author or an assigned reviewer. Otherwise an open P0 stays open and FrameMark adds a short comment to the sub-task. Reopening the sub-task in Jira reopens the note. Use **Check approval** to refresh the panel. The validator always reads FrameMark P0 status. Closing a reopened P0 on the same cut can reuse existing sign-offs. Registering a new cut requires fresh sign-offs, and an already Accepted work item keeps its Jira status.
- Attach a browser-supported CFR H.264 MP4 of **50 MiB or less** to another Jira work item and select it through **Add cut** (use **Refresh Jira attachments** if you attached the file while the panel was already open). For a local cut, each reviewer opens the matching file. Changed Jira attachments require explicit re-checks of previously resolved P0s on the new cut.
- Select **Export markers** to choose a **00:00:00:00** or **01:00:00:00** start timecode and download the Premiere CSV or DaVinci Resolve EDL. On a Rovo-enabled site, click **Ask Cut Director** inside a conflict drawer to open Cut Director with the issue key, timecode and guideline prompt prefilled. It cites both notes and checks a linked Confluence guideline you can read.
- To test FrameMark's Atlassian MCP server (`rovo:mcp`, `framemark-tools`), enable **Expose tools to MCP-compatible apps** for FrameMark under **Atlassian Administration -> Apps -> Sites -> [Your Site] -> Connected apps**, connect an MCP client via OAuth 2.1 to `https://mcp.atlassian.com/forge/6a2ac37f-8d70-4552-98b0-4fd1f9459d47` with [skills/SKILL.md](../skills/SKILL.md), and invoke `get_review_notes`, `detect_note_conflicts`, `check_guidelines`, or `draft_editor_fix_list` on the review work item.
