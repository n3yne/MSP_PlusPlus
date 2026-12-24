# Read-only (GET calls only). Is the Microsoft Store listing for everyone, or a
# package flight (-FlightId), on an older version than -Version? Writes
# behind=true or behind=false to the step's output. Needs the four PC_*
# environment variables and STORE_PRODUCT_ID.
param(
  [Parameter(Mandatory)][string]$Version,
  [string]$FlightId = ''
)
$ErrorActionPreference = 'Stop'
$retry = @{ MaximumRetryCount = 3; RetryIntervalSec = 10 }

$token = (Invoke-RestMethod @retry -Method Post -Uri "https://login.microsoftonline.com/$env:PC_TENANT_ID/oauth2/token" -Body @{ grant_type = 'client_credentials'; client_id = $env:PC_CLIENT_ID; client_secret = $env:PC_CLIENT_SECRET; resource = 'https://manage.devcenter.microsoft.com' }).access_token
$headers = @{ Authorization = "Bearer $token" }
$base = "https://manage.devcenter.microsoft.com/v1.0/my/applications/$env:STORE_PRODUCT_ID"
if ($FlightId) {
  $base = "$base/flights/$FlightId"
  $item = Invoke-RestMethod @retry -Headers $headers -Uri $base
  $published = $item.lastPublishedFlightSubmission
  $pending = $item.pendingFlightSubmission
  $name = 'The Beta flight'
} else {
  $item = Invoke-RestMethod @retry -Headers $headers -Uri $base
  $published = $item.lastPublishedApplicationSubmission
  $pending = $item.pendingApplicationSubmission
  $name = 'The listing for everyone'
}

# Highest version published or in certification. A pending submission that
# failed, was canceled or was never committed doesn't count.
$highest = [version]'0.0.0.0'
foreach ($entry in @(@{ s = $published; isPending = $false }, @{ s = $pending; isPending = $true })) {
  if (-not $entry.s) { continue }
  $submission = Invoke-RestMethod @retry -Headers $headers -Uri "$base/submissions/$($entry.s.id)"
  if ($entry.isPending -and $submission.status -match '^(PendingCommit|Canceled)$|Failed$') {
    Write-Host "Ignoring a pending submission with status $($submission.status)."
    continue
  }
  $packages = if ($FlightId) { $submission.flightPackages } else { $submission.applicationPackages }
  foreach ($p in $packages) {
    if ($p.version -and [version]$p.version -gt $highest) { $highest = [version]$p.version }
  }
}

# The Store package version is the app version with .0 added.
$release = [version]"$Version.0"
$behind = $release -gt $highest
Write-Host "::notice::$name has $highest (published or in certification); $release is $(if ($behind) { 'newer' } else { 'not newer' })."
"behind=$($behind.ToString().ToLower())" >> $env:GITHUB_OUTPUT
