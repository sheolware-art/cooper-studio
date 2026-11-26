if ($env:COOPER_EXTRA_PATH) {
    foreach ($d in $env:COOPER_EXTRA_PATH.Split([IO.Path]::PathSeparator)) {
        if (-not (($env:PATH.Split([IO.Path]::PathSeparator)) -contains $d)) { $env:PATH = "$env:PATH$([IO.Path]::PathSeparator)$d" }
    }
}
$global:__cooperEsc = [char]27
$global:__cooperBel = [char]7
$global:__cooperPath = $null

function global:__CooperMark([string]$body) {
    "$($global:__cooperEsc)]633;$body$($global:__cooperBel)"
}

function global:prompt {
    $ok = $global:?
    $code = $global:LASTEXITCODE
    $status = if ($ok) { 0 } elseif ($code -is [int] -and $code -ne 0) { $code } else { 1 }

    $here = $executionContext.SessionState.Path.CurrentLocation.ProviderPath
    $out = (__CooperMark "D;$status") + (__CooperMark "P;Cwd=$here")
    if ($env:PATH -ne $global:__cooperPath) {
        $global:__cooperPath = $env:PATH
        $out += (__CooperMark "P;Path=$env:PATH")
    }
    $out += (__CooperMark "A") + "PS $here> " + (__CooperMark "B")

    $global:LASTEXITCODE = $code
    $out
}

if (Get-Command PSConsoleHostReadLine -ErrorAction SilentlyContinue) {
    $global:__cooperReadLine = $function:PSConsoleHostReadLine
    function global:PSConsoleHostReadLine {
        $line = & $global:__cooperReadLine
        [Console]::Write((__CooperMark "C"))
        $line
    }
}
