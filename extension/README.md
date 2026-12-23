# Agent Tabs

Agent Tabs is a free, independent extension for desktop VS Code 1.106+. It is not affiliated with or endorsed by OpenAI.

Keep the official OpenAI Codex extension enabled and sign in with your own ChatGPT account. Open a trusted local folder, run **Agent Tabs: Open Sidebar** from the Command Palette and select a conversation or click **+**. Your ChatGPT plan limits still apply.

## Agent preferences

Use the gear menu to choose the default agent for new chats. Each agent remembers its own model, reasoning and approval defaults in the workspace. Existing chats keep their original agent. Their drafts, pins and queues keep their existing Codex storage keys.

Controls appear only for supported features. An agent without usage or context data leaves that part of the bar empty. Codex is currently the only available agent.

If an agent cannot load its chats at startup, Agent Tabs keeps its saved tabs and pins. Refresh after the agent reconnects to restore them. Restored follow-ups stay paused until you review them.

## Switching windows

A banner identifies another Agent Tabs workspace holding the chat. **Switch window** opens the VS Code window picker. Choose the named workspace. Windows exchange chat IDs, a workspace name and a timestamp in local extension storage. Entries expire after 12 seconds. Official Codex windows do not publish this information.

VS Code notifications for background replies, questions and approvals include **Open chat**. Turn them off in the gear menu.

When you leave a VS Code window or hide the Agents sidebar, the extension releases idle connections so another window can continue the conversation. Tabs for the same agent share a connection. Active turns, pending approvals and new chats awaiting their first message can delay release. Agent Tabs briefly retries a busy writer when resuming and keeps your draft if the chat stays locked. It never automatically resends a message.

## Chats in other folders

The workspace notice shows the chat’s folder and three actions.

- **Continue here** enables replies in that single folder for this chat until reload. Explorer, the saved chat folder and the **This workspace** filter stay unchanged.
- **Add to workspace** adds the folder to Explorer in this window. After **Continue here**, click the folder path above the idle chat and choose **Add to workspace** at any time. The chat keeps its working folder. VS Code may restart extensions when switching to a multi-root workspace. If custom editors are open, Agent Tabs lists them before the switch. Save and close them and retry, or select **Continue to VS Code** for the native restart flow. Finish active work first. If you cancel the restart, allow up to ten seconds before retrying. Drafts and queues belong to the original workspace.
- **Open folder** opens the chat in a separate window.

## Open two saved chats

1. In a trusted local folder, run **Agent Tabs: Open Sidebar** from the Command Palette to open **Agents**.
2. Click a conversation to switch to it, or middle-click to open a background tab and keep browsing the list. Middle-clicking an open chat leaves its tab in place.
3. Switch tabs by title, drag to reorder, or middle-click to close an idle tab. Right-click for Rename, Pin, Archive and Close. Renaming changes the title in Codex. Pinning moves the chat to the top of the list.
4. Use the refresh arrow for changes made in the official extension. Use **Open in Codex** for the official interface. That shortcut depends on the installed extension's local URI handler.

The chat list defaults to **Groups**. Click a heading to collapse or expand it. Chats are alphabetical within each group. A title like `CORE: Dashboard` appears as `Dashboard` under **CORE**. Hover to see the full title and folder. **A–Z** and **Recent** show one flat list by full title or latest activity. Pinned chats stay in a separate section at the top with full titles in every view. Agent Tabs remembers the view and collapsed groups per workspace. Switching views leaves open tabs in place.

Choose **Archive** beside the star and confirm to move a conversation into the Codex archive. This closes its tab and removes its pin. To bring it back, select **Archived** from the **All folders** dropdown, choose **Restore** and confirm. Switch back to **All folders** to open it. These actions use Codex's archive across workspaces. Closing a tab alone never archives it.

Agent Tabs lets you read chats across workspaces. To keep commands and edits in the intended project, replies require the chat’s working folder to be inside the workspace or explicitly confirmed for this chat. **Open folder** opens the original folder in a new VS Code window, shows the **Agents** sidebar and selects the same conversation. Trust the folder if prompted and appropriate. The request expires after two minutes and uses extension storage. Drafts stay in the original window. If a turn is still running elsewhere, wait for it to finish and select **Retry**.

## Scope

### Chats and settings

- **＋** in the tab strip starts a Codex chat in an open folder. Send the first message before reloading to ensure Codex saves it. **Fork chat** in the tab menu or composer creates an independent conversation from an idle chat in the workspace.
- **⚙** sets workspace defaults for model, reasoning and approval mode. Explicit tab choices take priority. Choose grouping by working folder or by the text before the first colon, such as GIT or FEAT. Search expands matching groups. Automatic refresh checks for changes every minute while the sidebar is visible and idle.
- Scroll over the tab strip to move sideways. Right-click to close other tabs or tabs to the right. Bulk closing preserves busy and pinned tabs by default. **Ctrl+Shift+T** with focus in the **Agents** sidebar reopens a closed tab in this session. The same action is on the tab menu.
- Tab indicators show drafts (✎), working (◌), questions (?), approvals (⚠), completed (✓), stopped (■) and failed (✕). **Context** beside Weekly shows the last reported percentage used per chat. Hover for counts and time. The extension saves counts and timestamps locally across reloads. It can recover an older reading from the last 1 MB of the local Codex session log identified by the server. A dash means no reading is available yet.

