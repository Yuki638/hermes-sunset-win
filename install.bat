@echo off
setlocal
set "HERMES_SCRIPT_FILE=%~f0"
set "HERMES_SCRIPT_DIR=%~dp0"
set "HERMES_ARGS=%*"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = [System.IO.File]::ReadAllText($env:HERMES_SCRIPT_FILE); $m = '#__HERMES_' + 'PS_START__'; $i = $c.IndexOf($m); & ([ScriptBlock]::Create($c.Substring($i + $m.Length)))"
set "EXIT_CODE=%ERRORLEVEL%"
if %EXIT_CODE% neq 0 (
    echo.
    echo Hermes Sunset installation failed ^(exit code %EXIT_CODE%^).
    pause
)
exit /b %EXIT_CODE%
#__HERMES_PS_START__

$ErrorActionPreference = 'Stop'
$ProjectRoot = ($env:HERMES_SCRIPT_DIR).TrimEnd('\')
Set-Location -LiteralPath $ProjectRoot

$RawArgs = @()
if (-not [string]::IsNullOrWhiteSpace($env:HERMES_ARGS)) {
    $RawArgs = ($env:HERMES_ARGS -split '\s+') | Where-Object { $_ -ne '' }
}

$FlagHelp     = ($RawArgs -contains '--help') -or ($RawArgs -contains '-h') -or ($RawArgs -contains '/?')
$FlagDev      = ($RawArgs -contains '--dev') -or ($RawArgs -contains '-Dev')
$FlagPortable = ($RawArgs -contains '--portable') -or ($RawArgs -contains '-Portable')
$FlagWizard   = ($RawArgs -contains '--wizard') -or ($RawArgs -contains '-Wizard')
$FlagNoLaunch = ($RawArgs -contains '--no-launch') -or ($RawArgs -contains '-NoLaunch')

if ($FlagHelp) {
    Write-Host ""
    Write-Host "Hermes Sunset - All-in-One Windows Installer" -ForegroundColor Magenta
    Write-Host ""
    Write-Host "Usage: .\install.bat [options]" -ForegroundColor White
    Write-Host "  (no args)     Install Node.js if needed, download dependencies, build," -ForegroundColor Gray
    Write-Host "                install Hermes Sunset onto Windows, and launch it." -ForegroundColor Gray
    Write-Host "  --wizard      Show the interactive installer wizard instead of silent install." -ForegroundColor Gray
    Write-Host "  --no-launch   Install onto Windows without launching the app afterwards." -ForegroundColor Gray
    Write-Host "  --dev         Install dependencies and run in dev mode (npm run dev)." -ForegroundColor Gray
    Write-Host "  --portable    Install dependencies and build a portable .exe into dist\." -ForegroundColor Gray
    Write-Host ""
    exit 0
}

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-Ok([string]$Message) {
    Write-Host "  [OK] $Message" -ForegroundColor Green
}

function Write-Warn([string]$Message) {
    Write-Host "  [!] $Message" -ForegroundColor Yellow
}

function Refresh-SessionPath {
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @()

    $localNodeDir = Join-Path $ProjectRoot '.tools\node'
    if (Test-Path (Join-Path $localNodeDir 'node.exe')) {
        $parts += $localNodeDir
    }

    $defaultNodeDir = Join-Path $env:ProgramFiles 'nodejs'
    if (Test-Path (Join-Path $defaultNodeDir 'node.exe')) {
        $parts += $defaultNodeDir
    }

    if ($userPath) { $parts += $userPath }
    if ($machinePath) { $parts += $machinePath }

    $env:Path = ($parts -join ';')
}

function Get-NodeMajorVersion {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
    if ($null -eq $nodeCmd -or $null -eq $npmCmd) {
        return 0
    }
    try {
        $verText = (& node -v 2>$null).Trim()
        if ($verText -match '^v?(\d+)\.') {
            return [int]$Matches[1]
        }
    }
    catch {
        return 0
    }
    return 0
}

function Install-PortableNode {
    Write-Step "Downloading official portable Node.js LTS (no admin rights required)"
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

    $toolsDir = Join-Path $ProjectRoot '.tools'
    $nodeDir = Join-Path $toolsDir 'node'
    New-Item -ItemType Directory -Force -Path $toolsDir | Out-Null

    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $zipTag = "win-$arch-zip"

    $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
    $ltsRelease = $index | Where-Object { $_.lts -and ($_.files -contains $zipTag) } | Select-Object -First 1

    if (-not $ltsRelease) {
        throw "Could not find a Node.js LTS release for $zipTag on nodejs.org."
    }

    $version = $ltsRelease.version
    $archiveName = "node-$version-win-$arch.zip"
    $downloadUrl = "https://nodejs.org/dist/$version/$archiveName"
    $zipPath = Join-Path $toolsDir $archiveName
    $extractTemp = Join-Path $toolsDir "extract-$version"

    Write-Host "  Downloading Node.js $version ($arch)..."
    Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath -UseBasicParsing

    if (Test-Path $extractTemp) { Remove-Item -Recurse -Force $extractTemp }
    Write-Host "  Extracting portable Node.js..."
    Expand-Archive -Path $zipPath -DestinationPath $extractTemp -Force

    $extractedFolder = Get-ChildItem -Path $extractTemp -Directory | Select-Object -First 1
    if (-not $extractedFolder) {
        throw "Failed to locate extracted Node.js folder in $extractTemp."
    }

    if (Test-Path $nodeDir) { Remove-Item -Recurse -Force $nodeDir }
    Move-Item -Path $extractedFolder.FullName -Destination $nodeDir
    Remove-Item -Force $zipPath -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $extractTemp -ErrorAction SilentlyContinue

    $env:Path = "$nodeDir;$env:Path"
    Write-Ok "Portable Node.js $version ready in .tools\node"
}

function Ensure-NodeAndNpm {
    $localNodeDir = Join-Path $ProjectRoot '.tools\node'
    if (Test-Path (Join-Path $localNodeDir 'node.exe')) {
        $env:Path = "$localNodeDir;$env:Path"
    }

    $major = Get-NodeMajorVersion
    if ($major -ge 18) {
        $nodeVer = (& node -v).Trim()
        $npmVer = (& npm -v).Trim()
        Write-Ok "Found Node.js $nodeVer and npm v$npmVer"
        return
    }

    if ($major -gt 0) {
        Write-Warn "Found Node.js v$major, which is older than Node 18. Downloading portable Node.js LTS..."
        Install-PortableNode
    }
    else {
        Write-Warn "Node.js / npm is not installed on this device."
        $installedViaWinget = $false

        if (Get-Command winget -ErrorAction SilentlyContinue) {
            Write-Step "Installing Node.js LTS via winget"
            try {
                & winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
                Refresh-SessionPath
                if ((Get-NodeMajorVersion) -ge 18) {
                    $nodeVer = (& node -v).Trim()
                    $npmVer = (& npm -v).Trim()
                    Write-Ok "Installed Node.js $nodeVer and npm v$npmVer via winget"
                    $installedViaWinget = $true
                }
                else {
                    Write-Warn "winget finished, but Node.js is not yet visible on PATH. Using portable Node.js..."
                }
            }
            catch {
                Write-Warn "winget install failed ($($_.Exception.Message)). Falling back to portable Node.js..."
            }
        }

        if (-not $installedViaWinget) {
            Install-PortableNode
        }
    }

    if ((Get-NodeMajorVersion) -lt 18) {
        throw "Node.js 18+ and npm could not be initialized. Please check your internet connection and try again."
    }
}

function Ensure-ElectronBinary {
    $electronDir = Join-Path $ProjectRoot 'node_modules\electron'
    $distDir = Join-Path $electronDir 'dist'
    $pathTxt = Join-Path $electronDir 'path.txt'
    $electronExe = Join-Path $distDir 'electron.exe'

    if ((Test-Path $pathTxt) -and (Test-Path $electronExe)) {
        Write-Ok "Electron binary verified"
        return
    }

    Write-Warn "Electron binary is missing or incomplete. Running Electron installer..."
    $installScript = Join-Path $electronDir 'install.js'
    if (Test-Path $installScript) {
        & node $installScript
    }

    if ((Test-Path $pathTxt) -and (Test-Path $electronExe)) {
        Write-Ok "Electron binary repaired"
        return
    }

    # Native PowerShell zip extraction fallback (handles Node 26+ allowScripts / extract-zip issues)
    Write-Warn "Electron's Node extractor did not complete. Falling back to native zip extraction..."
    $electronPkgPath = Join-Path $electronDir 'package.json'
    if (-not (Test-Path $electronPkgPath)) {
        throw "node_modules\electron\package.json was not found. Re-run npm install."
    }

    $electronVersion = (Get-Content -Raw $electronPkgPath | ConvertFrom-Json).version
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $zipName = "electron-v$electronVersion-win32-$arch.zip"

    $cacheRoot = Join-Path $env:LOCALAPPDATA 'electron\Cache'
    $cachedZip = $null
    if (Test-Path $cacheRoot) {
        $cachedZip = Get-ChildItem -Path $cacheRoot -Recurse -Filter $zipName -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending |
            Select-Object -First 1
    }

    $zipPath = $null
    $tempZip = $false
    if ($cachedZip) {
        $zipPath = $cachedZip.FullName
        Write-Host "  Using cached Electron archive: $zipPath"
    }
    else {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $toolsDir = Join-Path $ProjectRoot '.tools'
        New-Item -ItemType Directory -Force -Path $toolsDir | Out-Null
        $zipPath = Join-Path $toolsDir $zipName
        $tempZip = $true
        $downloadUrl = "https://github.com/electron/electron/releases/download/v$electronVersion/$zipName"
        Write-Host "  Downloading $downloadUrl ..."
        Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath -UseBasicParsing
    }

    if (Test-Path $distDir) { Remove-Item -Recurse -Force $distDir }
    New-Item -ItemType Directory -Force -Path $distDir | Out-Null

    Write-Host "  Extracting $zipName into node_modules\electron\dist ..."
    Expand-Archive -Path $zipPath -DestinationPath $distDir -Force

    $distTypeDef = Join-Path $distDir 'electron.d.ts'
    if (Test-Path $distTypeDef) {
        Move-Item -Force $distTypeDef (Join-Path $electronDir 'electron.d.ts')
    }

    [System.IO.File]::WriteAllText($pathTxt, 'electron.exe')

    if ($tempZip -and (Test-Path $zipPath)) {
        Remove-Item -Force $zipPath -ErrorAction SilentlyContinue
    }

    if (-not ((Test-Path $pathTxt) -and (Test-Path $electronExe))) {
        throw "Electron still failed to install its binary. Check your internet connection or antivirus exclusions."
    }
    Write-Ok "Electron binary extracted and verified (v$electronVersion)"
}

function Find-InstalledAppExe {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\hermes-sunset-win\Hermes Sunset.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Hermes Sunset\Hermes Sunset.exe'),
        (Join-Path $env:ProgramFiles 'Hermes Sunset\Hermes Sunset.exe')
    )

    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }

    $regKeys = @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    $entry = Get-ItemProperty $regKeys -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like '*Hermes Sunset*' } |
        Select-Object -First 1

    if ($entry -and $entry.InstallLocation) {
        $regExe = Join-Path $entry.InstallLocation 'Hermes Sunset.exe'
        if (Test-Path $regExe) { return $regExe }
    }

    return $null
}

