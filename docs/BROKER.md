# Host access broker

Claude gets no ssh keys and no ssh-agent. It asks the broker to run a command on a host; the Ops Deck app decides and runs it.

Flow: `claude` → MCP tool `host_run` (`~/.ops-deck/broker/mcp.js`) → request file → Ops Deck → rules (`src/core/broker.js`) → optional confirmation dialog → `ssh -o BatchMode=yes <host> <command>` run by the app → response file → Claude.

- Access is granted only in the app UI ("Доступ Claude к хостам", or right-click a host), per host or mask, read-only or read-write, with an expiry, and can be revoked at any time.
- Read-only allows a fixed list of diagnostic commands and pipes into grep/head/tail/wc. No `; & || > < ` and no `$( )`, no `find -exec`, no reading of obvious secrets.
- `prod`-tagged hosts ask for confirmation of every command. Read-write also asks for any command that changes state.
- Every request and outcome is appended to `~/.ops-deck/broker/journal.log`.
- Hosts that need a typed password are not reachable through the broker (it runs ssh with `BatchMode`); use a key or ssh-agent for those.

## Limits (be honest about them)
The broker is a guard rail for the assistant, not a sandbox against a hostile local process. Grants are stored in `~/.ops-deck/state.json`, so anything that can write that file as you can change them. To keep Claude itself out of it, add deny rules to your Claude Code settings, for example `Read(~/.ops-deck/**)` and `Edit(~/.ops-deck/**)`, and do not give Claude other ways to reach your ssh keys.

## Integrations for Claude (GitLab)
The same request files carry `kind: "integration"` requests from the MCP tool `gitlab` (and `integration_list`, which reads `~/.ops-deck/broker/integrations.json`: names, kinds, addresses, no tokens). The app picks the integration (named in the request, a project default, or the only one), checks `src/core/integrations.js` policy, asks the user when required, and calls the server with the user's token. Only a fixed whitelist of actions exists (`src/core/gitlab.js`); there is no raw API passthrough, so force-push, deleting refs, runners and CI variables cannot be reached. Rules: docs/INTEGRATIONS.md.
