param(
    [switch]$AutoStart,
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"

$WinDir = $PSScriptRoot
$VbsPath = Join-Path $WinDir "launch-hud.vbs"
$ProgramsDir = [Environment]::GetFolderPath("Programs")
$StartupDir = [Environment]::GetFolderPath("Startup")
$StartMenuLink = Join-Path $ProgramsDir "T3 Token HUD.lnk"
$StartupLink = Join-Path $StartupDir "T3 Token HUD.lnk"

if ($Uninstall) {
    if (Test-Path -LiteralPath $StartMenuLink) {
        Remove-Item -LiteralPath $StartMenuLink -Force
        Write-Host "Removed $StartMenuLink"
    }
    if (Test-Path -LiteralPath $StartupLink) {
        Remove-Item -LiteralPath $StartupLink -Force
        Write-Host "Removed $StartupLink"
    }
    exit 0
}

if (-not (Test-Path -LiteralPath $VbsPath)) {
    throw "Missing launcher script: $VbsPath"
}

$wsh = New-Object -ComObject WScript.Shell

$sc = $wsh.CreateShortcut($StartMenuLink)
$sc.TargetPath = "wscript.exe"
$sc.Arguments = "`"$VbsPath`""
$sc.WorkingDirectory = (Split-Path -Parent $WinDir)
$sc.Description = "T3 Code Token Speed & Cache Hit Rate Floating HUD"
$sc.Save()
Write-Host "Created Start Menu shortcut: $StartMenuLink"

if ($AutoStart) {
    $sc2 = $wsh.CreateShortcut($StartupLink)
    $sc2.TargetPath = "wscript.exe"
    $sc2.Arguments = "`"$VbsPath`""
    $sc2.WorkingDirectory = (Split-Path -Parent $WinDir)
    $sc2.Description = "T3 Code Token Speed & Cache Hit Rate Floating HUD"
    $sc2.Save()
    Write-Host "Created Startup auto-launch shortcut: $StartupLink"
}
