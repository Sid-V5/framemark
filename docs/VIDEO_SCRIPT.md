# FrameMark public YouTube demo

**Final runtime 3:57.** Record on a live Jira Cloud demo site using one account. Record the screen first and read the narration over the edit. Cut loading and sync waits. Keep Jira's rejection and acceptance readable for three full seconds each.

## Before recording

- Use a disposable company-managed Jira project with sub-tasks and attachments enabled. In the new workflow editor, publish **FrameMark approval gate** on the parent work item's **Clear for launch** transition from **In Review** to **Accepted**. Verify the rule on that transition. Use **To Do** and **Done** on the sub-task workflow and rehearse moving between them. Check those labels on the live site. In Jira's status menu, use **Accepted** for the release. If Jira shows transition names, use **Clear for launch** in both attempts. [Judge setup](JUDGES.md)
- Start in a fresh demo project for the take. **Load launch demo** reopens the existing demo in a project. In project navigation, open **FrameMark**, check **Project setup check**, then click **Load launch demo** and **Open review**. On the parent work item, open the **FrameMark** panel. Start at **Cut v1** with the original notes, no conflict decision and all three roles assigned to the account that loaded the demo. Keep the parent and sub-tasks handy in separate tabs. [Demo setup](JUDGES.md)
- Set the browser window and capture to 1920 × 1080. Start at 100% browser zoom. Widen the issue view and check that both timecodes, the Jira key and the full rejection are legible in a 1080p preview. Use a demo account and hide personal information, especially the email address in the Jira header or account menu. Check tabs, notifications, attachments and the approval record for details to crop or mask.
- Use a Rovo-enabled site with Confluence connected. Link a readable same-site Confluence page from the Jira work item's description. Put the three-second beta disclaimer rule on that page. Test the inaccessible-page case in rehearsal with a restricted page and check that Cut Director reports it could not read the rule. Restore the readable page for the take. Record the 30-second Rovo insert while both Cut v1 notes are open, before clicking **Record decision**.
- Put the verified FrameMark Jira sharing link and the judge setup guide in the video description. Confirm the sharing link reaches the Jira Cloud site picker.

## Screen actions and narration

### 0:00 to 0:15 | Who owns the release

- **On screen.** Start on the Jira work item **Coverline Desk launch video**. In **FrameMark**, click **Cut v1** and the note starting **Product Marketing: Replace $18**. Show the $18 card at **00:00:22:00**. Cut to the **Description** line with the approved **$24 per seat per month**. Keep the Jira work item key visible.
- **Say.** “I own the launch. I release the video in Jira. This cut says eighteen dollars a seat. Product Marketing approved twenty-four. Let’s see what happens when I try to release it.”

### 0:15 to 0:39 | Make a fresh note and open the Jira evidence

- **On screen.** In **Cut v1**, click the title note's timeline marker, **Jump to 00:00:04:12**. Click **Rectangle** under **Tools** if the toolbar is collapsed, then drag a box over the feature title. Enter “Keep the feature title inside the safe area.” in **New note**, set **Note priority** to **P1** and **Note category** to **Brand**, then click **Create note**. Show the new key on the note. In Jira, open that sub-task by its displayed key. Under **Attachments**, click the new `framemark-*.png`. Hold on the box in the image before returning to the parent.
- **Say.** “I’ll draw a box around this title and leave a note. FrameMark creates this Jira sub-task. Here’s the image attached to it. The editor can see exactly where I drew the box.”

### 0:39 to 0:52 | Record the disclaimer decision

- **On screen.** On Cut v1, click **Conflict** on the **Legal: Keep** note. Show the Legal and Creative instructions at **00:00:21:00** in **Conflicting notes**. Capture the later Rovo insert here, then select the radio option starting **Legal: Keep**. Enter “Keep the beta disclaimer visible for at least three seconds.” in **Decision rationale** and click **Record decision**.
- **Say.** “Creative wants this line removed. Legal needs it on screen for three seconds. I’ll keep Legal’s note and record why.”

### 0:52 to 1:22 | Carry the same Jira sub-task to Cut v2

- **On screen.** Click **Load demo Cut v2**. In **Re-cut triage**, show the price note's Jira key and both $18 frames, **Cut v1 · 00:00:22:00** and **Cut v2 · 00:00:20:00**. Click **Confirm carry**. To check the other two blockers, click **Close triage**, use the **Timeline scrubber** and **Play** to check the blur through the shot and the disclaimer for three seconds, then reopen triage with **Review [count] notes on Cut v2**. Click **Mark fixed** on the Privacy and Legal rows, then **Close triage**. In **Release decision**, click the blocker row with the same price Jira key and **Cut v2 · 00:00:20:00**. Hold on the carried note and its **Originally Cut v1** line. Trim the navigation between checks in the edit.
- **Say.** “Here’s cut two. The price card moved from twenty-two seconds to twenty. It still says eighteen. I carry the note forward and keep the same Jira key. The blur and the disclaimer are fixed. The price still blocks the release.”

### 1:22 to 1:37 | Jira refuses the release

- **On screen.** On the parent work item, open Jira's own **In Review** status menu. Choose **Accepted**, the destination for **Clear for launch**. Leave the status and the full rejection on screen. From **1:31 to 1:34**, hold still on the error so the price sub-task key and the missing **Brand**, **Legal** and **Product Marketing** sign-offs are readable.
- **Say.** “I try to release it. Jira blocks me. It shows the price sub-task and whose sign-offs are missing.”

