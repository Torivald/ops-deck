#!/bin/sh
# Ops Deck on Linux: checks the tools the app calls and says what each one is for.
ok=0
check() { # name, purpose, required(1/0)
  if command -v "$1" >/dev/null 2>&1; then printf '  ok       %-18s %s\n' "$1" "$2"
  else printf '  %-8s %-18s %s\n' "$( [ "$3" = 1 ] && echo MISSING || echo missing)" "$1" "$2"; [ "$3" = 1 ] && ok=1; fi
}
echo "Required:"
check bash "terminal tabs" 1
check ssh "host connections" 1
check git "cloning project repositories" 1
check node "broker and local-model MCP servers" 1
check claude "Claude Code tabs" 1
echo "Optional:"
check curl "update check, connection tests" 0
check code "VS Code integration" 0
check ansible-inventory "reading ansible inventories (a built-in parser is the fallback)" 0
check wl-paste "screenshots from clipboard on Wayland" 0
check xclip "screenshots from clipboard on X11" 0
check nvidia-smi "GPU guard for local models" 0
check ollama "local models" 0
[ "$ok" = 0 ] && echo "All required tools found." || echo "Install the MISSING tools above, then restart Ops Deck."
exit $ok
