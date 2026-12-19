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
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ProjectRoot = ($env:HERMES_SCRIPT_DIR).TrimEnd('\')
Set-Location -LiteralPath $ProjectRoot

$RawArgs = @()
if (-not [string]::IsNullOrWhiteSpace($env:HERMES_ARGS)) {
    $RawArgs = ($env:HERMES_ARGS -split '\s+') | Where-Object { $_ -ne '' }
}

$FlagHelp     = ($RawArgs -contains '--help') -or ($RawArgs -contains '-h') -or ($RawArgs -contains '/?')
$FlagPrebuilt = ($RawArgs -contains '--prebuilt') -or ($RawArgs -contains '-Prebuilt')
$FlagDev      = ($RawArgs -contains '--dev') -or ($RawArgs -contains '-Dev')
$FlagPortable = ($RawArgs -contains '--portable') -or ($RawArgs -contains '-Portable')
$FlagNsis     = ($RawArgs -contains '--nsis') -or ($RawArgs -contains '-Nsis')
$FlagWizard   = ($RawArgs -contains '--wizard') -or ($RawArgs -contains '-Wizard')
$FlagNoLaunch = ($RawArgs -contains '--no-launch') -or ($RawArgs -contains '-NoLaunch')

if ($FlagHelp) {
    Write-Host ""
    Write-Host "Hermes Sunset (Rust + Tauri v2) - All-in-One Windows Installer" -ForegroundColor Magenta
    Write-Host ""
    Write-Host "Usage: .\install.bat [options]" -ForegroundColor White
    Write-Host "  (no args)     Auto-install missing dependencies (WebView2, MSVC Build Tools, Rust)," -ForegroundColor Gray
    Write-Host "                build Hermes Sunset in Rust, install to Windows, and launch it." -ForegroundColor Gray
    Write-Host "  --prebuilt    Auto-install WebView2 and download+install the latest prebuilt release." -ForegroundColor Gray
    Write-Host "  --nsis        Build the NSIS setup installer into dist\ and install silently." -ForegroundColor Gray
    Write-Host "  --wizard      Build the NSIS setup installer and show the interactive wizard." -ForegroundColor Gray
    Write-Host "  --portable    Build a standalone portable .exe into dist\." -ForegroundColor Gray
    Write-Host "  --no-launch   Install onto Windows without launching the app afterwards." -ForegroundColor Gray
    Write-Host "  --dev         Auto-install dependencies and launch in Rust dev mode (cargo run)." -ForegroundColor Gray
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

    $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
    if (Test-Path $cargoBin) { $parts += $cargoBin }

    $localNodeDir = Join-Path $ProjectRoot '.tools\node'
    if (Test-Path (Join-Path $localNodeDir 'node.exe')) { $parts += $localNodeDir }

    $defaultNodeDir = Join-Path $env:ProgramFiles 'nodejs'
    if (Test-Path (Join-Path $defaultNodeDir 'node.exe')) { $parts += $defaultNodeDir }

    if ($userPath) { $parts += $userPath }
    if ($machinePath) { $parts += $machinePath }

    $env:Path = ($parts -join ';')
}

function Test-WebView2Installed {
    $keys = @(
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    )
    foreach ($k in $keys) {
        if (Test-Path $k) {
            try {
                $pv = (Get-ItemProperty -Path $k -Name pv -ErrorAction SilentlyContinue).pv
                if (-not [string]::IsNullOrWhiteSpace($pv) -and $pv -ne '0.0.0.0') {
                    return $pv
                }
            } catch {}
        }
    }
    return $null
}

function Ensure-WebView2 {
    $ver = Test-WebView2Installed
    if ($ver) {
        Write-Ok "Microsoft Edge WebView2 Runtime detected (v$ver)"
        return
    }

    Write-Warn "Microsoft Edge WebView2 Runtime not found. Installing automatically..."

    if (Get-Command winget -ErrorAction SilentlyContinue) {
        try {
            & winget install --id Microsoft.EdgeWebView2Runtime -e --silent --accept-package-agreements --accept-source-agreements
            $ver = Test-WebView2Installed
            if ($ver) {
                Write-Ok "Installed Microsoft Edge WebView2 Runtime (v$ver) via winget"
                return
            }
        } catch {
            Write-Warn "winget WebView2 install failed; falling back to official Microsoft bootstrapper..."
        }
    }

    $toolsDir = Join-Path $ProjectRoot '.tools'
    New-Item -ItemType Directory -Force -Path $toolsDir | Out-Null
    $bootstrapper = Join-Path $toolsDir 'MicrosoftEdgeWebview2Setup.exe'
    Write-Host "  Downloading official Microsoft Edge WebView2 Evergreen Bootstrapper..."
    Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $bootstrapper -UseBasicParsing
    Write-Host "  Installing WebView2 Runtime silently..."
    $proc = Start-Process -FilePath $bootstrapper -ArgumentList '/silent', '/install' -Wait -PassThru
    Remove-Item -Force $bootstrapper -ErrorAction SilentlyContinue

    $ver = Test-WebView2Installed
    if ($ver) {
        Write-Ok "Installed Microsoft Edge WebView2 Runtime (v$ver)"
    } else {
        throw "Failed to install Microsoft Edge WebView2 Runtime (exit code $($proc.ExitCode)). Please install it from https://developer.microsoft.com/en-us/microsoft-edge/webview2/"
    }
}

function Test-MSVCBuildTools {
    if (Get-Command link.exe -ErrorAction SilentlyContinue) {
        return $true
    }
    $vswherePaths = @(
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'),
        (Join-Path $env:ProgramFiles 'Microsoft Visual Studio\Installer\vswhere.exe')
    )
    foreach ($vswhere in $vswherePaths) {
        if (Test-Path $vswhere) {
            $inst = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
            if (-not [string]::IsNullOrWhiteSpace($inst)) {
                return $true
            }
        }
    }
    return $false
}

function Ensure-MSVCBuildTools {
    if (Test-MSVCBuildTools) {
        Write-Ok "Visual Studio C++ Build Tools (MSVC) detected"
        return
    }

    Write-Warn "Visual Studio C++ Build Tools (required to compile Rust on Windows) not found."
    Write-Host "  Installing Microsoft Visual Studio 2022 C++ Build Tools automatically (this may take a few minutes)..."

    $installed = $false
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        try {
            & winget install --id Microsoft.VisualStudio.2022.BuildTools -e --accept-package-agreements --accept-source-agreements --override "--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
            if (Test-MSVCBuildTools) {
                $installed = $true
            }
        } catch {
            Write-Warn "winget Visual Studio Build Tools install failed; falling back to official installer..."
        }
    }

    if (-not $installed) {
        $toolsDir = Join-Path $ProjectRoot '.tools'
        New-Item -ItemType Directory -Force -Path $toolsDir | Out-Null
        $vsInstaller = Join-Path $toolsDir 'vs_BuildTools.exe'
        Write-Host "  Downloading official Visual Studio Build Tools bootstrapper..."
        Invoke-WebRequest -Uri 'https://aka.ms/vs/17/release/vs_BuildTools.exe' -OutFile $vsInstaller -UseBasicParsing
        Write-Host "  Running Visual Studio C++ Build Tools setup..."
        $proc = Start-Process -FilePath $vsInstaller -ArgumentList '--wait', '--passive', '--norestart', '--add', 'Microsoft.VisualStudio.Workload.VCTools', '--includeRecommended' -Wait -PassThru
        Remove-Item -Force $vsInstaller -ErrorAction SilentlyContinue
        if ($proc.ExitCode -ne 0 -and $proc.ExitCode -ne 3010) {
            throw "Visual Studio Build Tools setup exited with code $($proc.ExitCode)."
        }
    }

    Refresh-SessionPath
    if (-not (Test-MSVCBuildTools)) {
        throw "Visual Studio C++ Build Tools were not detected after installation. Please restart your terminal or run .\install.bat --prebuilt."
    }
    Write-Ok "Visual Studio C++ Build Tools installed"
}

