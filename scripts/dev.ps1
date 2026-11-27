<#
.SYNOPSIS
    Start the Code Yaar API (Django) and web app (Next.js) together.

.DESCRIPTION
    Runs Django on -BackendPort inside its own "Code Yaar API" window so
    tracebacks, mail warnings, and console emails stay readable. It waits
    until /api/health/ answers, then runs `next dev` in this window. Ctrl+C
    stops both services. The API also stops if its launcher closes unexpectedly.

    Backend CORS and FRONTEND_URL are derived from the actual ports being used,
    so `localhost` and `127.0.0.1` on either side always match and the browser
    never blocks a request as an opaque "Failed to fetch".

.PARAMETER BackendPort
    Port for the Django API. Default 8000.

.PARAMETER FrontendPort
    Port for the Next.js dev server. Default 3000.

.PARAMETER Setup
    Install Python and npm dependencies before starting (first run / after
    pulling dependency changes).

.PARAMETER Force
    Stop a process that already holds either port. The launcher automatically
    reclaims orphaned Code Yaar API windows from this checkout.

.PARAMETER Migrate
    Run `manage.py migrate` before starting. A new local SQLite database is
    initialized automatically. Existing databases require this switch.

.EXAMPLE
    .\scripts\dev.ps1

.EXAMPLE
    .\scripts\dev.ps1 -Setup

.EXAMPLE
    .\scripts\dev.ps1 -Migrate

.EXAMPLE
    .\scripts\dev.ps1 -Force

.EXAMPLE
    .\scripts\dev.ps1 -BackendPort 8001 -FrontendPort 3001
#>
#Requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateRange(1, 65535)]
    [int]$BackendPort = 8000,
    [ValidateRange(1, 65535)]
    [int]$FrontendPort = 3000,
    [switch]$Setup,
    [switch]$Force,
    [switch]$Migrate,
    [Parameter(DontShow)] [switch]$ApiWindow,
    [Parameter(DontShow)] [int]$LauncherPid,
    [Parameter(DontShow)] [string]$PythonPath
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$repoRoot = Split-Path -Parent $PSScriptRoot
$backendDir = Join-Path $repoRoot 'backend'
$managePy = Join-Path $backendDir 'manage.py'
$frontendDir = Join-Path $repoRoot 'frontend'
$nextCliPath = Join-Path $frontendDir 'node_modules\next\dist\bin\next'
$apiUrl = "http://localhost:$BackendPort/api"
$appUrl = "http://localhost:$FrontendPort"

function Write-Step([string]$Message) { Write-Host "==> $Message" -ForegroundColor Cyan }
function Write-Note([string]$Message) { Write-Host "    $Message" -ForegroundColor DarkGray }
function Write-Warn([string]$Message) { Write-Host "WARN: $Message" -ForegroundColor Yellow }
function Stop-WithError([string]$Message) {
    Write-Host "ERROR: $Message" -ForegroundColor Red
    exit 1
}

# Runs a native executable and fails loudly instead of silently continuing.
function Invoke-Checked([string]$Executable, [string[]]$Arguments, [string]$What) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { Stop-WithError "$What failed (exit code $LASTEXITCODE)." }
}

function Test-NativeCommand([string]$Executable, [string[]]$Arguments) {
    try {
        $null = & $Executable @Arguments 2>$null
        return $LASTEXITCODE -eq 0
    } catch {
        return $false
    }
}

