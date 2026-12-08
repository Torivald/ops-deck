#!/bin/bash
# After-remove script of the .deb and .rpm packages (electron-builder fills in the macros).
# The default one also runs on an upgrade, and rpm runs it after the new version is installed, which removed the
# ops-deck command right after an in-app update. This one cleans up only when the package is really removed:
#   deb: $1 is remove | purge (upgrade, failed-upgrade, ... are skipped)
#   rpm: $1 is the number of versions left installed (0 = removed, 1 = upgraded)
case "$1" in
  remove|purge|0) ;;
  *) exit 0 ;;
esac

# Delete the link to the binary
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}' || true
else
    rm -f '/usr/bin/${executable}'
fi

# Remove and unload the apparmor profile (Ubuntu 24+).
APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'
if [ -f "$APPARMOR_PROFILE_DEST" ]; then
  if apparmor_status --enabled > /dev/null 2>&1; then
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      apparmor_parser --remove "$APPARMOR_PROFILE_DEST" || true
    fi
  fi
  rm -f "$APPARMOR_PROFILE_DEST"
fi

# rpm does not own the program folder itself, so it stays behind empty (or with files the package did not ship).
# Settings and hosts live in ~/.ops-deck and are not touched.
rm -rf '/opt/${sanitizedProductName}'
exit 0
