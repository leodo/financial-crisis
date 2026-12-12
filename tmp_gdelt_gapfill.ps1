$ErrorActionPreference = "Continue"
$exe = "D:\project\develop\financial-crisis\target\debug\fc-worker.exe"
Set-Location D:\project\develop\financial-crisis
# 优先级顺序：① SVB 段 ② 2019 回购段 ③ 其余按清单顺序
$ordered = @(
  @("2022-12-01","2023-02-28"),
  @("2023-03-01","2023-05-29"),
  @("2018-12-22","2019-03-21"),
  @("2019-03-22","2019-06-19"),
  @("2019-06-20","2019-09-17"),
  @("2020-12-11","2021-03-10"),
  @("2021-09-07","2021-12-05"),
  @("2021-12-06","2022-03-05"),
  @("2023-08-28","2023-11-25"),
  @("2023-11-26","2024-02-23"),
  @("2024-02-24","2024-05-23"),
  @("2025-02-18","2025-05-18"),
  @("2025-05-19","2025-08-16"),
  @("2025-08-17","2025-11-14"),
  @("2026-05-14","2026-06-30"),
  @("2017-01-01","2017-03-31"),
  @("2017-12-27","2018-03-26"),
  @("2018-06-25","2018-09-22")
)
Remove-Item tmp_gdelt_gapfill_failed.txt -ErrorAction SilentlyContinue
$idx = 0
foreach ($w in $ordered) {
  $idx++
  $attempt = 0
  $ok = $false
  while (-not $ok -and $attempt -lt 3) {
    $attempt++
    Write-Output ("[{0}/{1}] {2}..{3} attempt {4}" -f $idx, $ordered.Count, $w[0], $w[1], $attempt)
    $out = & $exe backfill gdelt --start $w[0] --end $w[1] 2>&1 | Out-String
    if ($LASTEXITCODE -eq 0) {
      Write-Output ("[{0}/{1}] OK {2}..{3}" -f $idx, $ordered.Count, $w[0], $w[1])
      $ok = $true
    } else {
      $tail = ($out.Trim() -split "`n" | Select-Object -Last 1)
      Write-Output ("[{0}/{1}] FAIL {2}..{3}: {4}" -f $idx, $ordered.Count, $w[0], $w[1], $tail)
      Start-Sleep -Seconds 65
    }
  }
  if (-not $ok) { Add-Content -Path tmp_gdelt_gapfill_failed.txt -Value ("{0} {1}" -f $w[0], $w[1]) }
  Start-Sleep -Seconds 15
}
Write-Output "GAPFILL DONE"
