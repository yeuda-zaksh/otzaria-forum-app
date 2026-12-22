# בניית פורום אוצריא: האפליקציה + קובץ ההתקנה (Setup.exe)
# דרישות: .NET Framework 4.x (מובנה ב-Windows), חבילת WebView2 מ-NuGet בתיקייה host\pkg\wv2
# עדכון ממשק בלבד (בלי exe חדש): .\build.ps1 -UiOnly -Version 1.2.1  (נבנה רק release\OtzariaForum-UI.zip; ה-exe המותקן לא מוחלף)
# שימוש: .\build.ps1 -Version 1.2.0   (המספר נקבע תמיד על ידי בעל הפרויקט; בלי -Version נבנית הגרסה שכבר רשומה ב-host\version.cs)
param([string]$Version, [switch]$UiOnly, [string]$MinHost)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
if ($Version -and -not $UiOnly) {
  if ($Version -notmatch '^\d+\.\d+(\.\d+){0,2}$') { throw 'מספר גרסה לא תקין. דוגמה: 1.2.0' }
  $vf = Join-Path $root 'host\version.cs'
  $txt = [IO.File]::ReadAllText($vf)
  $txt = [regex]::Replace($txt, '(const string Version = ")[^"]*(")', ('${1}' + $Version + '${2}'))
  [IO.File]::WriteAllText($vf, $txt, (New-Object Text.UTF8Encoding $false))
  Write-Host "גרסה: $Version"
}
if ($UiOnly -and -not $Version) { throw 'עדכון ממשק בלבד דורש -Version' }
if ($UiOnly -and $Version -notmatch '^\d+\.\d+(\.\d+){0,2}$') { throw 'מספר גרסה לא תקין. דוגמה: 1.2.1' }
$hostVer = [regex]::Match([IO.File]::ReadAllText((Join-Path $root 'host\version.cs')), 'const string Version = "([^"]*)"').Groups[1].Value
$uiVer = if ($Version) { $Version } else { $hostVer }
if (-not $MinHost) { $MinHost = $hostVer }
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$wv  = "host\pkg\wv2"
$ico = "build\icon.ico"
$winmd = "$env:WINDIR\System32\WinMetadata"  # ממשקי Windows להתראות (toast.cs)

# 0. חבילת עדכון ממשק: קבצים שטוחים + ui.json (הגרסה והמעטפת המינימלית הנדרשת). האפליקציות המותקנות מורידות אותה בשקט
New-Item -ItemType Directory -Force release | Out-Null
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$uiJson = '{"version":"' + $uiVer + '","minHost":"' + $MinHost + '"}'
$uiZipPath = Join-Path $root 'release\OtzariaForum-UI.zip'
Remove-Item $uiZipPath -Force -ErrorAction SilentlyContinue
$uz = [IO.Compression.ZipFile]::Open($uiZipPath, 'Create')
try {
  foreach ($f in 'index.html', 'app.css', 'app.js') { [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($uz, (Join-Path $root "app\$f"), $f, 'Optimal') }
  $je = $uz.CreateEntry('ui.json'); $sw = New-Object IO.StreamWriter($je.Open(), (New-Object Text.UTF8Encoding $false)); $sw.Write($uiJson); $sw.Dispose()
} finally { $uz.Dispose() }
Write-Host "חבילת ממשק: גרסה $uiVer (דורשת מעטפת $MinHost ומעלה)"
Get-Item $uiZipPath | Select-Object Name, Length
& (Join-Path $root 'build-userscript.ps1') -Version $uiVer
if ($UiOnly) { return }

# 1. תיקיית dist: האפליקציה והממשק
Remove-Item dist -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force dist\app | Out-Null
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /out:dist\OtzariaForum.exe /win32icon:$ico /win32manifest:host\app.manifest `
  /r:"$wv\lib\net462\Microsoft.Web.WebView2.Core.dll" /r:"$wv\lib\net462\Microsoft.Web.WebView2.WinForms.dll" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Web.Extensions.dll /r:System.Runtime.dll /r:System.Runtime.InteropServices.WindowsRuntime.dll /r:"$winmd\Windows.Foundation.winmd" /r:"$winmd\Windows.Data.winmd" /r:"$winmd\Windows.UI.winmd" host\host.cs host\update.cs host\util.cs host\download.cs host\toast.cs host\version.cs
if ($LASTEXITCODE -ne 0) { throw 'קימפול האפליקציה נכשל' }
Copy-Item "$wv\lib\net462\Microsoft.Web.WebView2.Core.dll", "$wv\lib\net462\Microsoft.Web.WebView2.WinForms.dll", "$wv\runtimes\win-x64\native\WebView2Loader.dll" dist\
Copy-Item app\index.html, app\app.css, app\app.js dist\app\

# 2. payload.zip (נתיבים עם לוכסן ישר)
Remove-Item payload.zip -Force -ErrorAction SilentlyContinue
$lvl = if ([Enum]::GetNames([IO.Compression.CompressionLevel]) -contains 'SmallestSize') { 'SmallestSize' } else { 'Optimal' }
$zip = [IO.Compression.ZipFile]::Open((Join-Path $root 'payload.zip'), 'Create')
try {
  $base = (Resolve-Path dist).Path.TrimEnd('\') + '\'
  Get-ChildItem dist -Recurse -File | ForEach-Object {
    $name = $_.FullName.Substring($base.Length).Replace('\', '/')
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $name, $lvl)
  }
} finally { $zip.Dispose() }

# 3. Setup.exe עם ה-payload מוטמע
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /out:release\OtzariaForum-Setup.exe /win32icon:$ico /win32manifest:host\app.manifest `
  /resource:payload.zip,payload.zip /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll host\setup.cs host\version.cs
if ($LASTEXITCODE -ne 0) { throw 'קימפול ההתקנה נכשל' }
Remove-Item payload.zip -Force
Get-Item release\OtzariaForum-Setup.exe | Select-Object Name, Length