function Ensure-RustToolchain {
    Refresh-SessionPath
    if ((Get-Command cargo -ErrorAction SilentlyContinue) -and (Get-Command rustc -ErrorAction SilentlyContinue)) {
        $rv = (& rustc --version).Trim()
        Write-Ok "Found $rv"
        return
    }

    Write-Warn "Rust toolchain (cargo / rustc) not found. Installing automatically via rustup..."
    $toolsDir = Join-Path $ProjectRoot '.tools'
    New-Item -ItemType Directory -Force -Path $toolsDir | Out-Null
    $rustupInit = Join-Path $toolsDir 'rustup-init.exe'

    $archUrl = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
        'https://win.rustup.rs/aarch64'
    } else {
        'https://win.rustup.rs/x86_64'
    }

    Write-Host "  Downloading rustup-init.exe..."
    Invoke-WebRequest -Uri $archUrl -OutFile $rustupInit -UseBasicParsing
    Write-Host "  Installing stable Rust toolchain..."
    & $rustupInit -y --default-toolchain stable --profile minimal
    $rc = $LASTEXITCODE
    Remove-Item -Force $rustupInit -ErrorAction SilentlyContinue
    if ($rc -ne 0) {
        throw "rustup-init failed with exit code $rc"
    }

    Refresh-SessionPath
    if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
        throw "Rust installed, but cargo is not yet visible on PATH. Re-open PowerShell and re-run .\install.bat."
    }
    $rv = (& rustc --version).Trim()
    Write-Ok "Installed $rv"
}

