# Adds sample conversations for Store Intelligence to the LOCAL database, on top of seed:local.
$ErrorActionPreference = "Stop"

$repositoryRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $repositoryRoot

$status = supabase.cmd status -o json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) {
  throw "Local Supabase is not running. Run supabase.cmd start first."
}
if ($status.API_URL -notmatch '^http://127\.0\.0\.1:' -or $status.DB_URL -notmatch '@127\.0\.0\.1:') {
  throw "Refusing to seed because the resolved Supabase target is not local."
}

# Copied in, not piped: Windows PowerShell changes characters in a pipe.
docker cp supabase/seed-store-intelligence.sql supabase_db_jewelos:/tmp/seed-store-intelligence.sql
if ($LASTEXITCODE -ne 0) {
  throw "The local JewelOS database container is not running."
}
docker exec supabase_db_jewelos psql -q -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/seed-store-intelligence.sql
if ($LASTEXITCODE -ne 0) {
  throw "The sample conversations were not added. Run pnpm.cmd seed:local first."
}
Write-Host "Sample conversations added. Open http://localhost:5173/sales-recording as admin@mkjewels.local."
