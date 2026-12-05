# Changelog

## Unreleased
- Bulk «Удалить хосты…» (filter, select, IP-named hosts) and «Удалить все хосты без списка» in the «Без списка» menu.
- ssh config: hosts covered by a mask but with a known address get their own `HostName` block first; knock uses `Match originalhost`, so it still matches and knocks the real address.
- ssh tab: when the name does not resolve, the app asks for the real address, remembers it and reconnects; a known address is passed with `-o HostName=` when the config has none.
- Unified look of controls: buttons, inputs, selects, toggle switches instead of checkboxes, dialogs; readable permission status in settings.
- Hosts can be deleted (menu «Удалить хост…»); lists: delete the folder only, or the folder together with its hosts; deleted hosts are not brought back by re-imports (menu «Хосты» → «Вернуть удалённые хосты»).
- «Claude рядом» is pinned at the right of the tab bar and stays visible with many tabs; tabs keep a readable width and scroll; thin dark scrollbars everywhere.
- ssh: missing user / address is taken from ssh-config masks, linked sources or asked once and remembered; address also from a machine with the same short name.
- Standalone desktop app (Electron shell in `desktop/`) with the same page and the same `desktop` API, no Claude account needed; Windows installer (NSIS) + portable exe, Linux AppImage + .deb built by GitHub Actions on `v*` tags. See docs/DESKTOP.md.
- Linux: POSIX quoting for typed commands, nauclaude detection, clipboard hints, scripts/linux-check.sh, README section.
- VS Code stage 1: open projects, session folders and hosts (Remote-SSH) in VS Code; prepare VS Code extensions; plan for stages 2-3.
- Hosts from ansible, ssh-config and SecureCRT are linked by IP and similar names (user, port, ProxyJump filled in), duplicates can be merged; broker accepts hosts by name or IP, explains masks, decodes ssh errors, allows systemctl --failed.
- Settings show permission state.
- Inventory: group_vars/host_vars, inheritance, {{ inventory_hostname }} and ProxyJump from ansible_ssh_common_args (built-in parser); ssh connects from inventory data when ~/.ssh/config has no entry.
- Claude manager reads ~/.claude.json, plugin skills and project CLAUDE.md files; claude runs via cmd on Windows.
- Simpler top bar (menus instead of ten buttons); "Claude рядом" docks claude to the right of a host terminal with the host access status.
- Fix: first-run wizard and settings stay available while a step is open (they hide and come back instead of closing).
- Local models (Ollama): GPU-aware model list, Ollama as provider, light/heavy routing and `local_llm` MCP tool with a VRAM guard. See docs/LOCAL.md.
- Settings dialog, first-run wizard (tool checks, first steps), daily update check against GitHub releases (toggle).
- Claude manager: MCP servers (list/add/remove), skills, plugin toggles, CLAUDE.md editor with diff and backup. See docs/MANAGER.md.
- Providers: own Anthropic-compatible endpoints (encrypted token, per-tab environment, model map), connection test, per-project provider, "continue on another provider" via a session brief. See docs/PROVIDERS.md.

## 0.0.1 - Init
- Project plan and scope fixed (see docs/PLAN.md). No code yet.
