param(
    [string]$DataDir = "",
    [string]$NodePath = "",
    [string]$RepoRoot = ""
)

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Strict C# 5.0 for Windows PowerShell 5.1 (.NET Framework 4.x) and PowerShell 7+ compatibility
Add-Type -ReferencedAssemblies @("System.Drawing") -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Text;

public static class T3HudWin32
{
    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TOOLWINDOW = 0x00000080;
    private const int WS_EX_NOACTIVATE = 0x08000000;

    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll")]
    private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool DestroyIcon(IntPtr hIcon);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter,
        int x, int y, int width, int height, uint flags);

    public static void MoveWithoutActivating(IntPtr hwnd, int screenX, int screenY)
    {
        const uint SWP_NOSIZE = 1, SWP_NOZORDER = 4, SWP_NOACTIVATE = 16;
        SetWindowPos(hwnd, IntPtr.Zero, screenX, screenY, 0, 0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }

    public static void MakeNoActivateToolWindow(IntPtr hWnd)
    {
        if (hWnd == IntPtr.Zero) return;
        int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
        SetWindowLong(hWnd, GWL_EXSTYLE, exStyle | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
    }

    public static string GetForegroundAppInfo()
    {
        IntPtr hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return "||0";
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        StringBuilder sb = new StringBuilder(256);
        GetWindowText(hwnd, sb, sb.Capacity);
        string procName = "";
        try
        {
            if (pid != 0)
            {
                Process p = Process.GetProcessById((int)pid);
                if (p != null) procName = p.ProcessName;
            }
        }
        catch { }
        return procName + "|" + sb.ToString() + "|" + pid.ToString();
    }

    public static Icon CreateBoltTrayIcon()
    {
        Bitmap bmp = new Bitmap(32, 32);
        using (Graphics g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);

            using (GraphicsPath bg = new GraphicsPath())
            {
                int r = 7;
                int w = 30;
                int h = 30;
                bg.AddArc(1, 1, r * 2, r * 2, 180, 90);
                bg.AddArc(1 + w - r * 2, 1, r * 2, r * 2, 270, 90);
                bg.AddArc(1 + w - r * 2, 1 + h - r * 2, r * 2, r * 2, 0, 90);
                bg.AddArc(1, 1 + h - r * 2, r * 2, r * 2, 90, 90);
                bg.CloseFigure();

                using (LinearGradientBrush brush = new LinearGradientBrush(
                    new Rectangle(0, 0, 32, 32),
                    Color.FromArgb(255, 56, 189, 248),
                    Color.FromArgb(255, 14, 116, 144),
                    LinearGradientMode.ForwardDiagonal))
                {
                    g.FillPath(brush, bg);
                }
            }

            PointF[] bolt = new PointF[]
            {
                new PointF(18.5f, 5.5f),
                new PointF(9.5f, 17.5f),
                new PointF(16.0f, 17.5f),
                new PointF(13.5f, 26.5f),
                new PointF(22.5f, 14.5f),
                new PointF(16.0f, 14.5f)
            };
            using (SolidBrush white = new SolidBrush(Color.White))
            {
                g.FillPolygon(white, bolt);
            }
        }
        IntPtr hIcon = bmp.GetHicon();
        Icon icon = (Icon)Icon.FromHandle(hIcon).Clone();
        DestroyIcon(hIcon);
        bmp.Dispose();
        return icon;
    }
}
"@

# Single-instance guard
$script:MutexCreated = $false
$script:AppMutex = New-Object System.Threading.Mutex($true, "Local\T3CodeTokenStatsHUD", [ref]$script:MutexCreated)
if (-not $script:MutexCreated) {
    exit 0
}

# Resolve paths
if ([string]::IsNullOrWhiteSpace($RepoRoot)) {
    $RepoRoot = Split-Path -Parent $PSScriptRoot
}
$BridgeScript = Join-Path $RepoRoot "src\hud-bridge.mjs"
$ServerScript = Join-Path $RepoRoot "src\server.mjs"

function Resolve-NodeBinary {
    param([string]$Preferred)
    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($Preferred)) {
        $candidates += $Preferred
    }
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($null -ne $cmd -and -not [string]::IsNullOrWhiteSpace($cmd.Source)) {
        $candidates += $cmd.Source
    }
    $cmd2 = Get-Command node -ErrorAction SilentlyContinue
    if ($null -ne $cmd2 -and -not [string]::IsNullOrWhiteSpace($cmd2.Source)) {
        $candidates += $cmd2.Source
    }
    if ($env:ProgramFiles) {
        $candidates += (Join-Path $env:ProgramFiles "nodejs\node.exe")
    }
    if (${env:ProgramFiles(x86)}) {
        $candidates += (Join-Path ${env:ProgramFiles(x86)} "nodejs\node.exe")
    }
    if ($env:LOCALAPPDATA) {
        $candidates += (Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe")
    }
    if ($env:APPDATA) {
        $candidates += (Join-Path $env:APPDATA "fnm\aliases\default\node.exe")
    }
    if ($env:NVM_SYMLINK) {
        $candidates += (Join-Path $env:NVM_SYMLINK "node.exe")
    }
    foreach ($c in $candidates) {
        if (-not [string]::IsNullOrWhiteSpace($c) -and (Test-Path -LiteralPath $c)) {
            return $c
        }
    }
    throw "Node.js (>= 22.5) executable not found. Please install Node.js and retry."
}

$ResolvedNode = Resolve-NodeBinary -Preferred $NodePath

# Unicode codepoint helpers (keeps script 100% 7-bit ASCII safe on PowerShell 5.1)
$CH_BOLT = [string][char]0x26A1
$CH_DOT = [string][char]0x00B7
$CH_DASH = [string][char]0x2014
$CH_BULLET = [string][char]0x25CF

# Formatting helpers
function Fmt-Speed {
    param($v)
    if ($null -eq $v) { return $CH_DASH }
    $d = 0.0
    if (-not [double]::TryParse([string]$v, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$d)) {
        return $CH_DASH
    }
    if ([double]::IsNaN($d) -or [double]::IsInfinity($d)) { return $CH_DASH }
    return ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.0} tok/s", $d))
}

function Fmt-SpeedShort {
    param($v)
    if ($null -eq $v) { return $CH_DASH }
    $d = 0.0
    if (-not [double]::TryParse([string]$v, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$d)) {
        return $CH_DASH
    }
    if ([double]::IsNaN($d) -or [double]::IsInfinity($d)) { return $CH_DASH }
    return ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.0}", $d))
}

function Fmt-Pct {
    param($v)
    if ($null -eq $v) { return $CH_DASH }
    $d = 0.0
    if (-not [double]::TryParse([string]$v, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$d)) {
        return $CH_DASH
    }
    if ([double]::IsNaN($d) -or [double]::IsInfinity($d)) { return $CH_DASH }
    return ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.0}%", ($d * 100.0)))
}

function Fmt-PctShort {
    param($v)
    if ($null -eq $v) { return $CH_DASH }
    $d = 0.0
    if (-not [double]::TryParse([string]$v, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$d)) {
        return $CH_DASH
    }
    if ([double]::IsNaN($d) -or [double]::IsInfinity($d)) { return $CH_DASH }
    return ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0}%", ($d * 100.0)))
}

function Fmt-Compact {
    param($n)
    if ($null -eq $n) { return "0" }
    $v = [double]$n
    if ($v -ge 1000000.0) {
        return ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.00}M", ($v / 1000000.0)))
    }
    if ($v -ge 10000.0) {
        return ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.0}K", ($v / 1000.0)))
    }
    return ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:N0}", [math]::Round($v)))
}

function Fmt-Sec {
    param($s)
    if ($null -eq $s) { return $CH_DASH }
    $v = [double]$s
    if ($v -ge 60.0) {
        $m = [int][math]::Floor($v / 60.0)
        $r = [int]([math]::Floor($v) % 60)
        return ("{0}m{1}s" -f $m, $r)
    }
    return ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.0}s", $v))
}

function Brush-FromHex {
    param([string]$hex)
    $conv = New-Object System.Windows.Media.BrushConverter
    return $conv.ConvertFromString($hex)
}

function Color-FromHex {
    param([string]$hex)
    return [System.Windows.Media.ColorConverter]::ConvertFromString($hex)
}

function Test-WindowsLightTheme {
    try {
        $reg = Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" -Name "AppsUseLightTheme" -ErrorAction Stop
        return ($reg.AppsUseLightTheme -eq 1)
    } catch {
        return $false
    }
}