# A connect attempt is the reliable "is something listening?" test here;
# Get-NetTCPConnection can report an empty result for a live listener.
function Test-LoopbackPort([System.Net.IPAddress]$Address, [int]$Port) {
    $client = [System.Net.Sockets.TcpClient]::new($Address.AddressFamily)
    try {
        $pending = $client.ConnectAsync($Address, $Port)
        return $pending.Wait(300) -and $client.Connected
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

# PID of the process listening on a port, or 0. Get-NetTCPConnection can
# return nothing for a live listener, so netstat is the second opinion.
function Get-PortOwnerPid([int]$Port) {
    $connection = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($connection) { return [int]$connection.OwningProcess }
    $line = netstat.exe -ano |
        Where-Object { $_ -match "^\s*TCP\s+\S+:$Port\s+\S+\s+LISTENING\s+(\d+)\s*$" } |
        Select-Object -First 1
    if ($line -and $line -match "LISTENING\s+(\d+)") { return [int]$Matches[1] }
    return 0
}

# Describes whatever is listening on a port, or $null when the port is free.
function Get-PortOwner([int]$Port) {
    $ownerPid = Get-PortOwnerPid $Port
    if ($ownerPid -eq 0) {
        if ((Test-LoopbackPort ([System.Net.IPAddress]::Loopback) $Port) -or
            (Test-LoopbackPort ([System.Net.IPAddress]::IPv6Loopback) $Port)) {
            return @{ Id = 0; Name = 'an unidentified process' }
        }
        return $null
    }
    $process = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
    $name = if ($process) { "$($process.ProcessName) (PID $ownerPid)" } else { "PID $ownerPid" }
    return @{ Id = $ownerPid; Name = $name }
}

# The browser needs an Access-Control-Allow-Origin header for the exact app
# origin; without it every request surfaces as an opaque "Failed to fetch".
function Test-CorsOrigin([string]$Origin) {
    try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:$BackendPort/api/auth/login/" `
            -Method Options -UseBasicParsing -TimeoutSec 3 -Headers @{
                Origin                          = $Origin
                'Access-Control-Request-Method' = 'POST'
            }
        return ([string]$response.Headers['Access-Control-Allow-Origin']).Trim() -eq $Origin
    } catch {
        return $false
    }
}

function Get-MailDeliveryHint {
    $envFile = Join-Path $backendDir '.env'
    $values = @{}
    if (Test-Path $envFile) {
        foreach ($line in @(Get-Content $envFile -ErrorAction SilentlyContinue)) {
            if ($line -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)$') {
                $values[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
            }
        }
    }
    $backend = $env:EMAIL_BACKEND
    if (-not $backend) { $backend = $values['EMAIL_BACKEND'] }
    if (-not $backend -or $backend -match 'console') {
        return "verification and reset emails print in the 'Code Yaar API' window"
    }
    if ($backend -match 'smtp') {
        if (-not $values['EMAIL_HOST_PASSWORD']) {
            return 'SMTP is selected but EMAIL_HOST_PASSWORD is empty in backend/.env; no email can be sent'
        }
        # PS 5.1 has no null-coalescing operator, so pick the sender explicitly.
        $sender = $values['DEFAULT_FROM_EMAIL']
        if (-not $sender) { $sender = $values['EMAIL_HOST_USER'] }
        if (-not $sender) { $sender = 'the configured sender' }
        return "verification and reset emails are sent over SMTP as $sender; test with: python manage.py mail_check <address>"
    }
    return "auth emails use $backend"
}

function Stop-ProcessTree([int]$ProcessId) {
    if (Test-NativeCommand 'taskkill.exe' @('/PID', $ProcessId, '/T', '/F')) { return }
    Get-CimInstance Win32_Process -Filter "ParentProcessId = $ProcessId" -ErrorAction SilentlyContinue |
        ForEach-Object { Stop-ProcessTree ([int]$_.ProcessId) }
    Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
}

function Get-LaunchedListener([int]$Port, [System.Diagnostics.Process]$Launcher) {
    $ownerPid = Get-PortOwnerPid $Port
    if ($ownerPid -le 4) { return }
    $listener = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
    if ($listener -and $listener.StartTime -ge $Launcher.StartTime) { return $listener }
}

function Stop-LaunchedServer([System.Diagnostics.Process]$Launcher, [System.Diagnostics.Process]$Listener) {
    if (-not $Launcher) { return }
    try {
        if (-not $Launcher.HasExited) { Stop-ProcessTree $Launcher.Id }
    } finally {
        # Use the captured handles even if Ctrl+C stopped the pipeline.
        foreach ($process in @($Launcher, $Listener)) {
            if ($process -and -not $process.HasExited) {
                try { $process.Kill() } catch [InvalidOperationException] { }
            }
        }
    }
}

function Assert-FrontendAvailable {
    $nextCli = [regex]::Escape($nextCliPath) + '"?\s+dev(?:\s|$)'
    $nextProcesses = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
        Where-Object {
            $_.CommandLine -match $nextCli
        })
    if ($nextProcesses.Count -eq 0) { return }

    $owners = ($nextProcesses | ForEach-Object { "pid $($_.ProcessId)" }) -join ', '
    if (-not $Force) {
        Stop-WithError "the frontend is already running ($owners). Stop that Next.js process or rerun with -Force."
    }

    foreach ($process in $nextProcesses) {
        if (Test-LauncherAncestor ([int]$process.ProcessId)) {
            Stop-WithError "the frontend is already running in this terminal (pid $($process.ProcessId)). Press Ctrl+C there first."
        }
        Write-Note "-Force: stopping existing Next.js process pid $($process.ProcessId)"
        Stop-ProcessTree -ProcessId ([int]$process.ProcessId)
    }
}