### 1:37 to 2:09 | Verify Cut v3 and clear the blockers

- **On screen.** In **FrameMark**, click **Load demo Cut v3**. In **Re-cut triage**, show the $18 and $24 frames, then click **Mark fixed** on the price row. Briefly use **Close triage**, the **Timeline scrubber** and **Play** to check that both the email and Slack channel stay blurred through the shot and the disclaimer stays up for at least three seconds. Reopen with **Review [count] notes on Cut v3** and click **Verify fixed** on Privacy and Legal. Open **[count] other notes** if collapsed, check **veyldock.example/coverline-desk** on the end card and click **Mark fixed** on the P1 link note. Click **Close triage** and show **0 P0** in **Release decision**. Use jump cuts between checks and keep the three-second disclaimer visible in playback.
- **Say.** “Cut three says twenty-four. I check the blur through the whole shot and time the disclaimer again. The end link also matches the brief. All the release blockers are now clear.”

### 2:09 to 2:28 | Sign off on Cut v3

- **On screen.** With **Cut v3** selected, click **Sign off as Brand**, **Sign off as Legal** and **Sign off as Product Marketing** in order. Show the three **Signed** labels and **Ready for Jira approval**.
- **Say.** “I loaded the demo, so it assigned all three roles to my account. I sign once for Brand, once for Legal and once for Product Marketing. All three sign-offs are for cut three.”

### 2:28 to 2:41 | Jira accepts the same transition

- **On screen.** On the same parent work item, open Jira's **In Review** status menu again and choose the same **Accepted** entry for **Clear for launch**. Hold on the work item key and native **Accepted** status from **2:36 to 2:39**.
- **Say.** “I’ll choose the same status in Jira. This time it goes through. The launch work item is now accepted.”

### 2:41 to 2:57 | Open the approval record

- **On screen.** In **FrameMark**, click **Check approval** if the panel needs a refresh. Click **Attach approval record**. Open the `framemark-approval-*.md` attachment from the parent's **Attachments**. If it downloads, open it in a text viewer. Hold on **Cut v3**, its **SHA-256**, the price frame times, the disclaimer decision and the three sign-offs. Use close crops from the same record if the sections do not fit together.
- **Say.** “I attach the approval record to the launch work item. It shows which video passed, where we checked the fix, and who signed for each role.”

### 2:57 to 3:16 | Close a blocker in Jira and show FrameMark update

- **On screen.** Open the carried price sub-task by the same Jira key. Between shots, use Jira's own status menu to set the sub-task to **Done** if needed and wait for it to sync. Start the shot on **Done**, then choose **To Do**. Return to the parent **FrameMark** panel and click **Check approval** after the update arrives. Show **1 P0** and the key. On the sub-task, open **To Do** and choose **Done**. Return to FrameMark, click **Check approval** after the update arrives and show **0 P0**. Keep the same account throughout. Cut the waits between the two updates.
- **Say.** “I reopen that same price sub-task in Jira. FrameMark shows one blocker again. I close it in Jira, and FrameMark goes back to zero. The three sign-offs still apply to this cut.”

### 3:16 to 3:46 | Rovo Cut Director for Best Agents

- **3:16 to 3:25 on screen.** Use the Cut v1 insert recorded before the decision. On the Legal note, click **Conflict**, then **Ask Cut Director**. Show the question with the live Jira key. In the Cut Director chat, follow up with “Cite the Legal and Creative notes with their cut and timecodes. Link the Confluence rule. Ask Legal to decide which instruction to keep.” Trim the wait for the reply.
- **3:25 to 3:46 on screen.** Hold on the actual reply. Show **Legal: Keep** and **Creative: Remove**, each with **Cut v1 · 00:00:21:00** and its note reference. Then show the linked Confluence rule requiring three seconds and the agent's question asking Legal to choose which instruction to keep. Keep the references and question readable in the finished edit.
- **Say.** “Here’s the same conflict before I made the call. I ask Cut Director, our Rovo agent, to pull up both notes. It points to Legal’s note and Creative’s note at twenty-one seconds in cut one. It links to the rule in Confluence and asks Legal which instruction to keep.”

### 3:46 to 3:57 | Install FrameMark

- **On screen.** Hold on an end card with **FrameMark for Jira Cloud**. Below it, show **Install link in the description**, then **Select your Jira Cloud site**, **FrameMark** in project navigation and **Load launch demo**. Keep **Approval gate setup in the judge guide** visible.
- **Say.** “Use the link below to install on your Jira Cloud site. Open FrameMark in your project and click Load launch demo. The judge guide covers setup.”

## B-roll to capture

- Cut v1's $18 card and the $24 line in the Jira brief.
- The new rectangle, the sub-task key and its annotated PNG at full size.
- The Cut v1 and Cut v2 cards with both timecodes, then the carried note with the same Jira key.
- Three clean seconds each of the native Jira rejection and **Accepted** status.
- The full blurred shot, three seconds of readable disclaimer playback and Cut v3's corrected price and end link.
- The three **Signed** labels, the approval attachment in Jira and close-ups of its contents.
- The price sub-task's **Done** status beside FrameMark's **0 P0**.
- The Rovo reply with both note citations, the Confluence rule and the question for Legal.
- The sharing link's Jira site picker and the project's **FrameMark** page with **Load launch demo**.
