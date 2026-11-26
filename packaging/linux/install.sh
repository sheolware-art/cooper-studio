#!/bin/bash
set -u

VERSION="@VERSION@"
GLIBC_NEED="@GLIBC@"
ARCH="@ARCH@"
APP=/opt/cooper-studio
LINK=/usr/bin/cooper-studio
DESKTOP=/usr/share/applications/cooper-studio.desktop
ICONS=/usr/share/icons/hicolor
SELF="$(readlink -f "$0")"

QUIET=""
case " $* " in *" --yes "*) QUIET=1 ;; esac
gui() { [ -z "$QUIET" ] && [ ! -t 0 ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v "$1" >/dev/null 2>&1; }
tell() {
  if gui kdialog; then kdialog --title "Cooper Studio" --msgbox "$1" 2>/dev/null
  elif gui zenity; then zenity --info --title "Cooper Studio" --text "$1" 2>/dev/null
  fi
  printf '%s\n' "$1"
}
fail() {
  if gui kdialog; then kdialog --title "Cooper Studio" --error "$1" 2>/dev/null
  elif gui zenity; then zenity --error --title "Cooper Studio" --text "$1" 2>/dev/null
  fi
  printf 'Cooper Studio: %s\n' "$1" >&2
  exit 1
}
ask() {
  [ -n "$QUIET" ] && return 0
  if gui kdialog; then kdialog --title "Cooper Studio" --yesno "$1" 2>/dev/null; return $?
  elif gui zenity; then zenity --question --title "Cooper Studio" --text "$1" 2>/dev/null; return $?
  fi
  if [ -t 0 ]; then printf '%s [y/N] ' "$1"; read -r a; [ "$a" = y ] || [ "$a" = Y ]; return $?; fi
  return 1
}

manager() {
  for pm in pacman apt-get dnf zypper; do command -v "$pm" >/dev/null 2>&1 && { echo "$pm"; return; }; done
}

libs() {
  if command -v ldconfig >/dev/null 2>&1; then ldconfig -p 2>/dev/null; else /sbin/ldconfig -p 2>/dev/null; fi
}

missing() {
  local out="" have
  have="$(libs)"
  for lib in libwebkit2gtk-4.1.so.0 libgtk-3.so.0 libsoup-3.0.so.0; do
    printf '%s' "$have" | grep -q "$lib" || out="$out $lib"
  done
  printf '%s' "${out# }"
}

deps() {
  case "$1" in
    pacman) pacman -S --needed --noconfirm webkit2gtk-4.1 gtk3 libsoup3 ;;
    apt-get) apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y libwebkit2gtk-4.1-0 libgtk-3-0 libsoup-3.0-0 ;;
    dnf) dnf install -y webkit2gtk4.1 gtk3 libsoup3 ;;
    zypper) zypper --non-interactive install libwebkit2gtk-4_1-0 libgtk-3-0 libsoup-3_0-0 ;;
    *) return 1 ;;
  esac
}

payload() {
  local at
  at="$(awk '/^__COOPER_PAYLOAD__$/ { print NR + 1; exit }' "$SELF")"
  [ -n "$at" ] || return 1
  tail -n +"$at" "$SELF"
}

user_home() {
  local uid="${PKEXEC_UID:-}"
  [ -z "$uid" ] && [ -n "${SUDO_UID:-}" ] && uid="$SUDO_UID"
  [ -n "$uid" ] && getent passwd "$uid" | cut -d: -f6
}

as_root() {
  local pm="${1:-}"
  if [ -n "$pm" ] && [ "$pm" != "-" ]; then
    deps "$pm" || { echo "Could not install the libraries Cooper Studio needs." >&2; exit 2; }
  fi
  local stage
  stage="$(mktemp -d)" || exit 3
  payload | tar -xz -C "$stage" || { rm -rf "$stage"; echo "The installer file is damaged. Download it again." >&2; exit 3; }
  [ -x "$stage/cooper-studio" ] || { rm -rf "$stage"; echo "The installer file is damaged. Download it again." >&2; exit 3; }

  rm -rf "$APP.new" "$APP.old"
  mkdir -p "$APP.new" && cp -a "$stage"/. "$APP.new"/ || { rm -rf "$stage" "$APP.new"; exit 4; }
  rm -rf "$stage"
  chown -R root:root "$APP.new"
  chmod 755 "$APP.new" "$APP.new/cooper-studio" "$APP.new/uninstall.sh"
  [ -d "$APP" ] && mv "$APP" "$APP.old"
  mv "$APP.new" "$APP" || { [ -d "$APP.old" ] && mv "$APP.old" "$APP"; exit 4; }
  rm -rf "$APP.old"

  mkdir -p "$(dirname "$LINK")" "$(dirname "$DESKTOP")"
  ln -sf "$APP/cooper-studio" "$LINK"
  for size in 32 64 128 256; do
    if [ -f "$APP/icons/$size.png" ]; then
      mkdir -p "$ICONS/${size}x${size}/apps"
      install -m 644 "$APP/icons/$size.png" "$ICONS/${size}x${size}/apps/cooper-studio.png"
    fi
  done

  cat > "$DESKTOP" <<DESK
[Desktop Entry]
Type=Application
Version=1.5
Name=Cooper Studio
GenericName=Code Editor
Comment=A code editor with a built-in AI assistant
Exec=$APP/cooper-studio %F
TryExec=$APP/cooper-studio
Icon=cooper-studio
Terminal=false
StartupNotify=true
StartupWMClass=cooper-studio
Categories=Development;IDE;TextEditor;
Keywords=code;editor;ide;ai;programming;
Actions=new-window;uninstall;

[Desktop Action new-window]
Name=New Window
Icon=window-new
Exec=$APP/cooper-studio

[Desktop Action uninstall]
Name=Uninstall Cooper Studio
Icon=edit-delete
Exec=$APP/uninstall.sh
DESK
  chmod 644 "$DESKTOP"

  local home
  home="$(user_home)"
  if [ -n "$home" ] && grep -qs "X-Cooper-Installed-By=install.sh" "$home/.local/share/applications/cooper-studio.desktop"; then
    rm -f "$home/.local/share/applications/cooper-studio.desktop"
    [ "$(readlink "$home/.local/bin/cooper-studio" 2>/dev/null)" = "$home/.local/share/cooper-studio/cooper-studio" ] && rm -f "$home/.local/bin/cooper-studio"
    rm -rf "$home/.local/share/cooper-studio"
    for size in 32 64 128 256; do rm -f "$home/.local/share/icons/hicolor/${size}x${size}/apps/cooper-studio.png"; done
  fi

  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$(dirname "$DESKTOP")" >/dev/null 2>&1
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t -f "$ICONS" >/dev/null 2>&1
  exit 0
}

