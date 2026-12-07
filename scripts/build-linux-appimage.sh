#!/bin/bash
# The one Linux package of Ops Deck: an AppImage built on AlmaLinux 8 (glibc 2.28), so the terminal module (node-pty,
# compiled here: it has no linux prebuild) loads on every distribution from Debian 10 / RHEL 8 to the newest ones.
# Runs inside `almalinux:8` with the repository in the current folder (CI) or at /src:
#   docker run --rm -v "<repo>:/src" -w /src almalinux:8 bash scripts/build-linux-appimage.sh
set -e
NODE=v22.21.1
dnf install -y -q gcc-c++ make python3.11 xz tar binutils git >/dev/null
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1)" != v22 ]; then
  curl -fsSL "https://nodejs.org/dist/$NODE/node-$NODE-linux-x64.tar.xz" | tar -xJ -C /opt
  export PATH="/opt/node-$NODE-linux-x64/bin:$PATH"
fi
export PYTHON=/usr/bin/python3.11
echo "node $(node -v), $(ldd --version | head -1)"
npm --prefix desktop install --no-audit --no-fund 2>&1 | tail -1
npm --prefix desktop run prepare-app >/dev/null
npm --prefix desktop run dist -- --linux AppImage --publish never
# the terminal module must not need anything newer than glibc 2.28, and it must load
P="$PWD/desktop/release/linux-unpacked/resources/app.asar.unpacked/node_modules/node-pty/build/Release/pty.node"
need=$(objdump -T "$P" | grep -o 'GLIBC_[0-9.]*' | sort -uV | tail -1)
echo "pty.node needs $need"
[ "$(printf '%s\nGLIBC_2.28\n' "$need" | sort -V | tail -1)" = GLIBC_2.28 ] || { echo "pty.node needs a glibc newer than 2.28"; exit 1; }
node -e "require(process.argv[1]); console.log('pty.node loads')" "$P"