# Walks up from a process to the root of its call chain while each parent is
# part of that same chain (the predicate holds). For Django this lands on the
# outer `manage.py runserver` process: killing anything below it only makes
# the parent re-spawn the child on the port immediately.
function Find-ChainRoot([int]$ProcessId, [scriptblock]$InChain) {
    $current = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
    if (-not $current -or -not (& $InChain $current)) { return }
    $depth = 0
    while ($current -and $current.ParentProcessId -and $depth -lt 20) {
        $parent = Get-CimInstance Win32_Process -Filter "ProcessId = $($current.ParentProcessId)" -ErrorAction SilentlyContinue
        if (-not $parent -or -not (& $InChain $parent)) { break }
        $current = $parent
        $depth++
    }
    return $current
}

# The API window records the PID of the dev.ps1 run that spawned it, so a later
# run can tell its own orphaned windows (launcher gone: safe to stop, otherwise
# the port stays blocked) from the window of a launcher that is still running
# (never touched - that session is simply in use, and the port check says so).
function Get-WindowLauncherPid($Window) {
    $match = [regex]::Match([string]$Window.CommandLine, "(?:CODE_YAAR_LAUNCHER\s*=\s*'?|-LauncherPid\s+)([0-9]+)")
    if (-not $match.Success) { return 0 }
    return [int]$match.Groups[1].Value
}

function Stop-OrphanedApiWindows {
    $checkout = [regex]::Escape($repoRoot + '\')
    $windows = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue
    foreach ($window in @($windows | Where-Object { $_.CommandLine -match $checkout })) {
        $launcherPid = Get-WindowLauncherPid $window
        if ($launcherPid -eq 0) { continue }
        $launcher = Get-Process -Id $launcherPid -ErrorAction SilentlyContinue
        if ($launcher -and $launcher.StartTime -lt $window.CreationDate) { continue }
        Write-Note "stopping orphaned Code Yaar API window (PID $($window.ProcessId))"
        Stop-ProcessTree -ProcessId ([int]$window.ProcessId)
    }
}

function Wait-ForApi([string]$Url, [int]$TimeoutSeconds = 60) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
            if ($response.StatusCode -eq 200) { return $true }
        } catch {
            # not listening yet
        }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

# Copies a template env file into place when the real one is missing.
function Initialize-EnvFile([string]$Directory, [string]$Target, [string]$Template) {
    $targetPath = Join-Path $Directory $Target
    $templatePath = Join-Path $Directory $Template
    if (-not (Test-Path $targetPath) -and (Test-Path $templatePath)) {
        Copy-Item $templatePath $targetPath
        Write-Note "created $Target from $Template"
    }
}

if ($ApiWindow) {
    $Host.UI.RawUI.WindowTitle = 'Code Yaar API'
    $launcher = Get-Process -Id $LauncherPid -ErrorAction SilentlyContinue
    if (-not $launcher) { exit }
    $server = $null
    $listener = $null
    try {
        $server = Start-Process -FilePath $PythonPath -ArgumentList ('"' + $managePy + '" runserver 127.0.0.1:' + $BackendPort) -WorkingDirectory $backendDir -NoNewWindow -PassThru
        while (-not $launcher.HasExited -and -not $server.HasExited) {
            if (-not $listener -or $listener.HasExited) {
                if (Test-LoopbackPort ([System.Net.IPAddress]::Loopback) $BackendPort) {
                    $listener = Get-LaunchedListener $BackendPort $server
                }
            }
            Start-Sleep -Milliseconds 500
        }
    } finally {
        Stop-LaunchedServer $server $listener
    }
    if ($launcher.HasExited) { exit }
    return
}

# All ancestors of this launcher. -Force may stop a listener, but never one
# that is a child of this very terminal: stopping that tree would kill the
# session the user is typing in, so such a server must be stopped by hand.
$script:launcherChain = @($PID)
$ancestor = Get-CimInstance Win32_Process -Filter "ProcessId = $PID" -ErrorAction SilentlyContinue
while ($ancestor -and $ancestor.ParentProcessId -and $ancestor.ParentProcessId -ne 0) {
    $ancestor = Get-CimInstance Win32_Process -Filter "ProcessId = $($ancestor.ParentProcessId)" -ErrorAction SilentlyContinue
    if (-not $ancestor) { break }
    $script:launcherChain += [int]$ancestor.ProcessId
    if ($script:launcherChain.Count -gt 20) { break }
}

# True when the process is this launcher or one of its parents.
function Test-LauncherAncestor([int]$ProcessId) {
    return ($script:launcherChain -contains $ProcessId)
}

