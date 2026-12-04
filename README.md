# Ops Deck

A cross-platform (Windows / Linux) control center that puts the real `claude`
CLI, SSH sessions and everyday DevOps tools into one window.

**Status: 0.0.1 Init.** Planning stage, no code yet. See [docs/PLAN.md](docs/PLAN.md).

## Idea
Ops Deck is a thin shell around tools you already use: it embeds the real
`claude` CLI and your system `ssh` in terminal tabs and adds an inventory,
a Claude config manager and a few workflow helpers. It does not do anything
the console versions cannot do; it just puts them in one place.
Credentials and keys stay in your local environment.

## Planned features
- Terminal tabs: `claude` per project, SSH, docker, WSL, ansible
- SSH inventory with groups and tags, generated `~/.ssh/config`, ProxyJump, SFTP, tunnels
- Claude access to hosts only after you grant it (read-only or read-write), revocable
- Claude manager: search/install MCP, plugins and skills, edit CLAUDE.md
- Worklog and handoff helpers
- First-run wizard to choose modules; settings to toggle them later
- Provider manager: add and switch Anthropic-compatible providers per project
- Projects and session history for Claude, organized like hosts
- Local models: manage Ollama-style runtimes and let Claude delegate routine work to them
- Update check from GitHub releases (checksum verified)

## Disclaimer
This is a public community project provided **as is**, under the MIT license.
The author is not responsible for how it is used or for any damage it may
cause. Use it at your own risk and follow your organization's policies.
Ideas, issues and pull requests are welcome.