$IsLight = Test-WindowsLightTheme
if ($IsLight) {
    $Theme = @{
        WindowBg = "#F9FAFC"
        WindowBorder = "#D8DEE9"
        CapsuleBg = "#F2FFFFFF"
        CapsuleBorder = "#CFD7E6"
        CardBg = "#F1F5F9"
        CardBorder = "#E2E8F0"
        PillBg = "#E8EDF5"
        TextPrimary = "#0F172A"
        TextSecondary = "#475569"
        TextTertiary = "#94A3B8"
        Accent = "#0284C7"
        AccentSoft = "#1F0284C7"
        Green = "#16A34A"
        GreenSoft = "#2216A34A"
        Orange = "#D97706"
        OrangeSoft = "#22D97706"
        Red = "#DC2626"
        RedSoft = "#22DC2626"
        TrackBg = "#DCE3EE"
        Divider = "#E2E8F0"
        BtnBg = "#EEF2F7"
        BtnBorder = "#CBD5E1"
    }
} else {
    $Theme = @{
        WindowBg = "#141820"
        WindowBorder = "#2B3445"
        CapsuleBg = "#EE141820"
        CapsuleBorder = "#333D52"
        CardBg = "#1B212C"
        CardBorder = "#283142"
        PillBg = "#242C3B"
        TextPrimary = "#E6EBF5"
        TextSecondary = "#94A3B8"
        TextTertiary = "#64748B"
        Accent = "#38BDF8"
        AccentSoft = "#2438BDF8"
        Green = "#34D399"
        GreenSoft = "#2434D399"
        Orange = "#FBBF24"
        OrangeSoft = "#24FBBF24"
        Red = "#F87171"
        RedSoft = "#24F87171"
        TrackBg = "#2A3344"
        Divider = "#252D3D"
        BtnBg = "#1F2633"
        BtnBorder = "#313B4F"
    }
}

function Cache-ColorHex {
    param($rate)
    if ($null -eq $rate) { return $Theme.TextSecondary }
    $d = [double]$rate
    if ($d -ge 0.75) { return $Theme.Green }
    if ($d -ge 0.40) { return $Theme.Orange }
    return $Theme.Red
}

function Cache-SoftHex {
    param($rate)
    if ($null -eq $rate) { return $Theme.PillBg }
    $d = [double]$rate
    if ($d -ge 0.75) { return $Theme.GreenSoft }
    if ($d -ge 0.40) { return $Theme.OrangeSoft }
    return $Theme.RedSoft
}

# Settings persistence
$ConfigDir = Join-Path $env:LOCALAPPDATA "t3code-token-stats"
$ConfigPath = Join-Path $ConfigDir "hud-config.json"
$CapsuleFontSizes = @(12, 14, 16, 20, 24)

$script:Config = [ordered]@{
    hudVisible = $true
    onlyWhenT3Front = $false
    displayMode = "latestTurn"
    capsuleFontSize = 16
    selectedRange = "all"
    hasCustomOrigin = $false
    originX = 0.0
    originY = 0.0
}

function Load-HudConfig {
    if (Test-Path -LiteralPath $ConfigPath) {
        try {
            $raw = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($null -ne $raw.PSObject.Properties["hudVisible"]) { $script:Config.hudVisible = [bool]$raw.hudVisible }
            if ($null -ne $raw.PSObject.Properties["onlyWhenT3Front"]) { $script:Config.onlyWhenT3Front = [bool]$raw.onlyWhenT3Front }
            if ($null -ne $raw.PSObject.Properties["displayMode"] -and -not [string]::IsNullOrWhiteSpace($raw.displayMode)) {
                $script:Config.displayMode = [string]$raw.displayMode
            }
            if ($null -ne $raw.PSObject.Properties["selectedRange"] -and -not [string]::IsNullOrWhiteSpace($raw.selectedRange)) {
                $script:Config.selectedRange = [string]$raw.selectedRange
            }
            if ($null -ne $raw.PSObject.Properties["hasCustomOrigin"]) { $script:Config.hasCustomOrigin = [bool]$raw.hasCustomOrigin }
            if ($null -ne $raw.PSObject.Properties["originX"]) { $script:Config.originX = [double]$raw.originX }
            if ($null -ne $raw.PSObject.Properties["originY"]) { $script:Config.originY = [double]$raw.originY }
            if ($CapsuleFontSizes -contains $raw.capsuleFontSize) {
                $script:Config.capsuleFontSize = [int]$raw.capsuleFontSize
            }
        } catch { }
    }
}

function Save-HudConfig {
    try {
        if (-not (Test-Path -LiteralPath $ConfigDir)) {
            New-Item -ItemType Directory -Path $ConfigDir -Force | Out-Null
        }
        $json = $script:Config | ConvertTo-Json -Depth 3
        $utf8 = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($ConfigPath, $json, $utf8)
    } catch { }
}

Load-HudConfig

# Persistent Node SQLite Bridge
$script:BridgeProcess = $null

function Ensure-BridgeProcess {
    if ($null -ne $script:BridgeProcess -and -not $script:BridgeProcess.HasExited) {
        return $true
    }
    try {
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $ResolvedNode
        $argList = "`"$BridgeScript`""
        if (-not [string]::IsNullOrWhiteSpace($DataDir)) {
            $argList = $argList + " --data-dir `"$DataDir`""
        }
        $psi.Arguments = $argList
        $psi.WorkingDirectory = $RepoRoot
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.RedirectStandardInput = $true
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $utf8 = New-Object System.Text.UTF8Encoding($false)
        $psi.StandardOutputEncoding = $utf8
        $psi.StandardErrorEncoding = $utf8

        $proc = New-Object System.Diagnostics.Process
        $proc.StartInfo = $psi
        [void]$proc.Start()
        $script:BridgeProcess = $proc
        return $true
    } catch {
        $script:BridgeProcess = $null
        return $false
    }
}

function Stop-BridgeProcess {
    if ($null -ne $script:BridgeProcess) {
        try {
            if (-not $script:BridgeProcess.HasExited) {
                $script:BridgeProcess.StandardInput.Close()
                if (-not $script:BridgeProcess.WaitForExit(400)) {
                    $script:BridgeProcess.Kill()
                }
            }
        } catch { }
        try { $script:BridgeProcess.Dispose() } catch { }
        $script:BridgeProcess = $null
    }
}

function Invoke-BridgePoll {
    param(
        [string]$Range = "all",
        [bool]$Force = $false,
        [bool]$IncludeExtra = $false
    )
    if (-not (Ensure-BridgeProcess)) { return $null }
    $front = [T3HudWin32]::GetForegroundAppInfo()
    if ($front -match '^T3 Code[^|]*\|(?<title>.*)\|\d+$') {
        $script:LastT3Title = $Matches.title
    } elseif (-not $script:LastT3Title) {
        $t3Windows = @(Get-Process -Name 'T3 Code*' -ErrorAction SilentlyContinue |
            Where-Object { $_.MainWindowTitle })
        if ($t3Windows.Count -eq 1) { $script:LastT3Title = $t3Windows[0].MainWindowTitle }
    }
    $reqObj = [ordered]@{
        windowTitle = [string]$script:LastT3Title
        cmd = "poll"
        range = $Range
        force = $Force
        includeExtraSummaries = $IncludeExtra
    }
    $reqLine = ($reqObj | ConvertTo-Json -Compress)
    try {
        # Windows PowerShell's stdin writer can use the system code page.
        # The Node bridge expects UTF-8 JSON lines, including the window title.
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($reqLine + [char]10)
        $stdinStream = $script:BridgeProcess.StandardInput.BaseStream
        $stdinStream.Write($bytes, 0, $bytes.Length)
        $stdinStream.Flush()
        $respLine = $script:BridgeProcess.StandardOutput.ReadLine()
        if ([string]::IsNullOrWhiteSpace($respLine)) { return $null }
        return ($respLine | ConvertFrom-Json)
    } catch {
        Stop-BridgeProcess
        return $null
    }
}

# Build Floating Capsule Window (WPF)
[string]$capsuleXaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowInTaskbar="False"
        ShowActivated="False"
        SizeToContent="WidthAndHeight"
        ResizeMode="NoResize">
    <Border Margin="10" Background="Transparent">
        <Border x:Name="CapsuleBorder"
                Background="$($Theme.CapsuleBg)"
                BorderBrush="$($Theme.CapsuleBorder)"
                BorderThickness="1"
                CornerRadius="15"
                Padding="11,5,12,5"
                MinWidth="148"
                Cursor="Hand">
            <Border.Effect>
                <DropShadowEffect BlurRadius="14" ShadowDepth="2" Opacity="0.28" Color="#000000"/>
            </Border.Effect>
            <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
                <Ellipse x:Name="StatusDot" Width="8" Height="8" Fill="$($Theme.Green)" VerticalAlignment="Center"/>
                <TextBlock x:Name="CapsuleTextBlock"
                           FontFamily="Consolas, Segoe UI"
                           Foreground="$($Theme.TextPrimary)"
                           VerticalAlignment="Center"
                           Margin="7,0,0,0"
                           TextTrimming="CharacterEllipsis"/>
            </StackPanel>
        </Border>
    </Border>
</Window>
"@

$hudWindow = [Windows.Markup.XamlReader]::Parse($capsuleXaml)
$CapsuleBorder = $hudWindow.FindName("CapsuleBorder")
$StatusDot = $hudWindow.FindName("StatusDot")
$CapsuleTextBlock = $hudWindow.FindName("CapsuleTextBlock")
function Update-CapsuleFontSize {
    $size = $script:Config.capsuleFontSize
    $CapsuleTextBlock.FontSize = $size
    $CapsuleBorder.MaxWidth = 380 * $size / 12
}
Update-CapsuleFontSize