if ($BackendPort -eq $FrontendPort) {
    Stop-WithError 'the API and the app cannot share a port; pass -FrontendPort.'
}

Stop-OrphanedApiWindows
Assert-FrontendAvailable
foreach ($port in @($BackendPort, $FrontendPort)) {
    $owner = Get-PortOwner $port
    if (-not $owner) { continue }
    if (-not $Force) {
        Stop-WithError "port $port is held by $($owner.Name). Stop it, pass a different port, or rerun with -Force."
    }
    if ($owner.Id -le 4 -or (Test-LauncherAncestor $owner.Id)) {
        Stop-WithError "cannot safely stop $($owner.Name) on port $port. Stop it manually or pass a different port."
    }

    $processId = $owner.Id
    $rootServer = Find-ChainRoot -ProcessId $processId -InChain {
        param($process)
        $process.Name -eq 'python.exe' -and $process.CommandLine -match '\bmanage\.py"?\s+runserver\b'
    }
    if ($rootServer) { $processId = [int]$rootServer.ProcessId }
    if (Test-LauncherAncestor $processId) {
        Stop-WithError "port $port is served by this terminal. Stop it manually or pass a different port."
    }
    Write-Note "-Force: stopping $($owner.Name) on port $port"
    Stop-ProcessTree $processId

    $deadline = (Get-Date).AddSeconds(5)
    do {
        $owner = Get-PortOwner $port
        if (-not $owner) { break }
        Start-Sleep -Milliseconds 250
    } while ((Get-Date) -lt $deadline)
    if ($owner) {
        Stop-WithError "port $port is still held by $($owner.Name). Stop it manually or pass a different port."
    }
}

$venvPython = Join-Path $repoRoot '.venv\Scripts\python.exe'
$python = $null
foreach ($candidate in @($venvPython, (Join-Path $repoRoot 'venv\Scripts\python.exe'))) {
    if ((Test-Path -LiteralPath $candidate -PathType Leaf) -and
        (Test-NativeCommand $candidate @('--version'))) {
        $python = $candidate
        break
    }
}

if (-not $python) {
    foreach ($name in @('python.exe', 'py.exe')) {
        $command = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue
        if ($command -and (Test-NativeCommand $command.Source @('--version'))) {
            $python = $command.Source
            break
        }
    }
    if (-not $python) {
        Stop-WithError 'no working Python was found. Install Python and rerun dev.cmd -Setup.'
    }

    if ($Setup) {
        Write-Step 'Creating the Python virtual environment'
        Invoke-Checked $python @('-m', 'venv', (Join-Path $repoRoot '.venv')) 'virtual environment creation'
        $python = $venvPython
    } else {
        Write-Note 'using Python from PATH; dev.cmd -Setup creates a virtual environment'
    }
}
Write-Note "Python: $python"

$node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
$npmCommand = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue
if (-not $node -or -not $npmCommand) {
    Stop-WithError 'Node.js and npm are required. Install Node.js and reopen the terminal.'
}
$nodeVersion = [version]((& $node.Source '--version').TrimStart('v').Split('-')[0])
if ($nodeVersion -lt [version]'20.9') {
    Stop-WithError "Node.js $nodeVersion is too old for Next.js. Install Node.js 20.9 or newer."
}
$npm = $npmCommand.Source

Initialize-EnvFile $backendDir '.env' '.env.example'
Initialize-EnvFile $frontendDir '.env.local' '.env.example'

if ($Setup) {
    Write-Step 'Installing backend dependencies'
    Invoke-Checked $python @('-m', 'pip', 'install', '-r', (Join-Path $backendDir 'requirements.txt')) 'pip install'
}
if (-not (Test-NativeCommand $python @('-c', 'import django'))) {
    Stop-WithError 'Django is missing from the selected Python environment. Run dev.cmd -Setup.'
}

Push-Location $frontendDir
try {
    if ($Setup -or -not (Test-Path -LiteralPath 'node_modules\.bin\next.cmd' -PathType Leaf) -or
        -not (Test-NativeCommand $node.Source @($nextCliPath, '--version')) -or
        -not (Test-NativeCommand $npm @('ls', '--depth=0'))) {
        Write-Step 'Installing frontend dependencies from package-lock.json'
        Invoke-Checked $npm @('ci', '--no-audit', '--no-fund') 'npm ci'
    }
} finally {
    Pop-Location
}