function Ensure-NodeForTauriCli {
    Refresh-SessionPath
    if ((Get-Command node -ErrorAction SilentlyContinue) -and (Get-Command npx -ErrorAction SilentlyContinue)) {
        Write-Ok "Found Node.js $((& node -v).Trim()) for Tauri NSIS bundler"
        return
    }

    Write-Warn "Node.js not found (needed by Tauri CLI for NSIS packaging). Downloading portable Node.js LTS..."
    $toolsDir = Join-Path $ProjectRoot '.tools'
    $nodeDir = Join-Path $toolsDir 'node'
    New-Item -ItemType Directory -Force -Path $toolsDir | Out-Null

    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $zipTag = "win-$arch-zip"
    $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
    $lts = $index | Where-Object { $_.lts -and ($_.files -contains $zipTag) } | Select-Object -First 1
    if (-not $lts) { throw "Could not find a Node.js LTS release for $zipTag." }

    $ver = $lts.version
    $zipPath = Join-Path $toolsDir "node-$ver-win-$arch.zip"
    $extractTemp = Join-Path $toolsDir "extract-$ver"
    Invoke-WebRequest -Uri "https://nodejs.org/dist/$ver/node-$ver-win-$arch.zip" -OutFile $zipPath -UseBasicParsing
    if (Test-Path $extractTemp) { Remove-Item -Recurse -Force $extractTemp }
    Expand-Archive -Path $zipPath -DestinationPath $extractTemp -Force
    $extracted = Get-ChildItem -Path $extractTemp -Directory | Select-Object -First 1
    if (Test-Path $nodeDir) { Remove-Item -Recurse -Force $nodeDir }
    Move-Item -Path $extracted.FullName -Destination $nodeDir
    Remove-Item -Force $zipPath -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $extractTemp -ErrorAction SilentlyContinue

    $env:Path = "$nodeDir;$env:Path"
    Write-Ok "Portable Node.js $ver ready in .tools\node"
}

function New-AppShortcut([string]$ShortcutPath, [string]$TargetPath, [string]$WorkingDir, [string]$IconPath) {
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($ShortcutPath)
    $sc.TargetPath = $TargetPath
    $sc.WorkingDirectory = $WorkingDir
    $sc.Description = 'Hermes Sunset (Rust)'
    if (Test-Path $IconPath) { $sc.IconLocation = "$IconPath,0" }
    $sc.Save()
}

function Find-InstalledAppExe {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Hermes Sunset\Hermes Sunset.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Hermes Sunset\Hermes Sunset.exe'),
        (Join-Path $env:ProgramFiles 'Hermes Sunset\Hermes Sunset.exe')
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }
    return $null
}

$AppVersion = '2.0.0'
$TauriConfPath = Join-Path $ProjectRoot 'src-tauri\tauri.conf.json'
if (Test-Path $TauriConfPath) {
    try {
        $AppVersion = (Get-Content -Raw $TauriConfPath | ConvertFrom-Json).version
    } catch {}
}