$hudWindow.Add_SourceInitialized({
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($hudWindow)
    $script:HudHandle = $helper.Handle
    [T3HudWin32]::MakeNoActivateToolWindow($script:HudHandle)
})

# Build Detail Popup Window (WPF)
[string]$popupXaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowInTaskbar="False"
        SizeToContent="WidthAndHeight"
        ResizeMode="NoResize">
    <Border Margin="12">
        <Border x:Name="PopupRoot"
                Width="424"
                Background="$($Theme.WindowBg)"
                BorderBrush="$($Theme.WindowBorder)"
                BorderThickness="1"
                CornerRadius="12"
                Padding="16">
            <Border.Effect>
                <DropShadowEffect BlurRadius="22" ShadowDepth="4" Opacity="0.32" Color="#000000"/>
            </Border.Effect>
            <StackPanel Orientation="Vertical">
                <!-- Header -->
                <Grid Margin="0,0,0,12">
                    <Grid.ColumnDefinitions>
                        <ColumnDefinition Width="Auto"/>
                        <ColumnDefinition Width="*"/>
                        <ColumnDefinition Width="Auto"/>
                    </Grid.ColumnDefinitions>
                    <Border Grid.Column="0" Width="26" Height="26" CornerRadius="13" Background="$($Theme.Accent)" VerticalAlignment="Center" Margin="0,0,10,0">
                        <TextBlock Text="&#x26A1;" FontSize="13" Foreground="White" HorizontalAlignment="Center" VerticalAlignment="Center"/>
                    </Border>
                    <StackPanel Grid.Column="1" VerticalAlignment="Center">
                        <TextBlock Text="T3 Code Token Stats" FontSize="14" FontWeight="SemiBold" Foreground="$($Theme.TextPrimary)"/>
                        <TextBlock x:Name="SubtitleText" Text="Source: statev2.sqlite" FontSize="11" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.TextSecondary)" TextTrimming="CharacterEllipsis"/>
                    </StackPanel>
                    <Button x:Name="RefreshBtn" Grid.Column="2" Content="Refresh" Padding="9,4" FontSize="11"
                            Background="$($Theme.BtnBg)" Foreground="$($Theme.TextPrimary)" BorderBrush="$($Theme.BtnBorder)" BorderThickness="1"
                            VerticalAlignment="Center" Cursor="Hand" ToolTip="Refresh stats now"/>
                </Grid>

                <!-- Active / Latest Turn Card -->
                <Border Background="$($Theme.CardBg)" BorderBrush="$($Theme.CardBorder)" BorderThickness="1" CornerRadius="11" Padding="11" Margin="0,0,0,12">
                    <StackPanel Orientation="Vertical">
                        <Grid Margin="0,0,0,8">
                            <Grid.ColumnDefinitions>
                                <ColumnDefinition Width="Auto"/>
                                <ColumnDefinition Width="*"/>
                                <ColumnDefinition Width="Auto"/>
                            </Grid.ColumnDefinitions>
                            <Border x:Name="TurnBadgeBorder" Grid.Column="0" Background="$($Theme.PillBg)" CornerRadius="9" Padding="7,2" Margin="0,0,6,0" VerticalAlignment="Center">
                                <TextBlock x:Name="TurnBadgeText" Text="Latest Turn" FontSize="10.5" FontWeight="SemiBold" Foreground="$($Theme.TextSecondary)"/>
                            </Border>
                            <TextBlock x:Name="TurnTitleText" Grid.Column="1" Text="No measured turns yet" FontSize="12" FontWeight="SemiBold" Foreground="$($Theme.TextPrimary)" VerticalAlignment="Center" TextTrimming="CharacterEllipsis"/>
                            <Border x:Name="TurnModelBorder" Grid.Column="2" Background="$($Theme.PillBg)" CornerRadius="9" Padding="6,2" Margin="6,0,0,0" MaxWidth="165" VerticalAlignment="Center">
                                <TextBlock x:Name="TurnModelText" Text="" FontSize="10.5" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.TextSecondary)" TextTrimming="CharacterEllipsis"/>
                            </Border>
                        </Grid>

                        <UniformGrid Columns="3" Margin="0,0,0,7">
                            <StackPanel Margin="0,0,6,0">
                                <TextBlock x:Name="Stat1Title" Text="Active Speed" FontSize="10.5" Foreground="$($Theme.TextSecondary)"/>
                                <TextBlock x:Name="Stat1Value" Text="&#x2014;" FontSize="13.5" FontWeight="SemiBold" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.Accent)"/>
                            </StackPanel>
                            <StackPanel Margin="0,0,6,0">
                                <TextBlock x:Name="Stat2Title" Text="E2E Speed" FontSize="10.5" Foreground="$($Theme.TextSecondary)"/>
                                <TextBlock x:Name="Stat2Value" Text="&#x2014;" FontSize="13.5" FontWeight="SemiBold" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.TextPrimary)"/>
                            </StackPanel>
                            <StackPanel>
                                <TextBlock x:Name="Stat3Title" Text="Cache Hit" FontSize="10.5" Foreground="$($Theme.TextSecondary)"/>
                                <TextBlock x:Name="Stat3Value" Text="&#x2014;" FontSize="13.5" FontWeight="SemiBold" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.Green)"/>
                            </StackPanel>
                        </UniformGrid>

                        <TextBlock x:Name="TurnMetaText" Text="Start a conversation in T3 Code to begin tracking." FontSize="10.5" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.TextSecondary)" TextTrimming="CharacterEllipsis"/>
                    </StackPanel>
                </Border>

                <!-- Summary Header & Range Selector -->
                <Grid Margin="0,0,0,8">
                    <Grid.ColumnDefinitions>
                        <ColumnDefinition Width="*"/>
                        <ColumnDefinition Width="Auto"/>
                    </Grid.ColumnDefinitions>
                    <TextBlock Grid.Column="0" Text="Summary" FontSize="12" FontWeight="SemiBold" Foreground="$($Theme.TextSecondary)" VerticalAlignment="Center"/>
                    <Border Grid.Column="1" Background="$($Theme.CardBg)" BorderBrush="$($Theme.CardBorder)" BorderThickness="1" CornerRadius="7" Padding="2">
                        <StackPanel Orientation="Horizontal">
                            <Button x:Name="RangeBtn24h" Content="24h" FontSize="11" Padding="9,3" BorderThickness="0" Background="Transparent" Foreground="$($Theme.TextSecondary)" Cursor="Hand"/>
                            <Button x:Name="RangeBtn7d" Content="7d" FontSize="11" Padding="9,3" BorderThickness="0" Background="Transparent" Foreground="$($Theme.TextSecondary)" Cursor="Hand"/>
                            <Button x:Name="RangeBtn30d" Content="30d" FontSize="11" Padding="9,3" BorderThickness="0" Background="Transparent" Foreground="$($Theme.TextSecondary)" Cursor="Hand"/>
                            <Button x:Name="RangeBtnAll" Content="All" FontSize="11" Padding="9,3" BorderThickness="0" Background="$($Theme.AccentSoft)" Foreground="$($Theme.Accent)" FontWeight="SemiBold" Cursor="Hand"/>
                        </StackPanel>
                    </Border>
                </Grid>

                <!-- 2-Column KPI Cards -->
                <Grid Margin="0,0,0,12">
                    <Grid.ColumnDefinitions>
                        <ColumnDefinition Width="*"/>
                        <ColumnDefinition Width="10"/>
                        <ColumnDefinition Width="*"/>
                    </Grid.ColumnDefinitions>

                    <!-- Left KPI -->
                    <Border Grid.Column="0" Background="$($Theme.CardBg)" BorderBrush="$($Theme.CardBorder)" BorderThickness="1" CornerRadius="11" Padding="11">
                        <StackPanel Orientation="Vertical">
                            <Grid Margin="0,0,0,6">
                                <TextBlock Text="Avg Active Speed" FontSize="11" FontWeight="Medium" Foreground="$($Theme.TextSecondary)" VerticalAlignment="Center"/>
                                <Border HorizontalAlignment="Right" Background="$($Theme.AccentSoft)" CornerRadius="8" Padding="5,1">
                                    <TextBlock Text="Active" FontSize="9.5" FontWeight="SemiBold" Foreground="$($Theme.Accent)"/>
                                </Border>
                            </Grid>
                            <StackPanel Orientation="Horizontal" Margin="0,0,0,6">
                                <TextBlock x:Name="KpiSpeedNum" Text="&#x2014;" FontSize="22" FontWeight="Bold" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.Accent)"/>
                                <TextBlock Text=" tok/s" FontSize="11" FontWeight="Medium" Foreground="$($Theme.TextSecondary)" VerticalAlignment="Bottom" Margin="2,0,0,3"/>
                            </StackPanel>
                            <TextBlock x:Name="KpiSpeedSub1" Text="Median &#x2014; &#x00B7; P90 &#x2014;" FontSize="10.5" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.TextSecondary)" TextTrimming="CharacterEllipsis"/>
                            <TextBlock x:Name="KpiSpeedSub2" Text="E2E &#x2014;" FontSize="10.5" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.TextSecondary)" Margin="0,2,0,0" TextTrimming="CharacterEllipsis"/>
                        </StackPanel>
                    </Border>

                    <!-- Right KPI -->
                    <Border Grid.Column="2" Background="$($Theme.CardBg)" BorderBrush="$($Theme.CardBorder)" BorderThickness="1" CornerRadius="11" Padding="11">
                        <StackPanel Orientation="Vertical">
                            <Grid Margin="0,0,0,6">
                                <TextBlock Text="Cache Hit Rate" FontSize="11" FontWeight="Medium" Foreground="$($Theme.TextSecondary)" VerticalAlignment="Center"/>
                                <TextBlock x:Name="KpiTurnsText" HorizontalAlignment="Right" Text="0/0 turns" FontSize="10.5" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.TextSecondary)" VerticalAlignment="Center"/>
                            </Grid>
                            <TextBlock x:Name="KpiCachePct" Text="&#x2014;" FontSize="22" FontWeight="Bold" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.Green)" Margin="0,0,0,7"/>
                            <Border x:Name="CacheTrackBorder" Height="5" CornerRadius="2.5" Background="$($Theme.TrackBg)" Margin="0,0,0,7" HorizontalAlignment="Stretch">
                                <Border x:Name="CacheFillBorder" Height="5" CornerRadius="2.5" Background="$($Theme.Green)" HorizontalAlignment="Left" Width="0"/>
                            </Border>
                            <TextBlock x:Name="KpiCacheSub" Text="Hit 0 / 0" FontSize="10.5" FontFamily="Consolas, Segoe UI" Foreground="$($Theme.TextSecondary)" TextTrimming="CharacterEllipsis"/>
                        </StackPanel>
                    </Border>
                </Grid>

                <!-- Top 4 Models -->
                <Grid Margin="0,0,0,6">
                    <TextBlock Text="Top 4 Models" FontSize="12" FontWeight="SemiBold" Foreground="$($Theme.TextSecondary)"/>
                    <TextBlock Text="Active &#x00B7; Cache" HorizontalAlignment="Right" FontSize="10.5" Foreground="$($Theme.TextTertiary)"/>
                </Grid>
                <Border Background="$($Theme.CardBg)" BorderBrush="$($Theme.CardBorder)" BorderThickness="1" CornerRadius="11" Padding="11" Margin="0,0,0,12">
                    <StackPanel x:Name="ModelsPanel" Orientation="Vertical"/>
                </Border>

                <!-- Divider -->
                <Rectangle Height="1" Fill="$($Theme.Divider)" Margin="0,0,0,10"/>

                <!-- Green Glowing Switch Toggle -->
                <CheckBox x:Name="OnlyT3CheckBox" Margin="0,0,0,10" Cursor="Hand">
                    <CheckBox.Template>
                        <ControlTemplate TargetType="CheckBox">
                            <Grid Background="Transparent">
                                <Grid.ColumnDefinitions>
                                    <ColumnDefinition Width="*"/>
                                    <ColumnDefinition Width="Auto"/>
                                </Grid.ColumnDefinitions>
                                <TextBlock Grid.Column="0"
                                           Text="Only show capsule when T3 Code is active"
                                           FontSize="11.5"
                                           Foreground="$($Theme.TextPrimary)"
                                           VerticalAlignment="Center"/>
                                <Grid Grid.Column="1" Width="34" Height="19" Margin="10,0,0,0" VerticalAlignment="Center">
                                    <Border x:Name="SwitchTrack"
                                            CornerRadius="9.5"
                                            Background="$($Theme.TrackBg)"
                                            BorderBrush="$($Theme.CardBorder)"
                                            BorderThickness="1"/>
                                    <Ellipse x:Name="SwitchThumb"
                                             Width="15" Height="15"
                                             Fill="White"
                                             HorizontalAlignment="Left"
                                             VerticalAlignment="Center"
                                             Margin="2,0,0,0">
                                        <Ellipse.Effect>
                                            <DropShadowEffect BlurRadius="3" ShadowDepth="1" Opacity="0.25" Color="#000000"/>
                                        </Ellipse.Effect>
                                    </Ellipse>
                                </Grid>
                            </Grid>
                            <ControlTemplate.Triggers>
                                <Trigger Property="IsChecked" Value="True">
                                    <Setter TargetName="SwitchTrack" Property="BorderBrush" Value="#5522C55E"/>
                                    <Setter TargetName="SwitchTrack" Property="Background">
                                        <Setter.Value>
                                            <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
                                                <GradientStop Color="#2ED173" Offset="0"/>
                                                <GradientStop Color="#1CB05E" Offset="1"/>
                                            </LinearGradientBrush>
                                        </Setter.Value>
                                    </Setter>
                                    <Setter TargetName="SwitchTrack" Property="Effect">
                                        <Setter.Value>
                                            <DropShadowEffect BlurRadius="10" ShadowDepth="0" Opacity="0.55" Color="#22C55E"/>
                                        </Setter.Value>
                                    </Setter>
                                    <Setter TargetName="SwitchThumb" Property="Margin" Value="17,0,0,0"/>
                                </Trigger>
                            </ControlTemplate.Triggers>
                        </ControlTemplate>
                    </CheckBox.Template>
                </CheckBox>

                <!-- Footer Buttons -->
                <Grid>
                    <Grid.ColumnDefinitions>
                        <ColumnDefinition Width="Auto"/>
                        <ColumnDefinition Width="8"/>
                        <ColumnDefinition Width="Auto"/>
                        <ColumnDefinition Width="*"/>
                        <ColumnDefinition Width="Auto"/>
                    </Grid.ColumnDefinitions>
                    <Button x:Name="OpenWebBtn" Grid.Column="0" Content="Open Web Dashboard" Padding="11,5" FontSize="11.5" FontWeight="SemiBold"
                            Background="$($Theme.Accent)" Foreground="White" BorderThickness="0" Cursor="Hand"/>
                    <Button x:Name="ToggleHudBtn" Grid.Column="2" Content="Hide HUD" Padding="10,5" FontSize="11.5"
                            Background="$($Theme.BtnBg)" Foreground="$($Theme.TextPrimary)" BorderBrush="$($Theme.BtnBorder)" BorderThickness="1" Cursor="Hand"/>
                    <Button x:Name="QuitBtn" Grid.Column="4" Content="Quit" Padding="10,5" FontSize="11.5"
                            Background="$($Theme.BtnBg)" Foreground="$($Theme.TextPrimary)" BorderBrush="$($Theme.BtnBorder)" BorderThickness="1" Cursor="Hand"/>
                </Grid>
            </StackPanel>
        </Border>
    </Border>
