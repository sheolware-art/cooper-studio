set -g fish_greeting ''
if set -q COOPER_EXTRA_PATH
    for d in (string split : -- $COOPER_EXTRA_PATH)
        contains -- $d $PATH; or set -gx PATH $PATH $d
    end
end
set -g __cooper_fresh 1

function fish_prompt
    printf '\e]633;P;Cwd=%s\a' "$PWD"
    set -l path (string join : -- $PATH)
    if test "$path" != "$__cooper_path"
        set -g __cooper_path $path
        printf '\e]633;P;Path=%s\a' "$path"
    end
    if test "$__cooper_fresh" = 1
        set -g __cooper_fresh 0
        printf '\e]633;A\a\e]633;B\a'
    end
end

function fish_right_prompt
end

function fish_mode_prompt
end

function __cooper_preexec --on-event fish_preexec
    printf '\e]633;C\a'
end

function __cooper_postexec --on-event fish_postexec
    printf '\e]633;D;%s\a' $status
    set -g __cooper_fresh 1
end

function __cooper_posterror --on-event fish_posterror
    printf '\e]633;D;123\a'
    set -g __cooper_fresh 1
end

function __cooper_cancel --on-event fish_cancel
    set -g __cooper_fresh 0
    printf '\e]633;A\a\e]633;B\a'
end
