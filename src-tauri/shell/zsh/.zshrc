ZDOTDIR="$COOPER_USER_ZDOTDIR"
[ -r "$ZDOTDIR/.zshrc" ] && . "$ZDOTDIR/.zshrc"
for __cooper_d in ${(s.:.)COOPER_EXTRA_PATH}; do
  (( ${path[(Ie)$__cooper_d]} )) || path+=("$__cooper_d")
done
unset __cooper_d

__cooper_osc() { builtin printf '\033]633;%s\007' "$1" }
__cooper_status() { __cooper_osc "D;$?" }
__cooper_precmd() {
  __cooper_osc "P;Cwd=$PWD"
  if [[ $PATH != "$__cooper_path" ]]; then
    __cooper_path=$PATH
    __cooper_osc "P;Path=$PATH"
  fi
  __cooper_osc "A"
  __cooper_osc "B"
}
__cooper_preexec() {
  unsetopt prompt_sp
  __cooper_osc "C"
}

precmd_functions=(__cooper_status $precmd_functions __cooper_precmd)
preexec_functions+=(__cooper_preexec)
setopt no_prompt_sp
