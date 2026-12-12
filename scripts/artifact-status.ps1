$ErrorActionPreference = "Stop"

$VersionedArtifactRoots = @(
    "config/model-bundles/generated",
    "config/model-releases/generated",
    "reports/release-review",
    "reports/formal-dataset"
)

$ResearchArtifactRoots = @(
    "artifacts/research"
)

$DisposableArtifactRoots = @(
    "artifacts/tmp"
)

function Invoke-GitLines {
    param([string[]]$Arguments)

    $output = & git @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "git $($Arguments -join ' ') failed"
    }

    @($output | Where-Object { $_ -and $_.Trim() -ne "" })
}

function Write-List {
    param(
        [string]$Title,
        [string[]]$Items
    )

    Write-Host $Title
    if ($Items.Count -eq 0) {
        Write-Host "  none"
        return
    }

    foreach ($item in $Items) {
        Write-Host "  $item"
    }
}

$stagedVersionedArtifacts = @()
$untrackedVersionedArtifacts = @()
$ignoredVersionedArtifacts = @()
foreach ($root in $VersionedArtifactRoots) {
    $stagedVersionedArtifacts += Invoke-GitLines @("diff", "--cached", "--name-only", "--", $root)
    $untrackedVersionedArtifacts += Invoke-GitLines @("ls-files", "--others", "--exclude-standard", "--", $root)
    $ignoredVersionedArtifacts += Invoke-GitLines @("ls-files", "--others", "-i", "--exclude-standard", "--", $root)
}

$ignoredResearchArtifacts = @()
foreach ($root in $ResearchArtifactRoots) {
    $ignoredResearchArtifacts += Invoke-GitLines @("ls-files", "--others", "-i", "--exclude-standard", "--", $root)
}

$disposableArtifacts = @()
foreach ($root in $DisposableArtifactRoots) {
    $disposableArtifacts += Invoke-GitLines @("ls-files", "--others", "-i", "--exclude-standard", "--", $root)
}

$retentionManifests = Invoke-GitLines @("ls-files", "--others", "--cached", "--", "retained-artifacts/manifests")

Write-Host "Artifact status"
Write-Host "==============="
Write-List "Staged versioned artifacts:" $stagedVersionedArtifacts
Write-Host ""
Write-List "Untracked files in versioned artifact directories:" $untrackedVersionedArtifacts
Write-Host ""
Write-List "Ignored generated files in versioned artifact directories:" $ignoredVersionedArtifacts
Write-Host ""
Write-List "Disposable artifacts (safe-clean zone):" $disposableArtifacts
Write-Host ""
Write-List "Ignored research artifacts (not safe for bulk cleanup):" $ignoredResearchArtifacts
Write-Host ""
Write-List "Retention manifests:" $retentionManifests

if ($stagedVersionedArtifacts.Count -gt 0 -and $env:ALLOW_TRACKED_ARTIFACTS -ne "1") {
    Write-Host ""
    Write-Host "Refusing staged versioned artifacts without explicit curation."
    Write-Host "Before committing, document whether each artifact is a formal release artifact, baseline evidence, or a temporary research byproduct."
    Write-Host "If this is intentional, rerun with ALLOW_TRACKED_ARTIFACTS=1 after the curation note is in the commit."
    exit 1
}
