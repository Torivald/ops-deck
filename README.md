# Ops Deck

A cross-platform (Windows / Linux) control center that puts the real `claude`
CLI, SSH sessions and everyday DevOps tools into one window.

**Status: 0.0.1 Init.** Planning stage, no code yet. See [docs/PLAN.md](docs/PLAN.md).

## Install
Two forms, same code: the claude.ai artifact ("install as app" in Claude) and a standalone desktop app with installers — Windows `OpsDeck-Setup-x.y.z.exe` (+ portable exe), Linux AppImage and `.deb` — attached to [GitHub releases](https://github.com/Torivald/ops-deck/releases). The standalone shell needs no Claude account; see [docs/DESKTOP.md](docs/DESKTOP.md).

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

## Linux

The app is the same page on Windows and Linux; platform differences are handled in code (shells, quoting, token storage, clipboard).

1. Install the app from the published artifact through Claude's "install as app" option on Linux and allow the `full-access` permission when asked (it is asked again after each new version).
2. Run `scripts/linux-check.sh` to see which tools are missing: `bash`, `ssh`, `git`, `node` and `claude` are required; `curl`, `code` (VS Code), `ansible-inventory`, `wl-paste` or `xclip` (clipboard screenshots), `nvidia-smi`, `ollama` are optional.
3. Differences from Windows: provider tokens live in `~/.ops-deck/secrets/<id>.token` with mode 600 (Windows uses DPAPI); provider launchers are `sh` scripts; SecureCRT sessions are read from `~/.vandyke/SecureCRT/Config/Sessions` by default.

Not verified on a real Linux desktop yet: I could only run the core modules and tests on Linux. Please report what fails; the handoff prompt in `docs/handoff/` is the place to describe it.
