zmodload zsh/zpty || exit 1

init="${TMPDIR:-/tmp}/cooper-zc-$$.zsh"
trap 'rm -f "$init"' EXIT

cat > "$init" <<'INIT'
PROMPT=
RPROMPT=
autoload -U compinit
compinit -u -d "$COOPER_ZCOMPDUMP"
bindkey '^M' undefined
bindkey '^J' undefined
bindkey '^I' complete-word
null-line () { echo -E - $'\0' }
compprefuncs=( null-line )
comppostfuncs=( null-line exit )
zstyle ':completion:*' list-grouped false
zstyle ':completion:*' insert-tab false
zstyle ':completion:*' list-separator ''
zmodload zsh/zutil
compadd () {
  if [[ ${@[1,(i)(-|--)]} == *-(O|A|D)\ * ]]; then
    builtin compadd "$@"
    return $?
  fi
  typeset -a __hits __dscr __tmp
  if (( $@[(I)-d] )); then
    __tmp=${@[$[${@[(i)-d]}+1]]}
    if [[ $__tmp == \(* ]]; then
      eval "__dscr=$__tmp"
    else
      __dscr=( "${(@P)__tmp}" )
    fi
  fi
  builtin compadd -A __hits -D __dscr "$@"
  setopt localoptions norcexpandparam extendedglob
  typeset -A apre hpre hsuf asuf
  zparseopts -E P:=apre p:=hpre S:=asuf s:=hsuf
  integer dirsuf=0
  if [[ -z $hsuf && "${${@//-default-/}% -# *}" == *-[[:alnum:]]#f* ]]; then
    dirsuf=1
  fi
  [[ -n $__hits ]] || return
  local dsuf dscr
  for i in {1..$#__hits}; do
    (( dirsuf )) && [[ -d $__hits[$i] ]] && dsuf=/ || dsuf=
    (( $#__dscr >= $i )) && dscr=" -- ${${__dscr[$i]}##$__hits[$i] #}" || dscr=
    echo -E - $IPREFIX$apre$hpre$__hits[$i]$dsuf$hsuf$asuf$dscr
  done
}
echo ok
INIT

zpty z zsh -f -i
zpty -w z "source ${(q)init}"
ready=0
repeat 120; do
  zpty -r -t z out 2>/dev/null || { sleep 0.05; continue; }
  [[ $out == *ok* ]] && { ready=1; break }
done
(( ready )) || exit 2

zpty -w -n z "$COOPER_LINE"$'\t'

printf '\x1e'
integer tog=0
while zpty -r z; do :; done | while IFS= read -r out; do
  if [[ $out == *$'\0'* ]]; then
    (( tog++ )) && break || continue
  fi
  (( tog )) || continue
  out=${out%$'\r'}
  m=${out%% -- *}
  [[ $m != */ && $out != *' -- '* && -d ${~m} ]] 2>/dev/null && out="$m/"
  print -r -- "$out"
done
zpty -d z
exit 0
