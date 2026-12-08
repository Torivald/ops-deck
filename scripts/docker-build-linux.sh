#!/bin/bash
# Builds the Linux packages (.deb, .rpm, AppImage) inside an almalinux:8 container (for maintainers on Windows/macOS) and copies it to /out.
# The repository must be at /src:
#   docker run --rm -v "<output dir>:/out" almalinux:8 bash -c #     "dnf install -y -q git && git clone --depth 1 https://github.com/Torivald/ops-deck /src && bash /src/scripts/docker-build-linux.sh"
set -e
cd /src
bash scripts/build-linux.sh
if [ -d /out ]; then cp -v desktop/release/*.deb desktop/release/*.rpm desktop/release/*.AppImage desktop/release/latest-linux.yml /out/; fi
