<#
.SYNOPSIS
  One-time server setup for Google Calendar in JewelOS (jewelos-prod only).

.DESCRIPTION
  Run once by the owner after creating the Google sign-in app (OAuth client) in
  Google Cloud, as described in docs/GOOGLE_CALENDAR.md. After this, every
  employee only presses "Connect Google Calendar" in Settings and signs in with
  their Gmail; nobody types a URL, key or token.

  1. Asks for the OAuth Client ID and Client secret (the secret is typed hidden
     and never printed).
  2. Makes the token-encryption key from the system's cryptographic generator.
  3. Stores the four GOOGLE_CALENDAR_* secrets on yimafxhuwgfhvzczqqdd through a
     temporary file that is deleted afterwards.
  4. Deploys the google-calendar Edge Function.
  5. Asks the function whether it is set up and reports the answer.

  Run it again only to change the Google sign-in app. Use -KeepTokenKey then, so
  people who already connected stay connected (a new key makes their stored
  connections unreadable).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-google-calendar.ps1

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-google-calendar.ps1 -KeepTokenKey
#>
[CmdletBinding()]
param(
  # Keep the existing GOOGLE_CALENDAR_TOKEN_KEY (people already connected stay connected).
  [switch]$KeepTokenKey,
  # The address people open JewelOS at; Google sends them back here.
  [string]$AppUrl = "https://mkjewels-os.vercel.app"
)

$ErrorActionPreference = "Stop"
$ProjectRef = "yimafxhuwgfhvzczqqdd"
$FunctionUrl = "https://$ProjectRef.supabase.co/functions/v1/google-calendar"

function Step([string]$Text) { Write-Host ""; Write-Host "==> $Text" -ForegroundColor Yellow }

$root = (& git rev-parse --show-toplevel 2>$null)
if (-not $root -or -not (Test-Path (Join-Path $root "supabase/functions/google-calendar/index.ts"))) {
  throw "Run this from the MKJewelOS-main checkout (supabase/functions/google-calendar not found)."
}
Set-Location $root
if (-not (Get-Command supabase.cmd -ErrorAction SilentlyContinue)) { throw "supabase.cmd was not found. Install the Supabase CLI and sign in (supabase.cmd login)." }

Step "Google sign-in app (from Google Cloud > APIs & Services > Credentials)"
Write-Host "Authorised redirect URI that must be on the OAuth client:" -ForegroundColor Cyan
Write-Host "  $FunctionUrl/callback"
$clientId = (Read-Host "OAuth Client ID (ends with .apps.googleusercontent.com)").Trim()
if ($clientId -notmatch '^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$') { throw "That does not look like an OAuth Client ID." }
$secure = Read-Host "OAuth Client secret (typed hidden)" -AsSecureString
$clientSecret = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
if ([string]::IsNullOrWhiteSpace($clientSecret) -or $clientSecret.Length -lt 10) { throw "The Client secret is empty or too short." }

$lines = @(
  "GOOGLE_CALENDAR_CLIENT_ID=$clientId",
  "GOOGLE_CALENDAR_CLIENT_SECRET=$clientSecret",
  "GOOGLE_CALENDAR_APP_URL=$AppUrl"
)
if (-not $KeepTokenKey) {
  # 32 random bytes from the cryptographic generator (not Get-Random).
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $lines += "GOOGLE_CALENDAR_TOKEN_KEY=$([Convert]::ToBase64String($bytes))"
}

$envFile = Join-Path ([System.IO.Path]::GetTempPath()) ("jewelos-gcal-" + [guid]::NewGuid().ToString("N") + ".env")
try {
  Step "Storing the Google Calendar secrets on $ProjectRef"
  [System.IO.File]::WriteAllLines($envFile, $lines)
  & supabase.cmd secrets set --project-ref $ProjectRef --env-file $envFile | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "supabase secrets set failed (exit $LASTEXITCODE). Check 'supabase.cmd login' and your access to $ProjectRef." }
} finally {
  if (Test-Path $envFile) { Remove-Item $envFile -Force }
  $clientSecret = $null; $lines = $null
}
Write-Host "Secrets stored (values are not shown)."

Step "Deploying the google-calendar function"
& supabase.cmd functions deploy google-calendar --project-ref $ProjectRef
if ($LASTEXITCODE -ne 0) { throw "Function deploy failed (exit $LASTEXITCODE)." }

Step "Checking that Google Calendar is ready"
Start-Sleep -Seconds 5
try {
  $answer = Invoke-RestMethod -Method Post -Uri $FunctionUrl -ContentType "application/json" -Body '{"action":"config"}'
} catch {
  throw "The function did not answer: $($_.Exception.Message)"
}
if ($answer.configured -eq $true) {
  Write-Host "Google Calendar is ready. Employees can now press 'Connect Google Calendar' in Settings and sign in with their Gmail." -ForegroundColor Green
} else {
  throw "The function answered but says it is not set up. Run 'supabase.cmd secrets list --project-ref $ProjectRef' and check the four GOOGLE_CALENDAR_* names are there."
}
