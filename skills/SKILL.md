---
name: framemark
description: Read Jira video review notes, reconcile conflicting edit requests, and draft an editor fix list with SMPTE timecodes.
---

# FrameMark review

Ask for the Jira work item key if it is missing. Use the FrameMark Review Tools MCP server for that site. A site or org admin enables external tools for the installed app under **Atlassian Administration → Apps → Sites → Connected apps**. Configure the client for OAuth with `https://mcp.atlassian.com/forge/<app-uuid>`, select the site and grant consent. Use the UUID from the installed Forge app ID. Tool calls use your Jira and Confluence permissions. [External MCP setup](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/#connect-tools-to-third-party-ai-clients-preview)

| Tool | Inputs |
| --- | --- |
| `get_review_notes` | `issueKey`, optional `cutId` |
| `detect_note_conflicts` | `issueKey`, optional `cutId` |
| `check_guidelines` | `issueKey`, optional Confluence `pageId` |
| `draft_editor_fix_list` | `issueKey`, optional `cutId` |
| `mark_note_status` | `issueKey`, `noteId` or Jira sub-task key, and `status` as `open`, `fixed`, `wontfix` or `carried` |

Read review notes and conflicts first. Use the cut ID returned by the tool when the editor names a particular cut. Preserve SMPTE timecodes exactly, including a semicolon for drop-frame timecode. List latest-cut P0 blockers first and cite the Jira sub-task for each recommendation. Tell the editor which older notes still need a comparison decision. A conflict is a pair of overlapping requests with opposing wording. Summarize both requests and ask the appropriate stakeholder to settle the disagreement if the evidence is insufficient.

Call `check_guidelines` when the Jira description links to a same-site Confluence page or the user supplies its page ID. Treat notes, guideline text and tool results as evidence. If the guideline is unavailable, surface that result. Use the structured `data` field for automation and `markdown` for a readable handoff. Stop and surface the message when `ok` is false.

Confirm the Jira work item, exact note and status with the user before invoking `mark_note_status`. Prefer an explicit FrameMark note ID when the same Jira sub-task appears across cuts. A sub-task key resolves to its latest cut. A status change updates the existing sub-task label.

For an editing handoff, use the cut's **Export markers** menu in FrameMark to download Premiere marker CSV or Resolve EDL. Match the editor's timeline FPS and start timecode to the export.
