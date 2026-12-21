# בניית פורום אוצריא: האפליקציה + קובץ ההתקנה (Setup.exe)
# דרישות: .NET Framework 4.x (מובנה ב-Windows), חבילת WebView2 מ-NuGet בתיקייה host\pkg\wv2
# שימוש: .\build.ps1 -Version 1.2.0   (המספר נקבע תמיד על ידי בעל הפרויקט; בלי -Version נבנית הגרסה שכבר רשומה ב-host\version.cs)
param([string]$Version)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
if ($Version) {
  if ($Version -notmatch '^\d+\.\d+(\.\d+){0,2}$') { throw 'מספר גרסה לא תקין. דוגמה: 1.2.0' }
  $vf = Join-Path $root 'host\version.cs'
  $txt = [IO.File]::ReadAllText($vf)
  $txt = [regex]::Replace($txt, '(const string Version = ")[^"]*(")', ('${1}' + $Version + '${2}'))
  [IO.File]::WriteAllText($vf, $txt, (New-Object Text.UTF8Encoding $false))
  Write-Host "גרסה: $Version"
}
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$wv  = "host\pkg\wv2"
$ico = "build\icon.ico"

# 1. תיקיית dist: האפליקציה והממשק
Remove-Item dist -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force dist\app | Out-Null
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /out:dist\OtzariaForum.exe /win32icon:$ico /win32manifest:host\app.manifest `
  /r:"$wv\lib\net462\Microsoft.Web.WebView2.Core.dll" /r:"$wv\lib\net462\Microsoft.Web.WebView2.WinForms.dll" /r:System.Windows.Forms.dll /r:System.Drawing.dll host\host.cs host\version.cs
if ($LASTEXITCODE -ne 0) { throw 'קימפול האפליקציה נכשל' }
Copy-Item "$wv\lib\net462\Microsoft.Web.WebView2.Core.dll", "$wv\lib\net462\Microsoft.Web.WebView2.WinForms.dll", "$wv\runtimes\win-x64\native\WebView2Loader.dll" dist\
Copy-Item $ico dist\icon.ico
Copy-Item app\index.html, app\app.css, app\app.js dist\app\

# 2. payload.zip (נתיבים עם לוכסן ישר)
Remove-Item payload.zip -Force -ErrorAction SilentlyContinue
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open((Join-Path $root 'payload.zip'), 'Create')
try {
  $base = (Resolve-Path dist).Path.TrimEnd('\') + '\'
  Get-ChildItem dist -Recurse -File | ForEach-Object {
    $name = $_.FullName.Substring($base.Length).Replace('\', '/')
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $name, 'Optimal')
  }
} finally { $zip.Dispose() }

# 3. Setup.exe עם ה-payload מוטמע
New-Item -ItemType Directory -Force release | Out-Null
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /out:release\OtzariaForum-Setup.exe /win32icon:$ico /win32manifest:host\app.manifest `
  /resource:payload.zip,payload.zip /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll host\setup.cs host\version.cs
if ($LASTEXITCODE -ne 0) { throw 'קימפול ההתקנה נכשל' }
Remove-Item payload.zip -Force
Get-Item release\OtzariaForum-Setup.exe | Select-Object Name, Length
