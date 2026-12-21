# Saved Chat Tabs

Free, independent preview for desktop VS Code 1.106+ and the official OpenAI Codex extension. No paid tiers, npm install, path setting, account migration or separate API key. ChatGPT plan limits still apply when you send a message.

## Open two saved chats

1. In a trusted local folder, run **Saved Chats: Open Sidebar** from the Command Palette.
2. Pick an existing conversation. Click **Chats** to open the list again and choose a second one.
3. Switch tabs by title. The star pins a conversation at the top of the list. Closing a tab leaves the original chat intact.
4. Use the refresh arrow for changes made in the official extension. Use **Open in Codex** for the official interface. That shortcut depends on the installed extension's local URI handler.

## Scope

- The list comes from the local Codex app server. It requests non-archived interactive threads for the current account, hides subagent and Guardian entries, and shows up to about 2,000 recent chats across folders. **This workspace** narrows the list. Only chats returned by the local server are available. There is no Claude integration.
- Reading a tab fetches the last 20 turns. **Load earlier messages** expands the view up to 300 turns. Codex replies support Markdown headings, lists, tables, links, quotes and code blocks. Remote images and embedded HTML stay inactive. Use the official extension for the full tools, attachments and approval controls.
- **Weekly** shows the remaining percentage and local reset date for the seven-day Codex limit when available. Refresh to check again.
- Use the bottom-right model button to choose a model and reasoning level for the current tab. Choices stay in memory. **Use chat setting** leaves model selection to the resumed session.
- **Send** or Ctrl+Enter resumes that same thread through the installed Codex backend. Send only from the original trusted project. Let any active work finish first. Avoid working on one thread in two clients simultaneously. If the official client holds a thread lock, continue there. A turn may run commands and change files under your existing Codex configuration. Additional approval requests are declined here. Replying requires ChatGPT auth, the OpenAI provider and a supported sandbox. Keep using the official extension if the backend cannot resume the thread here.
- The extension starts the bundled Codex app server over standard input/output when its view opens. It does not read auth files, change config, import or export your history, connect to a third-party service, install packages, or collect telemetry. The official Codex server handles account, history, tools and model access. VS Code workspace state contains tab and pin IDs. Drafts live in memory and do not survive a window reload.
- To remove, uninstall Saved Chat Tabs. No edits to settings.json are needed. All extension source is plain text in the VSIX archive.

## Verification

The local Codex 0.172.0-alpha.2 app server returned separate titles and messages from seeded test conversations on Linux. A simulated extension host and DOM exercised lookup, filters, tabs, drafts, pins, layout restore, no-login handling and mocked reply routing. The host sandbox blocked live thread resume. Windows VS Code and live replies are unverified.
