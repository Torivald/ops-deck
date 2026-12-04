#!/bin/bash
# Builds Linux installers (AppImage + deb) inside a container — for maintainers on Windows/macOS.
# The repo must be checked out at /src (any name works if you adjust the path), /out is optional.
#
#   docker run --rm -v "<host output dir>:/out" node:22-bookworm bash -c \
#     "git clone --depth 1 https://github.com/Torivald/ops-deck /src && bash /src/scripts/docker-build-linux.sh"
set -e
cd /src/desktop
echo '--- npm install ---'
npm install --no-audit --no-fund 2>&1 | tail -1
echo '--- page ---'
npm run prepare-app
echo '--- electron-builder ---'
npx electron-builder --linux AppImage deb --publish never
echo '--- verify: install the deb, smoke test the installed app under xvfb ---'
apt-get update -qq >/dev/null
apt-get install -y -qq xvfb >/dev/null 2>&1
deb=$(ls release/*.deb | head -1)
echo -n 'maintainer: '; dpkg-deb -f "$deb" Maintainer
echo -n 'depends: '; dpkg-deb -f "$deb" Depends
apt-get install -y -qq libasound2 >/dev/null 2>&1 || true # bookworm container only; desktops ship it
apt-get install -y "./$deb" 2>&1 | tail -1
ls /opt; ls /opt/*/ | head -6
ec=0
OPSDECK_SMOKE=1 timeout 120 xvfb-run -a '/opt/Ops Deck/ops-deck' --no-sandbox --disable-gpu > /tmp/smoke.log 2>&1 || ec=$?
tail -5 /tmp/smoke.log
echo "smoke exit: $ec"
test $ec -eq 0
ls -la release/*.AppImage release/*.deb
if [ -d /out ]; then cp -v release/*.AppImage release/*.deb /out/; fi