Write-Host "==============================================" -ForegroundColor Magenta
Write-Host "  Hermes Sunset - All-in-One Windows Setup    " -ForegroundColor Magenta
Write-Host "==============================================" -ForegroundColor Magenta

Write-Step "Step 1/4: Checking Node.js and npm"
Ensure-NodeAndNpm

Write-Step "Step 2/4: Installing npm dependencies"
& npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) {
    throw "npm install failed with exit code $LASTEXITCODE"
}
Write-Ok "npm dependencies installed"

Write-Step "Step 3/4: Verifying Electron runtime"
Ensure-ElectronBinary

if ($FlagDev) {
    Write-Step "Launching Hermes Sunset in development mode"
    & npm run dev
    exit $LASTEXITCODE
}

if ($FlagPortable) {
    Write-Step "Step 4/4: Building portable Windows executable"
    & npm run dist:win:portable
    if ($LASTEXITCODE -ne 0) {
        throw "Portable build failed with exit code $LASTEXITCODE"
    }
    $portableExe = Get-ChildItem -Path (Join-Path $ProjectRoot 'dist') -Filter '*portable*.exe' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if ($portableExe) {
        Write-Ok "Portable executable ready: $($portableExe.FullName)"
    }
    exit 0
}

Write-Step "Step 4/4: Building and installing Hermes Sunset onto Windows"
& npm run dist:win:nsis
if ($LASTEXITCODE -ne 0) {
    throw "Windows installer build failed with exit code $LASTEXITCODE"
}