</Window>
"@

$popupWindow = [Windows.Markup.XamlReader]::Parse($popupXaml)
$SubtitleText = $popupWindow.FindName("SubtitleText")
$RefreshBtn = $popupWindow.FindName("RefreshBtn")
$TurnBadgeBorder = $popupWindow.FindName("TurnBadgeBorder")
$TurnBadgeText = $popupWindow.FindName("TurnBadgeText")
$TurnTitleText = $popupWindow.FindName("TurnTitleText")
$TurnModelBorder = $popupWindow.FindName("TurnModelBorder")
$TurnModelText = $popupWindow.FindName("TurnModelText")
$Stat1Title = $popupWindow.FindName("Stat1Title")
$Stat1Value = $popupWindow.FindName("Stat1Value")
$Stat2Title = $popupWindow.FindName("Stat2Title")
$Stat2Value = $popupWindow.FindName("Stat2Value")
$Stat3Title = $popupWindow.FindName("Stat3Title")
$Stat3Value = $popupWindow.FindName("Stat3Value")
$TurnMetaText = $popupWindow.FindName("TurnMetaText")
$RangeBtn24h = $popupWindow.FindName("RangeBtn24h")
$RangeBtn7d = $popupWindow.FindName("RangeBtn7d")
$RangeBtn30d = $popupWindow.FindName("RangeBtn30d")
$RangeBtnAll = $popupWindow.FindName("RangeBtnAll")
$KpiSpeedNum = $popupWindow.FindName("KpiSpeedNum")
$KpiSpeedSub1 = $popupWindow.FindName("KpiSpeedSub1")
$KpiSpeedSub2 = $popupWindow.FindName("KpiSpeedSub2")
$KpiTurnsText = $popupWindow.FindName("KpiTurnsText")
$KpiCachePct = $popupWindow.FindName("KpiCachePct")
$CacheTrackBorder = $popupWindow.FindName("CacheTrackBorder")
$CacheFillBorder = $popupWindow.FindName("CacheFillBorder")
$KpiCacheSub = $popupWindow.FindName("KpiCacheSub")
$ModelsPanel = $popupWindow.FindName("ModelsPanel")
$OnlyT3CheckBox = $popupWindow.FindName("OnlyT3CheckBox")
$OpenWebBtn = $popupWindow.FindName("OpenWebBtn")
$ToggleHudBtn = $popupWindow.FindName("ToggleHudBtn")
$QuitBtn = $popupWindow.FindName("QuitBtn")

