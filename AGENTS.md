# Saved Chat Tabs

Maintain the local VS Code extension in this folder. The official OpenAI Codex extension is the development assistant and supplies the bundled Codex executable. Keep the project independent of the user's other repositories.

## Product goals

- Keep multiple existing Codex conversations in graphical right sidebar tabs. Preserve pinning, search, tab restore, and separate drafts. Hide Guardian reviews and generated subagent chats.
- Keep the extension free, local and usable on Windows without a separate npm setup. Use the installed Codex extension's executable path and existing ChatGPT sign-in. Avoid API key fallback and paid dependencies.
- Claude integration is a future option. Currently only Codex is implemented.
- Do not edit other installed extensions, stored conversations, account files or global settings to implement a feature. Respect workspace trust, file permissions, approval decisions and account limits. Never use a real work chat as a test fixture.

## Work cycle

1. Read README.md and extension/README.md for current behavior and limitations. Inspect the relevant source before changing it. Preserve edits already in the working tree.
2. Implement the requested change and cover it in test.cjs where practical. For a release, bump the version once in extension/package.json. Keep the ID local-tools-jb.saved-chat-tabs and existing workspace state keys stable. The build substitutes the manifest version.
3. Run .\Build.cmd on Windows. It runs the offline tests and creates the versioned package under dist. With Node 20+ available, node build.cjs does the same. If adding runtime files, update the build file list and content types.
4. If asked to install updates, use the normal VS Code CLI with the exact built file, e.g. code --install-extension ".\dist\Saved-Chat-Tabs-0.1.1.vsix" for version 0.1.1. Check code --list-extensions --show-versions for the installed version. Use the intended profile. Keep previous packages available for rollback. Let the user reload their window when ready so the active maintenance chat is not interrupted.
5. Report the version, what changed, what passed and any gaps in live testing. Distinguish mock results from actual Windows and Codex behavior.