### Working with Codex

- Type a hyphen and a space at the start of a line for a bullet. **Shift+Enter** continues bullets and numbered lists at the same indentation. Press it again on an empty item to leave the list. **Enter** still sends. The same list shortcuts work when editing a queued message.

- Select conversation text and click **Reply to selection** to insert a quotation. On a queued row, use the pencil to edit in place, then Save or Enter. Escape cancels. Arrows reorder pending rows.
- Type **/** for the local command menu. Use **/plan** and **/default** to switch modes for subsequent turns, **/new** or **/fork** for chats, **/model**, **/permissions** and **/settings** for controls, **/rename** for the title and **/status** for usage. Enter a command on its own.
- Long messages you send collapse after 14 lines. Choose **Show more** to expand them or open Find to search the full text. Hover over a reply or use Tab to reach its copy and bookmark controls.
- Question times appear inline when available. The empty composer uses one row while a question is open. Weekly usage and context stay visible when available.
- Questions appear in a card above the composer. Click a numbered choice to answer immediately, or type a custom response and press Enter or **Send**. For a group of questions the last step sends the answers together. **Skip** leaves a question unanswered. **×** dismisses the group. Neither action approves commands or edits.
- **Awaiting response** means the agent requested a blocking answer. **Question** means it can continue working. Agent Tabs sends an asynchronous answer into the running turn or as a follow-up if the turn has finished. The card keeps its own draft across tab switches. Answered questions appear as quoted replies in history. Old history does not reopen question cards.
- Expand command rows to inspect available output, limited to the last 32,000 characters per command. **Open diff** compares recorded before and after hunks in a read-only VS Code diff. It omits unchanged regions outside recorded hunks. Repeated edits are shown in sequence.

### Conversation details

- Double-click a tab to rename it. Hover to preview its latest saved response. The header timer shows elapsed time while a reply runs. New workspace preferences group chats by title prefix. Existing preferences are preserved.
- Flag a message to bookmark it in this workspace. Use the header flag to filter loaded messages, and load earlier messages for older bookmarks. Each code block has its own **Copy** button.
- **Edit & branch** forks before the selected turn and places the original text in a new draft. Review the text and reattach any images before sending. This is available on the first text prompt of a saved turn in an idle, writable chat.
- Use **⇩** to save the conversation as Markdown in a folder you choose. The export includes user and assistant text across history pages. It omits image data, tool logs and file diffs. Review the file before sharing.
- On startup, Agent Tabs removes temporary copies older than 24 hours if the owning extension host on this computer has stopped. Active windows keep their copies even after 24 hours. Cleanup skips uncertain ownership, including copies created before 0.1.31.
- Drag files onto the message box. Confirm original paths when available. If VS Code hides paths, images get previews. For documents such as CSV, PDF or Word files, confirm temporary copies (20 files, 20 MB total). Copies stay in local extension storage until removed or the extension closes normally. A crash can leave copies behind. Use **+** for originals you want edited or referenced later. Codex file permissions and available document readers still apply.

- **This workspace** includes chats whose working folder is an open VS Code folder or a subfolder. Confirming an outside folder for replies leaves it under **All folders**.
- **Ctrl+F** searches loaded conversation text. Enter and Shift+Enter move between matches. Escape closes search. Use **Load earlier messages** for older turns. The down arrow returns to the latest message.
- Click a Codex file citation to open the file. Hover to see the full path. PDFs use the default system viewer. Links must stay inside the workspace or the chat folder approved for this session.
- Hover over a message for its local timestamp when available. Older messages can use the start or end time of their turn. The copy button beneath a reply copies the Markdown source.
- The composer grows with the draft up to 35% of the panel height. VS Code saves draft and queued text locally per workspace and chat. Closing an unused, unpinned new chat with no draft releases its hold on the shared connection.

- During a reply, **Thinking** and tool activity appear below the latest message. Consecutive commands share a count. Completed turns keep these summaries inside **Worked for**.

- Click the folder above an idle conversation to change its working directory. **Use current workspace** includes all open local folders. **Manage workspace folders** lets you select a subset and choose the primary working folder. Add other folders to VS Code first with **File → Add Folder to Workspace**. This uses experimental Codex workspace roots.
- **Choose folder** selects a single folder. Confirm in this window. An outside folder stays available for replies in this chat until reload or another selection. The saved working directory persists, and Explorer stays unchanged. **Restore original folder** returns to the first recorded folder as a single root. Review the paths before confirming. The change affects the saved Codex chat and future turns. Files stay in place.
- Agent Tabs records the original and selected paths by chat ID in local extension storage. Codex can report an older folder in the list, so opening a tab checks its current working directory. A loaded chat may need a fresh connection. Finish other Agent Tabs tasks first. Windows drive letters display in uppercase.