$script:CachedPayload = $null
$script:LastPopupClosedAt = [datetime]::MinValue

# System Tray NotifyIcon
$trayIcon = New-Object System.Windows.Forms.NotifyIcon
$trayIcon.Icon = [T3HudWin32]::CreateBoltTrayIcon()
$trayIcon.Text = "T3 Code Token Stats HUD"
$trayIcon.Visible = $true

function Add-CapsuleRun {
    param([string]$text, [string]$hexColor, [bool]$bold = $false)
    $run = New-Object System.Windows.Documents.Run($text)
    $run.Foreground = (Brush-FromHex $hexColor)
    if ($bold) {
        $run.FontWeight = [System.Windows.FontWeights]::SemiBold
    } else {
        $run.FontWeight = [System.Windows.FontWeights]::Medium
    }
    [void]$CapsuleTextBlock.Inlines.Add($run)
}

function Set-CapsuleSpeedAndCache {
    param([string]$prefix, $speed, $cacheRate)
    $CapsuleTextBlock.Inlines.Clear()
    if (-not [string]::IsNullOrWhiteSpace($prefix)) {
        Add-CapsuleRun ($prefix + " ") $Theme.TextSecondary $false
    }
    Add-CapsuleRun ($CH_BOLT + " ") $Theme.Accent $false
    Add-CapsuleRun (Fmt-SpeedShort $speed) $Theme.TextPrimary $true
    Add-CapsuleRun " tok/s" $Theme.TextSecondary $false
    Add-CapsuleRun ("  " + $CH_DOT + "  ") $Theme.TextTertiary $false
    Add-CapsuleRun "Cache " $Theme.TextSecondary $false
    Add-CapsuleRun (Fmt-Pct $cacheRate) (Cache-ColorHex $cacheRate) $true
}

function Set-CapsuleRunning {
    param($label, $speed, $cacheRate, $ctxPct)
    Set-CapsuleSpeedAndCache $label $speed $cacheRate
    if ($null -ne $ctxPct) {
        Add-CapsuleRun ("  " + $CH_DOT + "  ") $Theme.TextTertiary $false
        Add-CapsuleRun ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0}%", [double]$ctxPct)) $Theme.TextPrimary $true
        Add-CapsuleRun " ctx" $Theme.TextSecondary $false
    }
}

function Clamp-OriginToScreen {
    param([double]$x, [double]$y, [double]$w, [double]$h)
    $vLeft = [System.Windows.SystemParameters]::VirtualScreenLeft
    $vTop = [System.Windows.SystemParameters]::VirtualScreenTop
    $vWidth = [System.Windows.SystemParameters]::VirtualScreenWidth
    $vHeight = [System.Windows.SystemParameters]::VirtualScreenHeight
    $maxX = $vLeft + $vWidth - [math]::Max($w, 160) - 6
    $maxY = $vTop + $vHeight - [math]::Max($h, 40) - 6
    $cx = [math]::Min([math]::Max($x, $vLeft + 6), $maxX)
    $cy = [math]::Min([math]::Max($y, $vTop + 6), $maxY)
    return @($cx, $cy)
}

function Reset-HudPosition {
    $script:Config.hasCustomOrigin = $false
    $wa = [System.Windows.SystemParameters]::WorkArea
    $hudWindow.UpdateLayout()
    $w = $hudWindow.ActualWidth
    if ($w -le 0) { $w = 240 }
    $h = $hudWindow.ActualHeight
    if ($h -le 0) { $h = 50 }
    $hudWindow.Left = $wa.Right - $w - 22
    $hudWindow.Top = $wa.Bottom - $h - 24
    Save-HudConfig
}

function Restore-HudPosition {
    if ($script:Config.hasCustomOrigin) {
        $hudWindow.UpdateLayout()
        $w = $hudWindow.ActualWidth
        $h = $hudWindow.ActualHeight
        $clamped = Clamp-OriginToScreen $script:Config.originX $script:Config.originY $w $h
        $hudWindow.Left = $clamped[0]
        $hudWindow.Top = $clamped[1]
    } else {
        Reset-HudPosition
    }
}

function Test-T3CodeForeground {
    $info = [T3HudWin32]::GetForegroundAppInfo()
    $parts = $info.Split("|")
    $proc = ""
    $title = ""
    if ($parts.Length -ge 1) { $proc = $parts[0].ToLowerInvariant() }
    if ($parts.Length -ge 2) { $title = $parts[1].ToLowerInvariant() }
    if ($proc -like "*t3*" -or $title -like "*t3 code*" -or $title -like "*t3code*") {
        return $true
    }
    return $false
}

function Update-HudVisibility {
    $shouldShow = $script:Config.hudVisible -and ((-not $script:Config.onlyWhenT3Front) -or $popupWindow.IsVisible -or (Test-T3CodeForeground))
    if ($shouldShow) {
        if (-not $hudWindow.IsVisible) {
            $hudWindow.Show()
        }
    } else {
        if ($hudWindow.IsVisible) {
            $hudWindow.Hide()
        }
    }
    if ($script:Config.hudVisible) {
        $ToggleHudBtn.Content = "Hide HUD"
    } else {
        $ToggleHudBtn.Content = "Show HUD"
    }
}

function Update-RangeButtons {
    $map = @{
        "24h" = $RangeBtn24h
        "7d" = $RangeBtn7d
        "30d" = $RangeBtn30d
        "all" = $RangeBtnAll
    }
    foreach ($key in $map.Keys) {
        $btn = $map[$key]
        if ($key -eq $script:Config.selectedRange) {
            $btn.Background = (Brush-FromHex $Theme.AccentSoft)
            $btn.Foreground = (Brush-FromHex $Theme.Accent)
            $btn.FontWeight = [System.Windows.FontWeights]::SemiBold
        } else {
            $btn.Background = [System.Windows.Media.Brushes]::Transparent
            $btn.Foreground = (Brush-FromHex $Theme.TextSecondary)
            $btn.FontWeight = [System.Windows.FontWeights]::Normal
        }
    }
}