if [ "${1:-}" = "--as-root" ]; then
  [ "$(id -u)" = 0 ] || exit 5
  as_root "${2:-}"
fi

if [ "${1:-}" = "--uninstall" ]; then
  [ -x "$APP/uninstall.sh" ] || fail "Cooper Studio is not installed."
  shift
  exec "$APP/uninstall.sh" "$@"
fi

[ "$(uname -s)" = Linux ] || fail "This installer is for Linux."
HERE_ARCH="$(uname -m)"
[ "$HERE_ARCH" = arm64 ] && HERE_ARCH=aarch64
[ "$HERE_ARCH" = "$ARCH" ] || fail "This installer is for $ARCH computers. This computer is $(uname -m); download the $(uname -m) installer instead."
payload >/dev/null 2>&1 || fail "The installer file is damaged. Download it again."
GLIBC_HAVE="$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}')"
if [ -n "$GLIBC_HAVE" ] && [ "$(printf '%s\n%s\n' "$GLIBC_NEED" "$GLIBC_HAVE" | sort -V | head -n 1)" != "$GLIBC_NEED" ]; then
  fail "This Linux is too old for Cooper Studio $VERSION. It needs glibc $GLIBC_NEED or newer (for example Ubuntu 24.04, Fedora 40, Debian 13, Arch or CachyOS); this computer has glibc $GLIBC_HAVE."
fi

if [ -x "$APP/cooper-studio" ]; then
  NOW="$(cat "$APP/VERSION" 2>/dev/null)"
  ask "Cooper Studio ${NOW:-} is already installed. Replace it with version $VERSION? Your settings and chats stay." || exit 0
else
  ask "Install Cooper Studio $VERSION on this computer?

It goes to $APP, appears in the applications menu and can be started with the cooper-studio command. You will be asked for your password." || exit 0
fi

PM="-"
NEED="$(missing)"
if [ -n "$NEED" ]; then
  PM="$(manager)"
  [ -n "$PM" ] || fail "Cooper Studio needs WebKitGTK 4.1, GTK 3 and libsoup 3. Install them with your package manager, then run this installer again."
  ask "Cooper Studio needs WebKitGTK 4.1 and a few libraries that are not on this computer yet. Install them now with $PM?" || exit 0
fi

if pgrep -x cooper-studio >/dev/null 2>&1; then
  ask "Cooper Studio is running. Close it now? Save your work first." || exit 0
  pkill -x cooper-studio
  sleep 1
fi

if [ "$(id -u)" = 0 ]; then
  bash "$SELF" --as-root "$PM"
elif [ -t 0 ] && command -v sudo >/dev/null 2>&1; then
  echo "Installing Cooper Studio $VERSION. Enter your password if asked."
  sudo bash "$SELF" --as-root "$PM"
elif command -v pkexec >/dev/null 2>&1; then
  pkexec bash "$SELF" --as-root "$PM"
else
  fail "Open a terminal and run: sudo bash \"$SELF\""
fi
CODE=$?

case "$CODE" in
  0) ;;
  2) fail "Could not install WebKitGTK 4.1 with $PM. Install it yourself, then run this installer again." ;;
  3) fail "The installer file is damaged. Download it again." ;;
  126|127) exit 0 ;;
  *) fail "The installation did not finish (error $CODE)." ;;
esac

if [ -n "$(missing)" ]; then
  fail "Cooper Studio is installed, but WebKitGTK 4.1 is still missing, so it cannot start yet."
fi

tell "Cooper Studio $VERSION is installed.

Find it in your applications menu under Development, or run: cooper-studio
To remove it, right-click it in the menu and choose Uninstall Cooper Studio."
exit 0
