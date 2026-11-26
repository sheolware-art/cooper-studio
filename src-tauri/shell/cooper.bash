if [ -z "$__cooper_loaded" ]; then
  __cooper_loaded=1

  [ -r /etc/profile ] && . /etc/profile
  __cooper_profile=""
  for __cooper_f in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
    if [ -r "$__cooper_f" ]; then
      __cooper_profile="$__cooper_f"
      . "$__cooper_f"
      break
    fi
  done
  if [ -r "$HOME/.bashrc" ] && ! grep -qs 'bashrc' "$__cooper_profile" 2>/dev/null; then
    . "$HOME/.bashrc"
  fi
  if [ -n "$COOPER_EXTRA_PATH" ]; then
    IFS=: read -r -a __cooper_dirs <<< "$COOPER_EXTRA_PATH"
    for __cooper_d in "${__cooper_dirs[@]}"; do
      case ":$PATH:" in *":$__cooper_d:"*) ;; *) PATH="$PATH:$__cooper_d" ;; esac
    done
    export PATH
  fi
  unset __cooper_f __cooper_profile

  __cooper_osc() { builtin printf '\033]633;%s\007' "$1"; }
  __cooper_save() { __cooper_osc "D;$?"; }
  __cooper_precmd() {
    __cooper_osc "P;Cwd=$PWD"
    if [[ $PATH != "$__cooper_path" ]]; then
      __cooper_path=$PATH
      __cooper_osc "P;Path=$PATH"
    fi
    __cooper_osc "A"
    __cooper_osc "B"
    PS1=''
    PS2=''
  }

  if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
    PROMPT_COMMAND=(__cooper_save "${PROMPT_COMMAND[@]}" __cooper_precmd)
  else
    __cooper_pc="$PROMPT_COMMAND"
    while [[ "$__cooper_pc" == *[\;[:space:]] ]]; do __cooper_pc="${__cooper_pc%?}"; done
    PROMPT_COMMAND="__cooper_save${__cooper_pc:+;$__cooper_pc};__cooper_precmd"
    unset __cooper_pc
  fi
  PS0=$'\033]633;C\007'
fi