function Sync-PopupUI {
    param($payload)
    if ($null -eq $payload) { return }

    Update-RangeButtons
    $OnlyT3CheckBox.IsChecked = [bool]$script:Config.onlyWhenT3Front

    $nowStr = [datetime]::Now.ToString("HH:mm:ss")
    if (-not $payload.dbExists) {
        $SubtitleText.Text = "statev2.sqlite not found"
        $SubtitleText.Foreground = (Brush-FromHex $Theme.Red)
    } else {
        $SubtitleText.Text = "Source: statev2.sqlite " + $CH_DOT + " Updated " + $nowStr
        $SubtitleText.Foreground = (Brush-FromHex $Theme.TextSecondary)
    }

    # Live vs Latest Turn
    $live = $null
    if ($null -ne $payload.liveRuns -and $payload.liveRuns.Count -gt 0) {
        $live = $payload.liveRuns[$payload.liveRuns.Count - 1]
    }
    if ($null -ne $live) {
        $TurnBadgeBorder.Background = (Brush-FromHex $Theme.AccentSoft)
        $TurnBadgeText.Foreground = (Brush-FromHex $Theme.Accent)
        $TurnBadgeText.Text = "Live"
        $TurnTitleText.Text = [string]$live.threadTitle
        $TurnModelBorder.Visibility = [System.Windows.Visibility]::Visible
        $TurnModelText.Text = [string]$live.model

        $Stat1Title.Text = "Elapsed"
        $Stat1Value.Text = Fmt-Sec $live.elapsedSeconds
        $Stat1Value.Foreground = (Brush-FromHex $Theme.Accent)

        $Stat2Title.Text = "Cache Hit"
        $Stat2Value.Text = Fmt-Pct $live.cacheHitRate
        $Stat2Value.Foreground = (Brush-FromHex (Cache-ColorHex $live.cacheHitRate))

        if ($null -ne $live.contextMaxTokens -and [double]$live.contextMaxTokens -gt 0) {
            $pct = [math]::Min(100.0, ([double]$live.contextUsedTokens / [double]$live.contextMaxTokens) * 100.0)
            $Stat3Title.Text = "Context"
            $Stat3Value.Text = ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.0}%", $pct))
            $Stat3Value.Foreground = (Brush-FromHex $Theme.TextPrimary)
            $TurnMetaText.Text = ("Provider: {0} {1} Context {2} / {3}" -f $live.provider, $CH_DOT, (Fmt-Compact $live.contextUsedTokens), (Fmt-Compact $live.contextMaxTokens))
        } else {
            $Stat3Title.Text = "Output"
            $Stat3Value.Text = ((Fmt-Compact $live.outputTokens) + " tok")
            $Stat3Value.Foreground = (Brush-FromHex $Theme.TextPrimary)
            $TurnMetaText.Text = ("Provider: {0} {1} Cached {2} / {3}" -f $live.provider, $CH_DOT, (Fmt-Compact $live.cachedInputTokens), (Fmt-Compact $live.inputTokens))
        }
    } elseif ($null -ne $payload.latestTurn) {
        $lt = $payload.latestTurn
        $TurnBadgeBorder.Background = (Brush-FromHex $Theme.PillBg)
        $TurnBadgeText.Foreground = (Brush-FromHex $Theme.TextSecondary)
        $TurnBadgeText.Text = "Latest Turn"
        $TurnTitleText.Text = [string]$lt.threadTitle
        $TurnModelBorder.Visibility = [System.Windows.Visibility]::Visible
        $TurnModelText.Text = [string]$lt.model

        $Stat1Title.Text = "Active Speed"
        $Stat1Value.Text = Fmt-Speed $lt.activeTokPerSec
        $Stat1Value.Foreground = (Brush-FromHex $Theme.Accent)

        $Stat2Title.Text = "E2E Speed"
        $Stat2Value.Text = Fmt-Speed $lt.e2eTokPerSec
        $Stat2Value.Foreground = (Brush-FromHex $Theme.TextPrimary)

        $Stat3Title.Text = "Cache Hit"
        $Stat3Value.Text = Fmt-Pct $lt.cacheHitRate
        $Stat3Value.Foreground = (Brush-FromHex (Cache-ColorHex $lt.cacheHitRate))

        $TurnMetaText.Text = ("Active {0} {1} Wait {2} {1} Out {3} {1} Hit {4}/{5}" -f (Fmt-Sec $lt.activeSeconds), $CH_DOT, (Fmt-Sec $lt.waitSeconds), (Fmt-Compact $lt.outputTokens), (Fmt-Compact $lt.cachedInputTokens), (Fmt-Compact $lt.inputTokens))
    } else {
        $TurnBadgeBorder.Background = (Brush-FromHex $Theme.PillBg)
        $TurnBadgeText.Foreground = (Brush-FromHex $Theme.TextSecondary)
        $TurnBadgeText.Text = "Latest Turn"
        $TurnTitleText.Text = "No measured turns yet"
        $TurnModelBorder.Visibility = [System.Windows.Visibility]::Collapsed
        $Stat1Title.Text = "Active Speed"; $Stat1Value.Text = $CH_DASH
        $Stat2Title.Text = "E2E Speed"; $Stat2Value.Text = $CH_DASH
        $Stat3Title.Text = "Cache Hit"; $Stat3Value.Text = $CH_DASH
        $TurnMetaText.Text = "Start a conversation in T3 Code to begin tracking."
    }

    # KPI Summary
    $s = $payload.summary
    $KpiSpeedNum.Text = Fmt-SpeedShort $s.weightedActiveTokPerSec
    $KpiSpeedSub1.Text = ("Median {0} {1} P90 {2} tok/s" -f (Fmt-SpeedShort $s.medianActiveTokPerSec), $CH_DOT, (Fmt-SpeedShort $s.p90ActiveTokPerSec))
    $KpiSpeedSub2.Text = ("E2E {0}" -f (Fmt-Speed $s.weightedE2eTokPerSec))

    $KpiTurnsText.Text = ("{0}/{1} turns" -f $s.measuredTurns, $s.totalTurns)
    $KpiCachePct.Text = Fmt-Pct $s.weightedCacheHitRate
    $KpiCachePct.Foreground = (Brush-FromHex (Cache-ColorHex $s.weightedCacheHitRate))
    $KpiCacheSub.Text = ("Hit {0} / {1}" -f (Fmt-Compact $s.cachedInputTokens), (Fmt-Compact $s.totalInputTokens))

    $trackWidth = $CacheTrackBorder.ActualWidth
    if ($trackWidth -le 10) { $trackWidth = 170 }
    if ($null -eq $s.weightedCacheHitRate) {
        $CacheFillBorder.Width = 0
    } else {
        $frac = [math]::Max(0.0, [math]::Min(1.0, [double]$s.weightedCacheHitRate))
        $CacheFillBorder.Width = [math]::Max(4.0, $trackWidth * $frac)
        $CacheFillBorder.Background = (Brush-FromHex (Cache-ColorHex $s.weightedCacheHitRate))
    }

    # Top 4 Models
    $ModelsPanel.Children.Clear()
    $models = @()
    if ($null -ne $payload.byModel) {
        $models = @($payload.byModel | Select-Object -First 4)
    }
    if ($models.Count -eq 0) {
        $emptyTb = New-Object System.Windows.Controls.TextBlock
        $emptyTb.Text = "No model stats yet"
        $emptyTb.FontSize = 11.5
        $emptyTb.Foreground = (Brush-FromHex $Theme.TextSecondary)
        $emptyTb.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
        $emptyTb.Margin = New-Object System.Windows.Thickness(0, 4, 0, 4)
        [void]$ModelsPanel.Children.Add($emptyTb)
    } else {
        for ($i = 0; $i -lt $models.Count; $i++) {
            $m = $models[$i]
            if ($i -gt 0) {
                $sep = New-Object System.Windows.Shapes.Rectangle
                $sep.Height = 1
                $sep.Fill = (Brush-FromHex $Theme.Divider)
                $sep.Margin = New-Object System.Windows.Thickness(0, 6, 0, 6)
                [void]$ModelsPanel.Children.Add($sep)
            }

            $rowGrid = New-Object System.Windows.Controls.Grid
            $c0 = New-Object System.Windows.Controls.ColumnDefinition
            $c0.Width = New-Object System.Windows.GridLength(1, [System.Windows.GridUnitType]::Star)
            $c1 = New-Object System.Windows.Controls.ColumnDefinition
            $c1.Width = [System.Windows.GridLength]::Auto
            [void]$rowGrid.ColumnDefinitions.Add($c0)
            [void]$rowGrid.ColumnDefinitions.Add($c1)

            $leftStack = New-Object System.Windows.Controls.StackPanel
            [System.Windows.Controls.Grid]::SetColumn($leftStack, 0)
            $leftStack.Margin = New-Object System.Windows.Thickness(0, 0, 8, 0)

            $mName = New-Object System.Windows.Controls.TextBlock
            $mName.Text = [string]$m.model
            $mName.FontSize = 12
            $mName.FontWeight = [System.Windows.FontWeights]::SemiBold
            $mName.Foreground = (Brush-FromHex $Theme.TextPrimary)
            $mName.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
            [void]$leftStack.Children.Add($mName)

            $mSub = New-Object System.Windows.Controls.TextBlock
            $mSub.Text = ("{0} {1} Out {2} {1} {3}/{4} turns" -f $m.provider, $CH_DOT, (Fmt-Compact $m.totalOutputTokens), $m.measuredTurns, $m.totalTurns)
            $mSub.FontSize = 10.5
            $mSub.FontFamily = New-Object System.Windows.Media.FontFamily("Consolas, Segoe UI")
            $mSub.Foreground = (Brush-FromHex $Theme.TextSecondary)
            $mSub.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
            [void]$leftStack.Children.Add($mSub)

            $rightStack = New-Object System.Windows.Controls.StackPanel
            $rightStack.Orientation = [System.Windows.Controls.Orientation]::Horizontal
            $rightStack.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
            [System.Windows.Controls.Grid]::SetColumn($rightStack, 1)

            $spdTb = New-Object System.Windows.Controls.TextBlock
            $spdTb.Text = Fmt-Speed $m.weightedActiveTokPerSec
            $spdTb.FontSize = 12
            $spdTb.FontWeight = [System.Windows.FontWeights]::SemiBold
            $spdTb.FontFamily = New-Object System.Windows.Media.FontFamily("Consolas, Segoe UI")
            $spdTb.Foreground = (Brush-FromHex $Theme.Accent)
            $spdTb.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
            $spdTb.Margin = New-Object System.Windows.Thickness(0, 0, 6, 0)
            [void]$rightStack.Children.Add($spdTb)

            $pctBadge = New-Object System.Windows.Controls.Border
            $pctBadge.CornerRadius = New-Object System.Windows.CornerRadius(6)
            $pctBadge.Padding = New-Object System.Windows.Thickness(6, 2, 6, 2)
            $pctBadge.MinWidth = 48
            $pctBadge.Background = (Brush-FromHex (Cache-SoftHex $m.weightedCacheHitRate))

            $pctTb = New-Object System.Windows.Controls.TextBlock
            $pctTb.Text = Fmt-Pct $m.weightedCacheHitRate
            $pctTb.FontSize = 11
            $pctTb.FontWeight = [System.Windows.FontWeights]::SemiBold
            $pctTb.FontFamily = New-Object System.Windows.Media.FontFamily("Consolas, Segoe UI")
            $pctTb.Foreground = (Brush-FromHex (Cache-ColorHex $m.weightedCacheHitRate))
            $pctTb.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
            $pctBadge.Child = $pctTb
            [void]$rightStack.Children.Add($pctBadge)

            [void]$rowGrid.Children.Add($leftStack)
            [void]$rowGrid.Children.Add($rightStack)
            [void]$ModelsPanel.Children.Add($rowGrid)
        }
    }
}