# Both services must use the same local ports, even when the dotenv files
# contain deployment URLs or the default development ports.
$env:ALLOWED_ORIGINS = "$appUrl,http://127.0.0.1:$FrontendPort"
$env:FRONTEND_URL = $appUrl
$env:SITE_URL = $appUrl
$env:BACKEND_URL = "http://127.0.0.1:$BackendPort"
$env:NEXT_PUBLIC_API_URL = $apiUrl
$env:NEXT_PUBLIC_SITE_URL = $appUrl
# Some tools export a non-boolean DEBUG value such as "release".
if ($env:DEBUG -and $env:DEBUG -cnotin @('True', 'False')) {
    Remove-Item Env:DEBUG
}
if (-not $env:PGCONNECT_TIMEOUT) { $env:PGCONNECT_TIMEOUT = '5' }

Push-Location $backendDir
try {
    Write-Step 'Checking the Django database'
    $probe = @'
from pathlib import Path
from django.db import connection

if connection.vendor == 'sqlite':
    path = Path(connection.settings_dict['NAME'])
    if not path.is_file() or path.stat().st_size == 0:
        print('fresh-sqlite')
        raise SystemExit(0)

connection.ensure_connection()
'@
    $dbStatus = & $python $managePy 'shell' '--no-imports' '-c' $probe
    if ($LASTEXITCODE -ne 0) {
        Stop-WithError 'Django could not open the database. Check the database settings in backend/.env.'
    }

    if ($Migrate -or $dbStatus -contains 'fresh-sqlite') {
        Write-Step 'Applying database migrations'
        Invoke-Checked $python @($managePy, 'migrate', '--noinput') 'database migration (retry with dev.cmd -Migrate)'
    }
} finally {
    Pop-Location
}

Write-Step "Starting the API on http://127.0.0.1:$BackendPort"
# The separate interactive console keeps Django tracebacks and console emails readable.
$apiArguments = '-NoLogo -NoProfile -NoExit -File "{0}" -ApiWindow -LauncherPid {1} -PythonPath "{2}" -BackendPort {3}' -f $PSCommandPath, $PID, $python, $BackendPort
$apiStartupFailed = $false
$apiProcess = $null
$apiListener = $null
$frontendProcess = $null
$frontendListener = $null
try {
    $apiProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList $apiArguments -WorkingDirectory $backendDir -PassThru

    if (-not (Wait-ForApi -Url "http://127.0.0.1:$BackendPort/api/health/")) {
        $apiStartupFailed = $true
        Stop-WithError "the API did not answer on $apiUrl/health/. Check the 'Code Yaar API' window for details."
    }
    Write-Note 'API healthy'
    $apiListener = Get-LaunchedListener $BackendPort $apiProcess
    foreach ($origin in @($appUrl, "http://127.0.0.1:$FrontendPort")) {
        if (-not (Test-CorsOrigin $origin)) {
            Write-Warn "the API did not allow browser requests from $origin"
        }
    }

    Write-Host ''
    Write-Host '  App     ' -NoNewline; Write-Host "$appUrl" -ForegroundColor Green
    Write-Host '  API     ' -NoNewline; Write-Host "$apiUrl/" -ForegroundColor Green
    Write-Host '  Admin   ' -NoNewline; Write-Host "http://127.0.0.1:$BackendPort/admin/" -ForegroundColor Green
    Write-Host '  Health  ' -NoNewline; Write-Host "$apiUrl/health/" -ForegroundColor Green
    Write-Host ''
    Write-Note (Get-MailDeliveryHint)
    Write-Note 'press Ctrl+C here to stop both servers'
    Write-Host ''

    # Keep Next.js output in this console while PowerShell handles Ctrl+C.
    $frontendProcess = Start-Process -FilePath $node.Source -ArgumentList ('"' + $nextCliPath + '" dev --port ' + $FrontendPort) -WorkingDirectory $frontendDir -NoNewWindow -PassThru
    [void]$frontendProcess.Handle
    while (-not $frontendProcess.HasExited) {
        if (-not $frontendListener -and (Test-LoopbackPort ([System.Net.IPAddress]::Loopback) $FrontendPort)) {
            $frontendListener = Get-LaunchedListener $FrontendPort $frontendProcess
        }
        Start-Sleep -Milliseconds 250
    }
    $frontendProcess.WaitForExit()
    $frontendExit = $frontendProcess.ExitCode
    if ($frontendExit -ne 0 -and $frontendExit -notin @(-1, -1073741510, 130)) {
        Write-Host "ERROR: the frontend stopped (exit code $frontendExit)." -ForegroundColor Red
        exit $frontendExit
    }
} finally {
    try {
        Stop-LaunchedServer $frontendProcess $frontendListener
    } finally {
        if (-not $apiStartupFailed) { Stop-LaunchedServer $apiProcess $apiListener }
    }
}
