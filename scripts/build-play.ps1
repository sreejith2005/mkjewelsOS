<#
.SYNOPSIS
  Builds the signed Google Play bundle (.aab). It uploads and publishes nothing.

.DESCRIPTION
  docs/GOOGLE_PLAY.md. Run it from main after scripts\release-mobile.ps1, from the same version: Play needs a versionCode
  at least as high as the one on staff phones to update the installed app. The bundle is signed with the release key.
  It lands in %USERPROFILE%\JewelOS-releases\play-<version>\JewelOS-<version>.aab.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-play.ps1
#>
[CmdletBinding()]
param(
  # Only 64-bit phones. By default 32-bit phones are included: Play sends each phone only its own part.
  [switch]$Only64Bit
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3
$ExpectedWebOrigin = 'https://app.mkjewels.net'
$Refused = @('android.permission.REQUEST_INSTALL_PACKAGES', 'android.permission.READ_MEDIA_IMAGES')
function Stop-Build([string]$Message) { throw "PLAY BUILD STOPPED: $Message" }

# The app opens only the address inside its bundle, so read it from the finished file.
function Test-BundleOrigin([string]$Package, [string]$Entry, [string]$Origin) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($Package)
  try {
    $file = $zip.GetEntry($Entry)
    if (-not $file) { return $false }
    $stream = $file.Open()
    $memory = New-Object IO.MemoryStream
    try { $stream.CopyTo($memory) } finally { $stream.Dispose() }
    $text = [Text.Encoding]::GetEncoding(28591).GetString($memory.ToArray())
    return ($text.Contains($Origin) -and -not $text.Contains('https://mkjewels-os.vercel.app'))
  }
  finally { $zip.Dispose() }
}

# Native tools write progress to stderr, which PowerShell 5.1 can raise as an error; the exit code is the verdict.
function Invoke-Native([scriptblock]$Command) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $Command } finally { $ErrorActionPreference = $previous }
}

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$branch = "$(git rev-parse --abbrev-ref HEAD)".Trim()
if ($branch -ne 'main') { Stop-Build "build from main; this checkout is on '$branch'." }
$dirt = @(git status --porcelain -- apps/mobile packages package.json | Where-Object { $_ -notmatch 'apps/mobile/android/\.kotlin/' })
if ($dirt.Count -gt 0) { Stop-Build ("uncommitted changes would be in the bundle:`n" + ($dirt -join "`n")) }

$origin = $env:EXPO_PUBLIC_JEWELOS_WEB_ORIGIN
$envFile = Join-Path $root 'apps/mobile/.env'
if (-not $origin -and (Test-Path $envFile)) {
  $line = Get-Content $envFile | Where-Object { $_ -match '^\s*EXPO_PUBLIC_JEWELOS_WEB_ORIGIN\s*=' } | Select-Object -First 1
  if ($line) { $origin = ($line -split '=', 2)[1].Trim().Trim('"', "'") }
}
if ("$origin".TrimEnd('/') -ne $ExpectedWebOrigin) { Stop-Build "EXPO_PUBLIC_JEWELOS_WEB_ORIGIN in apps/mobile/.env must be $ExpectedWebOrigin (it is '$origin')." }

$app = Get-Content (Join-Path $root 'apps/mobile/app.json') -Raw | ConvertFrom-Json
$version = $app.expo.version
$code = [int]$app.expo.android.versionCode
Write-Host "Building JewelOS $version (versionCode $code) for Google Play. This takes 20-60 minutes." -ForegroundColor Cyan

$android = Join-Path $root 'apps/mobile/android'
$bundle = Join-Path $android 'app/build/outputs/bundle/release/app-release.aab'
$merged = Join-Path $android 'app/build/intermediates/merged_manifests/release'
if (Test-Path $bundle) { Remove-Item $bundle -Force }
if (Test-Path $merged) { Remove-Item $merged -Recurse -Force }
$gradle = @('bundleRelease', '-PjewelosPlay=true', '--no-daemon', '--max-workers=2')
if (-not $Only64Bit) { $gradle += '-PreactNativeArchitectures=armeabi-v7a,arm64-v8a' }
Push-Location $android
try { Invoke-Native { & .\gradlew.bat @gradle } } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { Stop-Build "Gradle failed (exit code $LASTEXITCODE)." }
if (-not (Test-Path $bundle)) { Stop-Build "the build finished but $bundle was not produced." }

if (-not (Test-BundleOrigin $bundle 'base/assets/index.android.bundle' $ExpectedWebOrigin)) { Stop-Build "the bundle does not open $ExpectedWebOrigin, or still has the old address in it." }

$manifests = @(Get-ChildItem $merged -Recurse -Filter AndroidManifest.xml -ErrorAction SilentlyContinue)
if ($manifests.Count -eq 0) { Stop-Build 'the final manifest was not found, so the permissions could not be checked.' }
foreach ($file in $manifests) {
  $text = Get-Content $file.FullName -Raw
  foreach ($name in $Refused) { if ($text.Contains("`"$name`"")) { Stop-Build "$name is still in the bundle." } }
  if (-not $text.Contains("android:versionCode=`"$code`"")) { Stop-Build "the bundle does not say versionCode $code." }
}

$keytool = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin/keytool.exe' } else { 'keytool' }
$signer = "$(Invoke-Native { & $keytool -printcert -jarfile $bundle 2>&1 } | Out-String)"
if ($signer -notmatch 'SHA256:\s*([0-9A-F:]+)') { Stop-Build "the signature could not be read:`n$signer" }
$fingerprint = $Matches[1]
if ($signer -match 'CN=Android Debug') { Stop-Build 'the bundle is signed with the DEBUG key. Check JEWELOS_KEYSTORE_PROPERTIES.' }

$folder = Join-Path $HOME "JewelOS-releases\play-$version"
New-Item -ItemType Directory -Force $folder | Out-Null
$out = Join-Path $folder "JewelOS-$version.aab"
Copy-Item $bundle $out -Force
Write-Host ''
Write-Host 'Ready to upload to Play Console:' -ForegroundColor Green
Write-Host "  $out ($([math]::Round((Get-Item $out).Length / 1MB, 1)) MB, versionCode $code)"
Write-Host "  Signing certificate SHA-256: $fingerprint"
Write-Host '  In Play Console, "App signing key certificate" must show the same SHA-256.'