function Refresh-Stats {
    param([bool]$Force = $false)
    $needExtra = ($script:Config.displayMode -eq "summary24h" -or $script:Config.displayMode -eq "summaryAll")
    $res = Invoke-BridgePoll -Range $script:Config.selectedRange -Force $Force -IncludeExtra $needExtra
    if ($null -eq $res) { return }
    if (-not $res.changed -and $null -ne $script:CachedPayload) {
        return
    }
    if ($null -ne $res.payload) {
        $script:CachedPayload = $res.payload
    }
    $payload = $script:CachedPayload
    if ($null -eq $payload) { return }

    $tooltip = "T3 Code Token Stats"
    $live = $null
    if ($null -ne $payload.liveRuns -and $payload.liveRuns.Count -gt 0) {
        $live = $payload.liveRuns[$payload.liveRuns.Count - 1]
    }

    if (-not $payload.dbExists) {
        $StatusDot.Fill = (Brush-FromHex $Theme.TextTertiary)
        $CapsuleTextBlock.Inlines.Clear()
        Add-CapsuleRun "T3 DB not found" $Theme.TextSecondary $false
        $tooltip = ("Not found: {0}" -f $payload.dbPath)
    } elseif ($null -ne $live -and $script:Config.displayMode -eq "latestTurn") {
        $StatusDot.Fill = (Brush-FromHex $Theme.Accent)
        $ctxPct = $null
        if ($null -ne $live.contextMaxTokens -and [double]$live.contextMaxTokens -gt 0) {
            $ctxPct = [math]::Min(100.0, ([double]$live.contextUsedTokens / [double]$live.contextMaxTokens) * 100.0)
        }
        $speed = $live.liveActiveTokPerSec
        $label = "Live"
        $tooltip = ("Live turn: {0} ({1}/{2})" -f $live.threadTitle, $live.provider, $live.model)
        if ($null -eq $speed -and $payload.latestTurn.isSpeedMeasured) {
            $label = "Last"
            $speed = $payload.latestTurn.activeTokPerSec
            $tooltip = ("Last measured speed: {0} ({1}). Cache and context: {2} (live)." -f $payload.latestTurn.threadTitle, $payload.latestTurn.model, $live.threadTitle)
        }
        Set-CapsuleRunning $label $speed $live.cacheHitRate $ctxPct
    } else {
        $StatusDot.Fill = (Brush-FromHex $Theme.Green)
        switch ($script:Config.displayMode) {
            "activeThread" {
                if ($null -ne $payload.activeThread) {
                    $th = $payload.activeThread
                    Set-CapsuleSpeedAndCache "Thread" $th.weightedActiveTokPerSec $th.weightedCacheHitRate
                    $tooltip = ("Active thread: {0} ({1}/{2} turns)" -f $th.threadTitle, $th.measuredTurns, $th.totalTurns)
                } else {
                    Set-CapsuleSpeedAndCache "" $null $null
                    $tooltip = "No active thread stats yet"
                }
            }
            "summary24h" {
                $s24 = $payload.summary24h
                if ($null -eq $s24) { $s24 = $payload.summary }
                Set-CapsuleSpeedAndCache "24h" $s24.weightedActiveTokPerSec $s24.weightedCacheHitRate
                $tooltip = ("Last 24h ({0}/{1} turns)" -f $s24.measuredTurns, $s24.totalTurns)
            }
            "summaryAll" {
                $sAll = $payload.summaryAll
                if ($null -eq $sAll) { $sAll = $payload.summary }
                Set-CapsuleSpeedAndCache "All" $sAll.weightedActiveTokPerSec $sAll.weightedCacheHitRate
                $tooltip = ("All time ({0}/{1} turns)" -f $sAll.measuredTurns, $sAll.totalTurns)
            }
            default {
                if ($null -ne $payload.latestTurn) {
                    $lt = $payload.latestTurn
                    $ctxPct = $null
                    $ctxTurn = $payload.windowTurn
                    if ($ctxTurn.maxTokens -gt 0) {
                        $ctxPct = [math]::Min(100.0, 100.0 * $ctxTurn.usedTokens / $ctxTurn.maxTokens)
                    }
                    Set-CapsuleRunning "Last" $lt.activeTokPerSec $lt.cacheHitRate $ctxPct
                    $tooltip = ("Latest turn: {0} ({1}) | E2E {2}" -f $lt.threadTitle, $lt.model, (Fmt-Speed $lt.e2eTokPerSec))
                } else {
                    Set-CapsuleSpeedAndCache "" $null $null
                    $tooltip = "No measured turns yet"
                }
            }
        }
    }

    $CapsuleBorder.ToolTip = $tooltip
    if ($null -ne $live) {
        $trayText = -join $CapsuleTextBlock.Inlines.Text
    } elseif ($null -ne $payload.latestTurn) {
        $trayText = ("T3: {0} tok/s | Cache {1}" -f (Fmt-SpeedShort $payload.latestTurn.activeTokPerSec), (Fmt-PctShort $payload.latestTurn.cacheHitRate))
    } else {
        $trayText = "T3 Code Token Stats HUD"
    }
    if ($trayText.Length -gt 63) { $trayText = $trayText.Substring(0, 63) }
    $trayIcon.Text = $trayText

    if ($popupWindow.IsVisible) {
        Sync-PopupUI $payload
    }
}

function Show-DetailPopup {
    param([bool]$FromTray = $false)
    if ($popupWindow.IsVisible) {
        $popupWindow.Hide()
        return
    }
    if (([datetime]::UtcNow - $script:LastPopupClosedAt).TotalMilliseconds -lt 220) {
        return
    }
    if ($null -eq $script:CachedPayload) {
        Refresh-Stats -Force $true
    }
    if ($null -ne $script:CachedPayload) {
        Sync-PopupUI $script:CachedPayload
    }
    $popupWindow.UpdateLayout()
    $pw = $popupWindow.ActualWidth
    if ($pw -le 0) { $pw = 448 }
    $ph = $popupWindow.ActualHeight
    if ($ph -le 0) { $ph = 500 }

    $wa = [System.Windows.SystemParameters]::WorkArea
    if ($FromTray -or -not $hudWindow.IsVisible) {
        $tx = $wa.Right - $pw - 8
        $ty = $wa.Bottom - $ph - 8
    } else {
        $tx = $hudWindow.Left
        $ty = $hudWindow.Top - $ph + 8
        if ($ty -lt $wa.Top) {
            $ty = $hudWindow.Top + $hudWindow.ActualHeight - 8
        }
    }
    $clamped = Clamp-OriginToScreen $tx $ty $pw $ph
    $popupWindow.Left = $clamped[0]
    $popupWindow.Top = $clamped[1]
    $popupWindow.Show()
    $popupWindow.Activate()
    if ($null -ne $script:CachedPayload) {
        Sync-PopupUI $script:CachedPayload
    }
}

function Open-WebDashboard {
    $dashboardUrl = "http://127.0.0.1:4318"
    $healthUrl = "http://127.0.0.1:4318/api/health"
    $isUp = $false
    try {
        $req = [System.Net.WebRequest]::Create($healthUrl)
        $req.Timeout = 700
        $resp = $req.GetResponse()
        $resp.Close()
        $isUp = $true
    } catch { }

    if (-not $isUp -and (Test-Path -LiteralPath $ServerScript)) {
        try {
            $psi = New-Object System.Diagnostics.ProcessStartInfo
            $psi.FileName = $ResolvedNode
            $argList = "`"$ServerScript`""
            if (-not [string]::IsNullOrWhiteSpace($DataDir)) {
                $argList = $argList + " --data-dir `"$DataDir`""
            }
            $psi.Arguments = $argList
            $psi.WorkingDirectory = $RepoRoot
            $psi.UseShellExecute = $false
            $psi.CreateNoWindow = $true
            [void][System.Diagnostics.Process]::Start($psi)
            Start-Sleep -Milliseconds 650
        } catch { }
    }
    Start-Process $dashboardUrl
}

function Shutdown-App {
    try { $pollTimer.Stop() } catch { }
    try { $focusTimer.Stop() } catch { }
    try { $trayIcon.Visible = $false; $trayIcon.Dispose() } catch { }
    Stop-BridgeProcess
    try { $popupWindow.Close() } catch { }
    try { $hudWindow.Close() } catch { }
    try { [System.Windows.Application]::Current.Shutdown() } catch { }
}

