[CmdletBinding()]
param(
    [string]$DatabasePath = "data/fc-local.sqlite",
    [switch]$FailOnRawGap
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$rootWithSeparator = $repoRoot.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar

function Get-DirectoryStats {
    param([string]$Path)

    if (-not (Test-Path -LiteralPath $Path)) {
        return [pscustomobject]@{ Files = 0; Bytes = 0 }
    }

    $files = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force)
    return [pscustomobject]@{
        Files = $files.Count
        Bytes = [int64]($files | Measure-Object -Property Length -Sum).Sum
    }
}

function Resolve-RepositoryPath {
    param([string]$Path)

    $candidate = if ([System.IO.Path]::IsPathRooted($Path)) {
        [System.IO.Path]::GetFullPath($Path)
    } else {
        [System.IO.Path]::GetFullPath((Join-Path $repoRoot $Path))
    }

    if (-not $candidate.StartsWith($rootWithSeparator, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $null
    }

    return $candidate
}

$rawRoot = Join-Path $repoRoot "data/raw"
$rawStats = Get-DirectoryStats -Path $rawRoot
$databaseFullPath = Resolve-RepositoryPath -Path $DatabasePath
$legacyTmp = Join-Path $repoRoot "tmp"
$legacyTmpStats = Get-DirectoryStats -Path $legacyTmp
$smokeDatabases = @(
    Get-ChildItem -LiteralPath (Join-Path $repoRoot "data") -File -Filter "fc-smoke*.sqlite*" -ErrorAction SilentlyContinue
)

Write-Host "Data lifecycle status"
Write-Host "====================="
Write-Host "Raw source files: $($rawStats.Files) files, $($rawStats.Bytes) bytes"
Write-Host "Legacy root tmp: $($legacyTmpStats.Files) files, $($legacyTmpStats.Bytes) bytes"

if ($smokeDatabases.Count -eq 0) {
    Write-Host "Disposable smoke databases: none"
} else {
    Write-Host "Disposable smoke databases (remove only when no test uses them):"
    foreach ($file in $smokeDatabases) {
        Write-Host "  $($file.FullName) ($($file.Length) bytes)"
    }
}

if (-not $databaseFullPath -or -not (Test-Path -LiteralPath $databaseFullPath)) {
    Write-Warning "Primary SQLite database not found at $DatabasePath."
    exit 0
}

$databaseSize = (Get-Item -LiteralPath $databaseFullPath).Length
Write-Host "Primary SQLite database: $databaseFullPath ($databaseSize bytes, do not bulk-clean)"

$sqlite = Get-Command sqlite3 -ErrorAction SilentlyContinue
if (-not $sqlite) {
    Write-Warning "sqlite3 is unavailable; raw response integrity was not checked."
    exit 0
}

$records = & $sqlite.Source -noheader -separator "`t" $databaseFullPath `
    "SELECT source_id, raw_file_path FROM raw_responses;"
if ($LASTEXITCODE -ne 0) {
    throw "sqlite3 could not read raw_responses from $DatabasePath"
}

$missing = @()
$outsideRepository = @()
foreach ($record in $records) {
    $parts = $record -split "`t", 2
    if ($parts.Count -ne 2) {
        throw "Unexpected raw_responses row format from sqlite3."
    }

    $sourceId = $parts[0]
    $rawFilePath = $parts[1]
    $candidate = Resolve-RepositoryPath -Path $rawFilePath
    if (-not $candidate) {
        $outsideRepository += [pscustomobject]@{ Source = $sourceId; Path = $rawFilePath }
    } elseif (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        $missing += [pscustomobject]@{ Source = $sourceId; Path = $rawFilePath }
    }
}

Write-Host "Raw response index records: $($records.Count)"
Write-Host "Missing referenced raw files: $($missing.Count)"
Write-Host "References outside repository: $($outsideRepository.Count)"

foreach ($group in ($missing | Group-Object -Property Source | Sort-Object Name)) {
    Write-Host "  missing[$($group.Name)]: $($group.Count)"
}
foreach ($group in ($outsideRepository | Group-Object -Property Source | Sort-Object Name)) {
    Write-Host "  outside[$($group.Name)]: $($group.Count)"
}

if ($FailOnRawGap -and ($missing.Count -gt 0 -or $outsideRepository.Count -gt 0)) {
    Write-Error "Raw source integrity gap detected. Restore or explicitly re-backfill before treating the data as fully reproducible."
    exit 1
}
