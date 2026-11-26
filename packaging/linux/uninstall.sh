#!/bin/bash
set -u

APP=/opt/cooper-studio
LINK=/usr/bin/cooper-studio
DESKTOP=/usr/share/applications/cooper-studio.desktop
ICONS=/usr/share/icons/hicolor
SELF="$(readlink -f "$0")"

QUIET=""
case " $* " in *" --yes "*|*" --all "*) QUIET=1 ;; esac
gui() { [ -z "$QUIET" ] && [ ! -t 0 ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v "$1" >/dev/null 2>&1; }
ask() {
  [ -n "$QUIET" ] && return 0
  if gui kdialog; then kdialog --title "Uninstall Cooper Studio" --warningyesno "$1" 2>/dev/null; return $?
  elif gui zenity; then zenity --question --title "Uninstall Cooper Studio" --text "$1" 2>/dev/null; return $?
  fi
  if [ -t 0 ]; then printf '%s [y/N] ' "$1"; read -r a; [ "$a" = y ] || [ "$a" = Y ]; return $?; fi
  return 1
}
tell() {
  if gui kdialog; then kdialog --title "Cooper Studio" --msgbox "$1" 2>/dev/null
  elif gui zenity; then zenity --info --title "Cooper Studio" --text "$1" 2>/dev/null
  fi
  printf '%s\n' "$1"
}

if [ "${1:-}" = "--as-root" ]; then
  [ "$(id -u)" = 0 ] || exit 5
  pkill -x cooper-studio 2>/dev/null
  rm -f "$DESKTOP"
  [ "$(readlink "$LINK" 2>/dev/null)" = "$APP/cooper-studio" ] && rm -f "$LINK"
  for size in 32 64 128 256; do rm -f "$ICONS/${size}x${size}/apps/cooper-studio.png"; done
  rm -rf "$APP"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$(dirname "$DESKTOP")" >/dev/null 2>&1
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t -f "$ICONS" >/dev/null 2>&1
  exit 0
fi

DATA="${XDG_DATA_HOME:-$HOME/.local/share}/com.cooper.studio"
CONF="${XDG_CONFIG_HOME:-$HOME/.config}/com.cooper.studio"
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/com.cooper.studio"

ask "Uninstall Cooper Studio from this computer?" || exit 0
WIPE=""
if [ "${1:-}" = "--all" ]; then
  WIPE=1
elif [ -z "$QUIET" ] && { [ -d "$DATA" ] || [ -d "$CONF" ]; }; then
  ask "Also delete your Cooper settings, chats, extensions and downloaded add-ons?

Choose No to keep them for a later install." && WIPE=1
fi

KEEP="$(mktemp)"
cp "$SELF" "$KEEP"
if [ "$(id -u)" = 0 ]; then
  bash "$KEEP" --as-root
elif [ -t 0 ] && command -v sudo >/dev/null 2>&1; then
  sudo bash "$KEEP" --as-root
elif command -v pkexec >/dev/null 2>&1; then
  pkexec bash "$KEEP" --as-root
else
  rm -f "$KEEP"
  echo "Open a terminal and run: sudo $SELF" >&2
  exit 1
fi
CODE=$?
rm -f "$KEEP"
[ "$CODE" = 0 ] || exit "$CODE"

if [ -n "$WIPE" ]; then
  rm -rf "$DATA" "$CONF" "$CACHE"
  tell "Cooper Studio and your settings were removed."
else
  tell "Cooper Studio was removed. Your settings stay in $DATA."
fi