Write-Host "=====================================================" -ForegroundColor Magenta
Write-Host "  Hermes Sunset v$AppVersion (Rust) - Windows Setup  " -ForegroundColor Magenta
Write-Host "=====================================================" -ForegroundColor Magenta

Write-Step "Step 1: Checking runtime dependency (WebView2 Runtime)"
Ensure-WebView2

if ($FlagPrebuilt) {
    Write-Step "Step 2: Downloading latest prebuilt release from GitHub"
    $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/Yuki638/hermes-sunset-win/releases/latest' -UseBasicParsing
    $asset = $release.assets | Where-Object { $_.name -like '*-nsis.exe' } | Select-Object -First 1
    if (-not $asset) {
        throw "Could not find a Windows NSIS installer in the latest GitHub Release."
    }
    $distDir = Join-Path $ProjectRoot 'dist'
    New-Item -ItemType Directory -Force -Path $distDir | Out-Null
    $installerPath = Join-Path $distDir $asset.name
    Write-Host "  Downloading $($asset.name)..."
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $installerPath -UseBasicParsing
    Write-Ok "Downloaded $($asset.name)"

    Get-Process -Name 'Hermes Sunset', 'hermes-sunset-rs' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    if ($FlagWizard) {
        $proc = Start-Process -FilePath $installerPath -Wait -PassThru
    } else {
        Write-Host "  Installing silently (Start Menu & Desktop shortcuts)..."
        $proc = Start-Process -FilePath $installerPath -ArgumentList '/S' -Wait -PassThru
    }
    if ($proc.ExitCode -ne 0) { throw "Installer exited with code $($proc.ExitCode)" }

    $installedExe = Find-InstalledAppExe
    Write-Ok "Hermes Sunset installed!"
    if (-not $FlagNoLaunch -and $installedExe) {
        Start-Process -FilePath $installedExe
    }
    exit 0
}

Write-Step "Step 2: Checking build dependencies (Visual Studio C++ Build Tools & Rust)"
Ensure-MSVCBuildTools
Ensure-RustToolchain

if ($FlagDev) {
    Write-Step "Launching Hermes Sunset in Rust development mode (cargo run)"
    Push-Location (Join-Path $ProjectRoot 'src-tauri')
    try {
        & cargo run
        exit $LASTEXITCODE
    } finally {
        Pop-Location
    }
}

if ($FlagNsis -or $FlagWizard) {
    Write-Step "Step 3: Building Windows NSIS installer via Tauri v2"
    Ensure-NodeForTauriCli
    & npx --yes @tauri-apps/cli@2 build --bundles nsis
    if ($LASTEXITCODE -ne 0) {
        throw "Tauri NSIS build failed with exit code $LASTEXITCODE"
    }

    $nsisSrc = Get-ChildItem -Path (Join-Path $ProjectRoot 'src-tauri\target\release\bundle\nsis') -Filter '*-setup.exe' |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $nsisSrc) { throw "Built NSIS installer not found." }

    $distDir = Join-Path $ProjectRoot 'dist'
    New-Item -ItemType Directory -Force -Path $distDir | Out-Null
    $installerPath = Join-Path $distDir "Hermes.Sunset-$AppVersion-win-x64-nsis.exe"
    Copy-Item -Force $nsisSrc.FullName $installerPath
    Write-Ok "Built NSIS installer: $installerPath"

    Get-Process -Name 'Hermes Sunset', 'hermes-sunset-rs' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

    Write-Step "Step 4: Installing Hermes Sunset"
    if ($FlagWizard) {
        $proc = Start-Process -FilePath $installerPath -Wait -PassThru
    } else {
        $proc = Start-Process -FilePath $installerPath -ArgumentList '/S' -Wait -PassThru
    }
    if ($proc.ExitCode -ne 0) { throw "Installer exited with code $($proc.ExitCode)" }

    $installedExe = Find-InstalledAppExe
    Write-Host ""
    Write-Host "=====================================================" -ForegroundColor Green
    Write-Host "  All done! Hermes Sunset v$AppVersion is installed. " -ForegroundColor Green
    Write-Host "=====================================================" -ForegroundColor Green
    if (-not $FlagNoLaunch -and $installedExe) {
        Start-Process -FilePath $installedExe
    }
    exit 0
}

