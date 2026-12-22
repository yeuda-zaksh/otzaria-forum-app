# בניית הסקריפט לטמפרמונקי: release\OtzariaForum.user.js (מ-app\app.css, app\app.js ו-userscript\wrapper.js)
# שימוש: .\build-userscript.ps1            (הגרסה מ-host\version.cs)
#        .\build-userscript.ps1 -Version 1.2.1
param([string]$Version)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object Text.UTF8Encoding $false
function Read-Source($rel) { [IO.File]::ReadAllText((Join-Path $root $rel), [Text.Encoding]::UTF8).Replace("`r`n", "`n") }

if (-not $Version) { $Version = [regex]::Match((Read-Source 'host\version.cs'), 'const string Version = "([^"]*)"').Groups[1].Value }
$release = 'https://github.com/yeuda-zaksh/otzaria-forum-app/releases/latest/download/OtzariaForum.user.js'
$header = @"
// ==UserScript==
// @name         פורום אוצריא - ממשק חדש
// @namespace    https://github.com/yeuda-zaksh/otzaria-forum-app
// @version      $Version
// @description  ממשק חדש לפורום אוצריא (לא רשמי)
// @match        https://otzaria.org/forum
// @match        https://otzaria.org/forum/*
// @run-at       document-start
// @noframes
// @grant        GM_addStyle
// @grant        GM_notification
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        window.focus
// @homepageURL  https://github.com/yeuda-zaksh/otzaria-forum-app
// @updateURL    $release
// @downloadURL  $release
// ==/UserScript==

"@.Replace("`r`n", "`n")

# CSS כמחרוזת JavaScript
$css = (Read-Source 'app\app.css').Replace('\', '\\').Replace('`', '\`').Replace('${', '\${')
$js = Read-Source 'userscript\wrapper.js'
foreach ($mark in "/*__CSS__*/''", '/*__APP__*/') { if (-not $js.Contains($mark)) { throw "חסר סימון $mark ב-wrapper.js" } }
$js = $js.Replace("/*__CSS__*/''", '`' + $css + '`').Replace('/*__APP__*/', (Read-Source 'app\app.js'))

New-Item -ItemType Directory -Force (Join-Path $root 'release') | Out-Null
$out = Join-Path $root 'release\OtzariaForum.user.js'
[IO.File]::WriteAllText($out, $header + $js, $utf8)
Get-Item $out | Select-Object Name, Length
