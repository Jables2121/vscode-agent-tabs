# Agent Tabs

Manage local Codex conversations in the **Agents** sidebar in VS Code. Agent Tabs is an independent extension. Codex is currently the only supported provider.

## Getting started

1. Install desktop VS Code 1.106 or newer and the official OpenAI Codex extension. Sign in with ChatGPT.
2. From the checkout root run `node build.cjs` with Node.js 20+ or `.\Build.cmd` on Windows. No dependency installation is required.
3. In VS Code run **Extensions: Install from VSIX...** and select the package in `dist`. Reload the window when ready.
4. Open a trusted local folder and run **Agent Tabs: Open Sidebar**.

## Features

- Search, sort, group, pin, rename, archive and restore chats. Drag tabs to reorder them.
- Start or fork chats, edit earlier prompts in a branch, bookmark replies and export Markdown.
- Choose a model, reasoning effort and approval mode. Attach files, paste images and queue or steer follow-ups.
- Review commands and diffs, answer questions, track weekly and context usage and get background notifications.
- Switch workspaces, keep separate drafts and detect chats held by other Agent Tabs windows.

See the [full feature and shortcut guide](extension/README.md), [release history](CHANGELOG.md) and [MIT license](extension/LICENSE.txt).

## Using another computer

The checkout contains source code. Conversations, sign-in details, drafts and preferences stay local. On Bazzite, build with Node.js and select the VSIX inside the VS Code Flatpak. Make sure Codex works in that installation and the project folder is accessible to it. On Bazzite, Agent Tabs recognizes /home when it resolves to /var/home. The VS Code Flatpak can block the user namespaces required by the Codex Linux sandbox even when the sidebar connects successfully. Built-in voice dictation uses Windows speech recognition.

## Development

- **F5** loads the source in an Extension Development Host window. Run **Agent Tabs: Open Sidebar** there. This uses your local account when opening the panel. The automated tests use only simulated chats.
- **Ctrl+Shift+B** runs the default test and packaging task through the VS Code desktop runtime. The Windows command for Codex is `.\Build.cmd`. If Node 20+ is installed, `node build.cjs` works too. No npm packages are required.
- The package lands in `dist`. To install manually, run **Extensions: Install from VSIX...** in the regular VS Code window, select the new version and reload when ready. Keep a known working package for rollback.
- Packages use the filename `Agent-Tabs-<version>.vsix`. Keep `local-tools-jb.saved-chat-tabs` and the existing view IDs stable so upgrades retain workspace data and sidebar placement.

## Project files

- `extension/extension.js` handles VS Code, trust checks and message routing. `extension/common.js` contains shared path and usage checks.
- `extension/agents/registry.js` scopes chats to their owning agent. Each agent has an independent client, catalog, connection lifecycle and recovery timer.
- `extension/agents/codex/adapter.js` translates Codex operations, model choices and events. `extension/agents/codex/server.js` communicates with the bundled app server.
- `extension/panel.html`, `extension/panel.js` and `extension/style.css` render the right sidebar.
- `test.cjs` uses simulated VS Code, Codex and DOM objects to check behavior without opening an account or sending a real prompt.
- `extension/marked.min.js` is the bundled Marked 15.0.12 lexer (MIT, see `extension/Marked License.md`). The panel builds DOM nodes from tokens. The build remains offline.
- `build.cjs` packages the runtime files and excludes development files. The manifest template takes its version from `extension/package.json`.

See [the extension guide](extension/README.md) for supported operations and limitations.

## Adding an agent

Register a built-in adapter in the activation list and include its runtime files in `build.cjs`. Codex is the only production adapter. The second agent in `test.cjs` is an offline fixture.

- Export an `agent` descriptor with a unique lowercase ID, name, supported capabilities and optional native open action. Export a `Client` that accepts VS Code, the working directory, an event callback and a disconnect callback.
- Use native chat IDs inside the client. The registry adds an agent prefix outside the client. Legacy Codex IDs keep their original storage keys.
- Return models with an ID, display name, default level and supported efforts. Use an empty efforts array for fixed models. Advertise optional features only when implemented.
- Translate history into display rows and emit events such as `started`, `activity`, `delta`, `command` and `completed` with native thread and turn IDs. Emit a completion error as a message string. Resolve questions and approvals through the host. Decline unsupported permission requests.
- Return a flat chat record from `read`, including `id`, `cwd`, `writable` and `state`. Verify account access before sending. On resume or creation return `id`, `cwd`, `roots`, `writable` and `access`. The host accepts only `read` and `workspace` access. Return `{turnId}` from start and steer.
- Report a failed chat listing by rejecting the request. An empty successful list means the agent has no chats. The distinction lets the host preserve tabs and pins through an outage.