Write-Step "Step 3: Compiling Hermes Sunset (native Rust release build)"
Push-Location (Join-Path $ProjectRoot 'src-tauri')
try {
    & cargo build --release
    if ($LASTEXITCODE -ne 0) {
        throw "cargo build --release failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

$builtExe = Join-Path $ProjectRoot 'src-tauri\target\release\hermes-sunset-rs.exe'
if (-not (Test-Path $builtExe)) {
    throw "Compiled binary not found at $builtExe"
}
$sizeMb = [math]::Round((Get-Item $builtExe).Length / 1MB, 2)
Write-Ok "Compiled native Rust binary ($sizeMb MB)"

if ($FlagPortable) {
    $distDir = Join-Path $ProjectRoot 'dist'
    New-Item -ItemType Directory -Force -Path $distDir | Out-Null
    $portableOut = Join-Path $distDir "Hermes.Sunset-$AppVersion-win-portable.exe"
    Copy-Item -Force $builtExe $portableOut
    Write-Ok "Portable executable ready: $portableOut"
    exit 0
}

Write-Step "Step 4: Installing Hermes Sunset to Windows (Start Menu & Desktop shortcuts)"
Get-Process -Name 'Hermes Sunset', 'hermes-sunset-rs' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300

$installDir = Join-Path $env:LOCALAPPDATA 'Programs\Hermes Sunset'
New-Item -ItemType Directory -Force -Path $installDir | Out-Null

$installedExe = Join-Path $installDir 'Hermes Sunset.exe'
Copy-Item -Force $builtExe $installedExe

$iconSrc = Join-Path $ProjectRoot 'src-tauri\icons\icon.ico'
$iconDst = Join-Path $installDir 'icon.ico'
if (Test-Path $iconSrc) { Copy-Item -Force $iconSrc $iconDst }

# Create Start Menu & Desktop shortcuts
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Hermes Sunset.lnk'
$startMenuLnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Hermes Sunset.lnk'
New-AppShortcut -ShortcutPath $desktopLnk -TargetPath $installedExe -WorkingDir $installDir -IconPath $iconDst
New-AppShortcut -ShortcutPath $startMenuLnk -TargetPath $installedExe -WorkingDir $installDir -IconPath $iconDst

# Create uninstaller & register in Windows Installed Apps
$uninstallCmd = Join-Path $installDir 'uninstall.cmd'
@"
@echo off
taskkill /F /IM "Hermes Sunset.exe" >nul 2>&1
del /F /Q "%USERPROFILE%\Desktop\Hermes Sunset.lnk" >nul 2>&1
del /F /Q "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Hermes Sunset.lnk" >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\HermesSunset" /f >nul 2>&1
start "" /min cmd /c "ping 127.0.0.1 -n 2 >nul & rmdir /S /Q ""$installDir"""
"@ | Set-Content -Path $uninstallCmd -Encoding ASCII

$regKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\HermesSunset'
New-Item -Path $regKey -Force | Out-Null
Set-ItemProperty -Path $regKey -Name 'DisplayName' -Value 'Hermes Sunset'
Set-ItemProperty -Path $regKey -Name 'DisplayVersion' -Value $AppVersion
Set-ItemProperty -Path $regKey -Name 'Publisher' -Value 'Yuki638'
Set-ItemProperty -Path $regKey -Name 'InstallLocation' -Value $installDir
Set-ItemProperty -Path $regKey -Name 'DisplayIcon' -Value $iconDst
Set-ItemProperty -Path $regKey -Name 'UninstallString' -Value "`"$uninstallCmd`""
Set-ItemProperty -Path $regKey -Name 'NoModify' -Value 1 -Type DWord
Set-ItemProperty -Path $regKey -Name 'NoRepair' -Value 1 -Type DWord

Write-Ok "Installed to: $installedExe"
Write-Ok "Shortcuts created on Desktop and Start Menu"

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Green
Write-Host "  All done! Hermes Sunset v$AppVersion is installed. " -ForegroundColor Green
Write-Host "  Open it anytime from Start Menu or Desktop.        " -ForegroundColor Green
Write-Host "=====================================================" -ForegroundColor Green

if (-not $FlagNoLaunch) {
    Write-Host "  Launching Hermes Sunset..." -ForegroundColor Cyan
    Start-Process -FilePath $installedExe
}
