param(
  [string]$BaseUrl = "http://localhost:3000/api",
  [string]$DemoEmail = "demo@finsarthi.local",
  [string]$DemoPassword = "DemoPass123!",
  [string]$AdminEmail = "admin@finsarthi.local",
  [string]$AdminPassword = "AdminPass123!"
)

$ErrorActionPreference = "Stop"

function Invoke-Api {
  param(
    [string]$Method,
    [string]$Path,
    [string]$Token,
    [object]$Body
  )
  $headers = @{}
  if ($Token) { $headers.Authorization = "Bearer $Token" }
  $invokeParams = @{
    Uri = "$BaseUrl$Path"
    Method = $Method
    Headers = $headers
  }
  if ($null -ne $Body) {
    $invokeParams.ContentType = "application/json"
    $invokeParams.Body = $Body | ConvertTo-Json -Depth 10
  }
  Invoke-RestMethod @invokeParams
}

function Assert-Status {
  param([int]$Expected, [scriptblock]$Action, [string]$Label)
  $actual = $null
  try {
    & $Action | Out-Null
  } catch {
    if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
      $actual = [int]$_.Exception.Response.StatusCode
    }
  }
  if ($actual -ne $Expected) {
    throw "$Label expected HTTP $Expected but received $actual"
  }
  Write-Host "PASS $Label -> HTTP $Expected"
}

$demo = Invoke-Api "POST" "/auth/login" "" @{ email = $DemoEmail; password = $DemoPassword }
$admin = Invoke-Api "POST" "/auth/login" "" @{ email = $AdminEmail; password = $AdminPassword }

$allHoldings = Invoke-Api "GET" "/admin/holdings" $admin.accessToken $null
$holding = $allHoldings | Where-Object { $_.userId.email -eq $DemoEmail } | Select-Object -First 1
if (-not $holding) { throw "No seeded demo holding found. Run npm run seed first." }

$before = Invoke-Api "POST" "/admin/reconciliation" $admin.accessToken $null
if ($before.status -ne "MATCHED") { throw "Expected initial MATCHED, got $($before.status)" }
Write-Host "PASS initial reconciliation -> MATCHED"

$null = Invoke-Api "PUT" "/admin/holdings/$($holding._id)/tamper" $admin.accessToken @{ quantity = ($holding.quantity + 7) }
$mismatch = Invoke-Api "POST" "/admin/reconciliation" $admin.accessToken $null
$difference = $mismatch.differences | Where-Object { $_.userId -eq $holding.userId._id -and $_.symbol -eq $holding.instrumentId.symbol } | Select-Object -First 1
if ($mismatch.status -ne "MISMATCH" -or -not $difference -or [Math]::Abs($difference.quantityDiff - 7) -gt 0.000001) {
  throw "Expected reconciliation to detect exactly 7 tampered units."
}
Write-Host "PASS tamper reconciliation -> MISMATCH (+7 units)"

$null = Invoke-Api "POST" "/admin/holdings/$($holding._id)/repair" $admin.accessToken $null
$repaired = Invoke-Api "POST" "/admin/reconciliation" $admin.accessToken $null
if ($repaired.status -ne "MATCHED") { throw "Expected MATCHED after repair, got $($repaired.status)" }
Write-Host "PASS repair reconciliation -> MATCHED"

$order = Invoke-Api "POST" "/orders" $demo.accessToken @{ symbol = $holding.instrumentId.symbol; side = "BUY"; quantity = 1 }
$eventId = "evidence-$([Guid]::NewGuid().ToString())"
$first = Invoke-Api "POST" "/orders/$($order._id)/settle" $demo.accessToken @{ eventId = $eventId }
$second = Invoke-Api "POST" "/orders/$($order._id)/settle" $demo.accessToken @{ eventId = $eventId }
if ($first.duplicate -or -not $second.duplicate) { throw "Expected first settlement once and duplicate response on retry." }
Write-Host "PASS settlement idempotency -> first applied, repeat ignored"

Assert-Status 401 { Invoke-Api "POST" "/admin/reconciliation" "" $null } "missing token"
Assert-Status 403 { Invoke-Api "POST" "/admin/reconciliation" $demo.accessToken $null } "non-admin role"
Write-Host "All FinSarthi evidence checks passed."
