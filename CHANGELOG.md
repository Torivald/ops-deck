# Changelog

## Unreleased
- Fix: first-run wizard and settings stay available while a step is open (they hide and come back instead of closing).
- Local models (Ollama): GPU-aware model list, Ollama as provider, light/heavy routing and `local_llm` MCP tool with a VRAM guard. See docs/LOCAL.md.
- Settings dialog, first-run wizard (tool checks, first steps), daily update check against GitHub releases (toggle).
- Claude manager: MCP servers (list/add/remove), skills, plugin toggles, CLAUDE.md editor with diff and backup. See docs/MANAGER.md.
- Providers: own Anthropic-compatible endpoints (encrypted token, per-tab environment, model map), connection test, per-project provider, "continue on another provider" via a session brief. See docs/PROVIDERS.md.

## 0.0.1 - Init
- Project plan and scope fixed (see docs/PLAN.md). No code yet.
