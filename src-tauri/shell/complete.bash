line=$COOPER_LINE
shopt -s extglob progcomp

for f in /usr/share/bash-completion/bash_completion /etc/bash_completion /usr/local/etc/profile.d/bash_completion.sh; do
  if [[ -r $f ]]; then . "$f" >/dev/null 2>&1; break; fi
done

read -r -a COMP_WORDS <<< "$line"
[[ -z $line || $line == *[[:space:]] ]] && COMP_WORDS+=("")
COMP_CWORD=$(( ${#COMP_WORDS[@]} - 1 ))
COMP_LINE=$line
COMP_POINT=${#line}
COMP_TYPE=9
COMP_KEY=9
cur=${COMP_WORDS[COMP_CWORD]}
prev=${COMP_WORDS[COMP_CWORD-1]}

files() {
  local w
  compgen -f -- "$1" | while IFS= read -r w; do
    [[ -d $w ]] && w="$w/"
    printf '%s\n' "$w"
  done
}

if (( COMP_CWORD == 0 )); then
  printf '\x1e'
  if [[ $cur == */* ]]; then
    files "$cur"
  else
    { compgen -c -- "$cur"; compgen -d -S / -- "$cur"; } | sort -u
  fi | head -500
  exit 0
fi

cmd=${COMP_WORDS[0]}
declare -F _completion_loader >/dev/null && _completion_loader "$cmd" >/dev/null 2>&1
spec=$(complete -p "$cmd" 2>/dev/null)
func=
[[ $spec =~ -F\ ([^ ]+) ]] && func=${BASH_REMATCH[1]}

COMPREPLY=()
if [[ -n $func ]] && declare -F "$func" >/dev/null; then
  "$func" "$cmd" "$cur" "$prev" >/dev/null 2>&1
fi

printf '\x1e'
if (( ${#COMPREPLY[@]} )); then
  for w in "${COMPREPLY[@]}"; do
    [[ $spec == *"-o filenames"* && -d $w && $w != */ ]] && w="$w/"
    printf '%s\n' "$w"
  done | head -500
else
  files "$cur" | head -500
fi
