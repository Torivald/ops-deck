#!/bin/bash
# Installs the Linux package meant for this distribution the way a user would (apt / dnf / zypper; AppImage elsewhere),
# starts Ops Deck in smoke mode (files, commands, a real terminal from inside the page) and removes the package again.
# Runs as root inside a clean distribution container (CI matrix):  bash scripts/linux-package-test.sh <folder with the packages>
set -e
DIR=$(cd "${1:-dist}" && pwd)
. /etc/os-release
echo "== $PRETTY_NAME, $(ldd --version 2>&1 | head -1)"
ls -l "$DIR"
like=" $ID $ID_LIKE "
major=${VERSION_ID%%.*}
fail() { echo "FAIL: $*"; exit 1; }

kind=appimage
case "$like" in *" debian "*|*" ubuntu "*) kind=deb ;; *" fedora "*|*" rhel "*|*" suse "*|*" opensuse "*) kind=rpm ;; esac
[ "$ID" = arch ] && kind=appimage

# Archived or flaky mirrors of old releases.
if [ "$ID" = debian ] && [ "$major" = 10 ]; then
  echo 'deb http://archive.debian.org/debian buster main' > /etc/apt/sources.list
  echo 'Acquire::Check-Valid-Until "false";' > /etc/apt/apt.conf.d/99archive
fi
[ "$ID" = debian ] && [ "$major" = 11 ] && sed -i '/security/d' /etc/apt/sources.list 2>/dev/null || true

case "$kind" in
  deb)
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    pkg=$(ls "$DIR"/OpsDeck-Debian-Ubuntu-*.deb)
    dpkg-deb -f "$pkg" Package Version Depends
    # The package pulls its own dependencies; the display server and a font are only for this test.
    apt-get install -y -qq "$pkg" xvfb xauth fonts-dejavu-core >/dev/null
    name=$(dpkg-deb -f "$pkg" Package)
    ;;
  rpm)
    pkg=$(ls "$DIR"/OpsDeck-Fedora-RHEL-openSUSE-*.rpm)
    rpm -qp --requires "$pkg" | grep -v '^rpmlib' || true
    name=$(rpm -qp --qf '%{NAME}' "$pkg")
    if command -v zypper >/dev/null; then
      zypper --non-interactive --quiet install --allow-unsigned-rpm "$pkg" xorg-x11-server-Xvfb xvfb-run xauth dejavu-fonts >/dev/null
    else
      dnf install -y -q --nogpgcheck "$pkg" >/dev/null
      # RHEL 10 has no Xvfb at all: a headless Wayland compositor from EPEL instead
      dnf install -y -q xorg-x11-server-Xvfb xorg-x11-xauth >/dev/null 2>&1 || { dnf install -y -q epel-release >/dev/null; dnf install -y -q --enablerepo=crb weston >/dev/null; }
      dnf install -y -q dejavu-sans-fonts >/dev/null 2>&1 || true
    fi
    ;;
  appimage)
    pacman -Sy --noconfirm --needed gtk3 nss alsa-lib libxtst mesa libsecret xdg-utils xorg-server-xvfb xorg-xauth ttf-dejavu >/dev/null
    pkg=$(ls "$DIR"/OpsDeck-Linux-*.AppImage)
    chmod +x "$pkg"
    ;;
esac

if [ "$kind" = appimage ]; then
  BIN="$pkg"
else
  BIN=$(command -v ops-deck) || fail "ops-deck is not on PATH after installing the package"
  RES="$(dirname "$(readlink -f "$BIN")")/resources"
  [ -f /usr/share/applications/ops-deck.desktop ] || fail "no menu entry /usr/share/applications/ops-deck.desktop"
  [ "$(cat "$RES/package-type" 2>/dev/null)" = "$kind" ] || fail "resources/package-type is not $kind: the update button would not know the package"
  [ -f "$RES/app-update.yml" ] || fail "no resources/app-update.yml: the update button would have nothing to read"
  echo "installed: $BIN -> $(readlink -f "$BIN"), package-type $kind"
fi

# Test the files the user actually receives, including executable permissions
# and native libraries. AppImage resources are only mounted while the app runs.
if [ "$kind" = appimage ]; then
  tmp=$(mktemp -d)
  (cd "$tmp" && "$pkg" --appimage-extract >/dev/null)
  RES="$tmp/squashfs-root/resources"
  export APPIMAGE_EXTRACT_AND_RUN=1
fi
"$RES/voice/python/bin/python3.12" -I -B -X utf8 scripts/test-voice-runtime.py
if [ "$kind" = appimage ]; then rm -rf -- "$tmp/squashfs-root"; rmdir "$tmp"; fi

# Smoke run. Electron as root needs --no-sandbox; RHEL 10 has no Xvfb, there the app runs on a headless Wayland compositor.
export OPSDECK_SMOKE=1
if command -v xvfb-run >/dev/null; then
  out=$(xvfb-run -a "$BIN" --no-sandbox --disable-gpu 2>&1) || true
else
  export XDG_RUNTIME_DIR=/tmp/xdg-run; mkdir -p -m 700 "$XDG_RUNTIME_DIR"
  weston --backend=headless --socket=wl-smoke >/tmp/weston.log 2>&1 &
  sleep 3
  out=$(WAYLAND_DISPLAY=wl-smoke "$BIN" --no-sandbox --disable-gpu --ozone-platform=wayland 2>&1) || true
fi
echo "$out" | grep -E '^SMOKE' || { echo "$out" | tail -40; fail "no smoke result"; }
echo "$out" | grep -q '"pty":"PTY_OK"' || fail "smoke run failed"

# Reinstalling runs the package scripts the way an update does (new install scripts, then the old remove scripts):
# the command and the menu entry must survive it, or the update button would break the installation.
case "$kind" in
  deb) apt-get install -y -qq --reinstall "$pkg" >/dev/null ;;
  rpm) if command -v zypper >/dev/null; then zypper --non-interactive --quiet install -f --allow-unsigned-rpm "$pkg" >/dev/null; else dnf reinstall -y -q --nogpgcheck "$pkg" >/dev/null; fi ;;
esac
if [ "$kind" != appimage ]; then
  command -v ops-deck >/dev/null || fail "ops-deck disappeared from PATH after reinstalling (update) the package"
  [ -x "/opt/Ops Deck/ops-deck" ] || fail "program missing after reinstalling (update) the package"
  [ -f /usr/share/applications/ops-deck.desktop ] || fail "menu entry missing after reinstalling (update) the package"
  echo "reinstall (update path): ok"
fi

# Removal leaves nothing of the program behind (settings in ~/.ops-deck are the user's and stay).
case "$kind" in
  deb) apt-get remove -y -qq "$name" >/dev/null ;;
  rpm) if command -v zypper >/dev/null; then zypper --non-interactive --quiet remove "$name" >/dev/null; else dnf remove -y -q "$name" >/dev/null; fi ;;
esac
if [ "$kind" != appimage ]; then
  command -v ops-deck >/dev/null && fail "ops-deck still on PATH after removing the package"
  [ -e "/opt/Ops Deck" ] && { find "/opt/Ops Deck" | head -20; fail "/opt/Ops Deck left behind after removing the package"; }
  [ -e /usr/bin/ops-deck ] || [ -L /usr/bin/ops-deck ] && fail "/usr/bin/ops-deck left behind after removing the package"
fi
echo "PASS $PRETTY_NAME ($kind)"