$installer = Get-ChildItem -Path (Join-Path $ProjectRoot 'dist') -Filter '*-nsis.exe' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if (-not $installer) {
    throw "Could not find built NSIS installer (*-nsis.exe) in dist\."
}

Write-Ok "Built installer: $($installer.Name)"

# Stop any running instance so the installer can replace files cleanly
Get-Process -Name 'Hermes Sunset' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

if ($FlagWizard) {
    Write-Host "  Launching interactive installer wizard..."
    $proc = Start-Process -FilePath $installer.FullName -Wait -PassThru
}
else {
    Write-Host "  Installing Hermes Sunset to your system (Start Menu & Desktop shortcuts)..."
    $proc = Start-Process -FilePath $installer.FullName -ArgumentList '/S' -Wait -PassThru
}

if ($proc.ExitCode -ne 0) {
    throw "Installer exited with code $($proc.ExitCode)"
}

$installedExe = Find-InstalledAppExe
if ($installedExe) {
    Write-Ok "Hermes Sunset is installed at: $installedExe"
}
else {
    Write-Ok "Hermes Sunset installer finished!"
}

Write-Host ""
Write-Host "==============================================" -ForegroundColor Green
Write-Host "  All done! Hermes Sunset is now installed.   " -ForegroundColor Green
Write-Host "  Open it anytime from Start Menu or Desktop. " -ForegroundColor Green
Write-Host "==============================================" -ForegroundColor Green

if (-not $FlagNoLaunch -and $installedExe) {
    Write-Host "  Launching Hermes Sunset..." -ForegroundColor Cyan
    Start-Process -FilePath $installedExe
}
