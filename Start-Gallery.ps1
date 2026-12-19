param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Test-GalleryReady {
    try {
        $response = Invoke-WebRequest "$base/api/public/gallery" -UseBasicParsing -TimeoutSec 4
        $gallery = $response.Content | ConvertFrom-Json
        return ($response.StatusCode -eq 200 -and $null -ne $gallery.files)
    } catch { return $false }
}

try {
    $node = (Get-Command node.exe).Source
    if (!(Test-Path .env.local)) { throw 'Missing .env.local' }
    $config = & $node --env-file=.env.local -p 'JSON.stringify([process.env.DB_TYPE,process.env.HOST,Number(process.env.PORT),process.env.MYSQL_HOST])' | ConvertFrom-Json
    if ($config[0] -ne 'mysql' -or $config[1] -ne '127.0.0.1' -or $config[3] -notin '127.0.0.1','localhost') {
        throw 'Expected local MySQL and HOST=127.0.0.1. Check .env.local.'
    }
    $port = [int]$config[2]
    if ($port -lt 1 -or $port -gt 65535) { throw 'Invalid PORT' }
    $base = "http://127.0.0.1:$port"
    $service = Get-Service MySQL80
    if ($service.Status -eq 'Stopped') {
        try { Start-Service MySQL80 -ErrorAction Stop }
        catch {
            $start = Start-Process -FilePath "$env:SystemRoot\System32\sc.exe" -ArgumentList 'start','MySQL80' -Verb RunAs -WindowStyle Hidden -Wait -PassThru
            if ($start.ExitCode -notin 0,1056) { throw 'Could not start MySQL80' }
        }
    }
    $service.WaitForStatus('Running',[TimeSpan]::FromSeconds(30))
    & $node --env-file=.env.local deploy/mysql/check.js
    if ($LASTEXITCODE -ne 0) { throw 'MySQL check failed. Check .env.local.' }
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($port -notin $listeners.Port) {
        $server = Start-Process -FilePath $node -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -ArgumentList '--env-file=.env.local','--import','./deploy/server/register.mjs','deploy/server/index.js' -RedirectStandardOutput "$PSScriptRoot\gallery.log" -RedirectStandardError "$PSScriptRoot\gallery-err.log"
    }
    $deadline = (Get-Date).AddSeconds(25)
    while (!(Test-GalleryReady)) {
        if (($server -and $server.HasExited) -or (Get-Date) -gt $deadline) {
            throw "Gallery did not respond. Check port $port and $PSScriptRoot\gallery-err.log"
        }
        Start-Sleep -Milliseconds 500
    }
    Write-Host "Gallery: $base/    Admin: $base/dashboard"
    if (!$NoBrowser) { Start-Process "$base/" }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
