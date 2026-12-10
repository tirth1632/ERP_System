$ErrorActionPreference = "Continue"

function Test-TcpPort {
  param([string]$TargetHost, [int]$Port)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect($TargetHost, $Port, $null, $null)
    $ok = $async.AsyncWaitHandle.WaitOne(1000, $false)
    if ($ok) {
      $client.EndConnect($async)
      $client.Close()
      return $true
    }
    $client.Close()
    return $false
  } catch {
    return $false
  }
}

$envPath = Join-Path $PSScriptRoot "..\.env"
if (-not (Test-Path $envPath)) {
  Write-Host "[ERROR] .env file not found."
  exit 1
}

$envContent = Get-Content $envPath -Raw
$match = [regex]::Match($envContent, '(?m)^DATABASE_URL\s*=\s*"?([^"\r\n]+)"?')
if (-not $match.Success) {
  Write-Host "[ERROR] DATABASE_URL not found in .env"
  exit 1
}

$dbUrl = $match.Groups[1].Value.Trim()
$uri = [System.Uri]$dbUrl
$dbHost = $uri.Host
$dbPort = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }

if (Test-TcpPort -TargetHost $dbHost -Port $dbPort) {
  Write-Host "PostgreSQL is reachable at ${dbHost}:${dbPort}."
  exit 0
}

if ($dbHost -ne "localhost" -and $dbHost -ne "127.0.0.1") {
  Write-Host "[ERROR] Remote database ${dbHost}:${dbPort} is not reachable."
  exit 1
}

$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if ($dockerCmd) {
  Write-Host "Starting PostgreSQL via Docker Compose..."
  docker compose up -d postgres 2>$null | Out-Null
  for ($i = 0; $i -lt 15; $i++) {
    if (Test-TcpPort -TargetHost "127.0.0.1" -Port 5432) {
      Write-Host "Docker PostgreSQL is ready on port 5432."
      exit 0
    }
    Start-Sleep -Seconds 1
  }
}

Write-Host "No local PostgreSQL or Docker detected. Starting built-in Prisma Postgres..."
$outLines = cmd /c "npx prisma dev -d -n joyous_crm 2>&1" | Out-String
$urlMatch = [regex]::Match($outLines, 'postgres(?:ql)?://[^\s"\r\n]+')
if ($urlMatch.Success) {
  $localUrl = $urlMatch.Value.Trim() -replace '@localhost:', '@127.0.0.1:'
  if ($localUrl -notmatch 'pgbouncer=true') {
    $sep = if ($localUrl.Contains('?')) { '&' } else { '?' }
    $localUrl = "${localUrl}${sep}pgbouncer=true&connection_limit=5&pool_timeout=20"
  }
  $updatedEnv = [regex]::Replace(
    $envContent,
    '(?m)^DATABASE_URL\s*=.*$',
    "DATABASE_URL=`"$localUrl`""
  )
  Set-Content -Path $envPath -Value $updatedEnv -NoNewline
  Write-Host "Local Prisma Postgres started and .env updated: $localUrl"
  exit 0
}

Write-Host $outLines
Write-Host "[ERROR] Could not start local PostgreSQL automatically."
exit 1