# Build Context Menu (shared by capsule right-click and tray right-click)
$ctxMenu = New-Object System.Windows.Forms.ContextMenuStrip
$miToggleHud = New-Object System.Windows.Forms.ToolStripMenuItem("Hide Floating Capsule")
$miOnlyT3 = New-Object System.Windows.Forms.ToolStripMenuItem("Only Show When T3 Code Is Active")
$miOnlyT3.CheckOnClick = $false
$miModeParent = New-Object System.Windows.Forms.ToolStripMenuItem("Capsule Display Mode")
$miModeLatest = New-Object System.Windows.Forms.ToolStripMenuItem("Latest Turn")
$miModeThread = New-Object System.Windows.Forms.ToolStripMenuItem("Active Thread")
$miMode24h = New-Object System.Windows.Forms.ToolStripMenuItem("Last 24h")
$miModeAll = New-Object System.Windows.Forms.ToolStripMenuItem("All Time")
[void]$miModeParent.DropDownItems.AddRange(@($miModeLatest, $miModeThread, $miMode24h, $miModeAll))
$miFontSize = New-Object System.Windows.Forms.ToolStripMenuItem("Capsule Font Size")
foreach ($size in $CapsuleFontSizes) {
    $item = $miFontSize.DropDownItems.Add([string]$size)
    $item.Tag = $size
    $item.Add_Click({
        param($sender, $e)
        $script:Config.capsuleFontSize = $sender.Tag
        Update-CapsuleFontSize
        Restore-HudPosition
        Save-HudConfig
    })
}
$miResetPos = New-Object System.Windows.Forms.ToolStripMenuItem("Reset Capsule Position")
$miRefresh = New-Object System.Windows.Forms.ToolStripMenuItem("Refresh Now")
$miOpenWeb = New-Object System.Windows.Forms.ToolStripMenuItem("Open Web Dashboard")
$miQuit = New-Object System.Windows.Forms.ToolStripMenuItem("Quit T3 Token HUD")

[void]$ctxMenu.Items.AddRange(@(
    $miToggleHud,
    $miOnlyT3,
    $miModeParent,
    $miFontSize,
    (New-Object System.Windows.Forms.ToolStripSeparator),
    $miResetPos,
    $miRefresh,
    $miOpenWeb,
    (New-Object System.Windows.Forms.ToolStripSeparator),
    $miQuit
))

function Sync-MenuChecks {
    if ($script:Config.hudVisible) {
        $miToggleHud.Text = "Hide Floating Capsule"
    } else {
        $miToggleHud.Text = "Show Floating Capsule"
    }
    $miOnlyT3.Checked = [bool]$script:Config.onlyWhenT3Front
    foreach ($item in $miFontSize.DropDownItems) {
        $item.Checked = ($item.Tag -eq $script:Config.capsuleFontSize)
    }
    $miModeLatest.Checked = ($script:Config.displayMode -eq "latestTurn")
    $miModeThread.Checked = ($script:Config.displayMode -eq "activeThread")
    $miMode24h.Checked = ($script:Config.displayMode -eq "summary24h")
    $miModeAll.Checked = ($script:Config.displayMode -eq "summaryAll")
}

$ctxMenu.Add_Opening({ Sync-MenuChecks })

$miToggleHud.Add_Click({
    $script:Config.hudVisible = -not $script:Config.hudVisible
    Save-HudConfig
    Update-HudVisibility
})

$miOnlyT3.Add_Click({
    $script:Config.onlyWhenT3Front = -not $script:Config.onlyWhenT3Front
    Save-HudConfig
    Update-HudVisibility
    if ($popupWindow.IsVisible -and $null -ne $script:CachedPayload) {
        Sync-PopupUI $script:CachedPayload
    }
})

$miModeLatest.Add_Click({ $script:Config.displayMode = "latestTurn"; Save-HudConfig; Refresh-Stats -Force $true })
$miModeThread.Add_Click({ $script:Config.displayMode = "activeThread"; Save-HudConfig; Refresh-Stats -Force $true })
$miMode24h.Add_Click({ $script:Config.displayMode = "summary24h"; Save-HudConfig; Refresh-Stats -Force $true })
$miModeAll.Add_Click({ $script:Config.displayMode = "summaryAll"; Save-HudConfig; Refresh-Stats -Force $true })
$miResetPos.Add_Click({ Reset-HudPosition })
$miRefresh.Add_Click({ Refresh-Stats -Force $true })
$miOpenWeb.Add_Click({ Open-WebDashboard })
$miQuit.Add_Click({ Shutdown-App })

$trayIcon.ContextMenuStrip = $ctxMenu
$trayIcon.Add_MouseUp({
    param($s, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
        Show-DetailPopup -FromTray $true
    }
})

# Capsule mouse drag vs click vs right-click
$script:DragActive = $false
$script:DidDragMove = $false
$script:DragStartScreen = New-Object System.Drawing.Point(0, 0)

$CapsuleBorder.Add_MouseLeftButtonDown({
    param($s, $e)
    $script:DragActive = $true
    $script:DidDragMove = $false
    $script:DragStartScreen = [System.Windows.Forms.Control]::MousePosition
    # Track the borderless window and cursor in the same screen coordinates.
    $script:DragWindowOrigin = $hudWindow.PointToScreen([System.Windows.Point]::new(0, 0))
    [void]$CapsuleBorder.CaptureMouse()
    $e.Handled = $true
})

$CapsuleBorder.Add_MouseMove({
    param($s, $e)
    if (-not $script:DragActive) { return }
    $cur = [System.Windows.Forms.Control]::MousePosition
    $dx = $cur.X - $script:DragStartScreen.X
    $dy = $cur.Y - $script:DragStartScreen.Y
    if (-not $script:DidDragMove -and ([math]::Sqrt($dx * $dx + $dy * $dy) -ge 4.0)) {
        $script:DidDragMove = $true
    }
    if ($script:DidDragMove) {
        [T3HudWin32]::MoveWithoutActivating($script:HudHandle,
            ($script:DragWindowOrigin.X + $dx), ($script:DragWindowOrigin.Y + $dy))
    }
})

$CapsuleBorder.Add_MouseLeftButtonUp({
    param($s, $e)
    if (-not $script:DragActive) { return }
    $script:DragActive = $false
    $CapsuleBorder.ReleaseMouseCapture()
    if ($script:DidDragMove) {
        $clamped = Clamp-OriginToScreen $hudWindow.Left $hudWindow.Top $hudWindow.ActualWidth $hudWindow.ActualHeight
        $hudWindow.Left = $clamped[0]
        $hudWindow.Top = $clamped[1]
        $script:Config.originX = $hudWindow.Left
        $script:Config.originY = $hudWindow.Top
        $script:Config.hasCustomOrigin = $true
        Save-HudConfig
    } else {
        Show-DetailPopup -FromTray $false
    }
    $e.Handled = $true
})

$CapsuleBorder.Add_MouseRightButtonUp({
    param($s, $e)
    Sync-MenuChecks
    $pt = [System.Windows.Forms.Control]::MousePosition
    $ctxMenu.Show($pt)
    $e.Handled = $true
})

# Popup events
$popupWindow.Add_Deactivated({
    $script:LastPopupClosedAt = [datetime]::UtcNow
    $popupWindow.Hide()
    Update-HudVisibility
})

$RefreshBtn.Add_Click({ Refresh-Stats -Force $true })
$RangeBtn24h.Add_Click({ $script:Config.selectedRange = "24h"; Save-HudConfig; Refresh-Stats -Force $true })
$RangeBtn7d.Add_Click({ $script:Config.selectedRange = "7d"; Save-HudConfig; Refresh-Stats -Force $true })
$RangeBtn30d.Add_Click({ $script:Config.selectedRange = "30d"; Save-HudConfig; Refresh-Stats -Force $true })
$RangeBtnAll.Add_Click({ $script:Config.selectedRange = "all"; Save-HudConfig; Refresh-Stats -Force $true })

$OnlyT3CheckBox.Add_Click({
    $script:Config.onlyWhenT3Front = [bool]$OnlyT3CheckBox.IsChecked
    Save-HudConfig
    Update-HudVisibility
})

$OpenWebBtn.Add_Click({ Open-WebDashboard })
$ToggleHudBtn.Add_Click({
    $script:Config.hudVisible = -not $script:Config.hudVisible
    Save-HudConfig
    Update-HudVisibility
})
$QuitBtn.Add_Click({ Shutdown-App })

# Polling and foreground timers
$pollTimer = New-Object System.Windows.Threading.DispatcherTimer
$pollTimer.Interval = [TimeSpan]::FromMilliseconds(1500)
$pollTimer.Add_Tick({ Refresh-Stats -Force $false })

$focusTimer = New-Object System.Windows.Threading.DispatcherTimer
$focusTimer.Interval = [TimeSpan]::FromMilliseconds(400)
$focusTimer.Add_Tick({
    if ($script:Config.onlyWhenT3Front -and $script:Config.hudVisible) {
        Update-HudVisibility
    }
})

$app = New-Object System.Windows.Application
$app.ShutdownMode = [System.Windows.ShutdownMode]::OnExplicitShutdown
$app.Add_Exit({
    Stop-BridgeProcess
    try { $trayIcon.Visible = $false; $trayIcon.Dispose() } catch { }
    try { $script:AppMutex.ReleaseMutex(); $script:AppMutex.Dispose() } catch { }
})

Refresh-Stats -Force $true
Restore-HudPosition
Update-HudVisibility
$pollTimer.Start()
$focusTimer.Start()

[void]$app.Run()