- While Codex works, typing or pasting an image changes Stop to a send arrow. **Enter** or the arrow queues a follow-up above Weekly. **Shift+Enter** inserts a line break. Choose **Steer** to deliver a row immediately into the running turn. Otherwise queued messages run one per successful turn in order, even when you switch tabs. Click the text to return a row to an empty composer, the up arrow to move it first, or the trash icon to remove it. Stop and errors pause pending rows for manual sending. Approval requests still require a separate decision.
- Restored queues start paused. Check history before sending. Queued attachments survive sidebar recreation within the same extension host. After a full restart, click a row marked **Reattach** to recover the text and attach the missing items again. The queue saves text, order, edits, folder and attachment count locally. It keeps image data and file references in memory only.
- If Codex disconnects during a reply, the visible sidebar tries once to reconnect and read history. Use **Refresh** if needed. Review the last message before retrying, especially if the connection dropped during submission.

- Sent screenshots appear as right-aligned thumbnails. Click to preview, click the preview to zoom, and press Escape to close. Reopened chats can display images when Codex returns embedded image data. External URLs and local paths in saved messages are never loaded automatically.

- Paste screenshots into the message box with **Ctrl+V**. Click a thumbnail to remove it. PNG, JPEG and WebP images share a 20 MB limit per draft. They stay in memory until sent, removed or reloaded. You can send a screenshot by itself or with text.

- Press **Enter** to send or **Shift+Enter** for a new line. Ctrl+Enter also sends. The draft stays visible and read-only until Codex acknowledges or rejects the submission. If a request times out, check the conversation before retrying to avoid a duplicate.

- On startup Agent Tabs checks for an **Open folder** request before startup finishes. Only a matching request asks for sidebar focus. VS Code may briefly display its previous view while restoring the window. The official Codex extension can stay hidden in the sidebar, but keep it installed and enabled for its bundled executable.

- Completed turns group progress under **Worked for** when timing is available, or **Work details** otherwise. Expand the row to see progress and tool activity. The edited-files card lists recorded patches after the answer. Select a file or **View changes** for read-only previews. Counts sum recorded edits, including repeated edits to a file. They can differ from a final Git diff. Missing counts display as a dash.

- The local Codex app server supplies separate active and archived lists for the current account. Each shows up to about 2,000 recent chats across folders and hides subagent and Guardian entries. **This workspace** narrows the active list. Only chats returned by the local server are available. There is no Claude integration.
- Reading a tab fetches the last 20 turns. **Load earlier messages** expands the view up to 300 turns. Codex replies support Markdown headings, lists, tables, links, quotes and code blocks. Remote images and embedded HTML stay inactive. Use the official extension for the full tools, attachments and approval controls.
- **Weekly** shows the remaining percentage and local reset date for the seven-day Codex limit when available. Refresh to check again.
- The bottom-right popup lists **Agent**, **Model** and **Reasoning** in order. Existing chats stay with their original agent. Codex is the only connected agent. Models without adjustable reasoning hide that row. The usage bar shows only available data. Choose **Agent** in the chat list to group chats by agent with pinned chats first. The bottom-right model button shows the saved reasoning level unless a workspace or tab choice overrides it. The model dropdown shows the effective model. Selecting a model resets reasoning to its supported default, falling back to its first available level. **Follow each chat** in workspace preferences leaves saved model choices in effect. Choosing another connected agent opens a new chat with its own defaults. If no level is reported, the model default is labeled as such. The picker offers Light, Medium, High, Extra high and Ultra when supported by the model. Selecting a level explicitly sets the displayed model.
- **+** adds file and folder paths to the prompt. PNG, JPEG and WebP files are sent as local images. Remove a selection by clicking its chip. Only choose content you intend to share. Sandbox permissions still apply to paths.
- **Ask for approval** requests manual review. **Approve for me** routes review to Codex. Agent Tabs remembers this choice per chat in the current workspace. Remaining command and file requests appear above the composer. Expand **Full command** to inspect the exact command, then choose **Allow once** or **Decline**. Unsupported requests are declined. Neither mode enables full access.
- **Microphone** is visible only on Windows and starts desktop speech recognition after confirmation. Speak one phrase and review the resulting draft. Click again to cancel. If unavailable, focus the draft and press Win+H for Windows voice typing.
- **Send** or Ctrl+Enter resumes that same thread through the installed Codex backend. Send only from the original trusted project. Let any active work finish first. Avoid working on one thread in two clients simultaneously. If the official client holds a thread lock, continue there. A turn may run commands and change files under your existing Codex configuration. Replying requires ChatGPT auth, the OpenAI provider and a supported sandbox. Keep using the official extension if the backend cannot resume the thread here.
- The extension starts the bundled Codex app server over standard input/output when its view opens. It does not read auth files, change config, connect to a third-party service, install packages, or collect telemetry. The official Codex server handles account, history, tools and model access. VS Code workspace state contains tab, bookmark and pin IDs, preferences, draft text and queued message records.
- To remove, uninstall Agent Tabs. No edits to settings.json are needed. All extension source is plain text in the VSIX archive.

## Verification

The offline Windows build checks simulated tabs, rendering, model selection, attachment routing, approval decisions and dictation results. Windows loaded the desktop dictation grammar. These checks do not record audio or send live turns.
