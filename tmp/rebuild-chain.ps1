$ErrorActionPreference = 'Continue'
$log = 'tmp\rebuild-chain.log'
function Step($name, $argList) {
  Add-Content $log "=== $name START $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
  & cargo @argList *>> $log
  $code = $LASTEXITCODE
  Add-Content $log "=== $name EXIT=$code $(Get-Date -Format 'HH:mm:ss') ==="
  Write-Host "$name EXIT=$code"
  return $code
}
Set-Content $log "rebuild chain start $(Get-Date -Format o)"

$code = Step 'feature-2026-H2' @('run','-q','-p','fc-worker','--','research','feature','build','--market-scope','financial_system','--from','2026-07-01','--to','2026-12-11','--point-in-time-mode','best_effort','--force-rebuild')
if ($code -ne 0) { Write-Host 'CHAIN STOPPED at feature'; exit 1 }

$code = Step 'dataset-main-v2' @('run','-q','-p','fc-worker','--','research','dataset','build-main','--market-scope','financial_system','--from','1990-01-01','--to','2026-12-11','--point-in-time-mode','best_effort')
if ($code -ne 0) { Write-Host 'CHAIN STOPPED at main'; exit 1 }

$code = Step 'dataset-ext-stress' @('run','-q','-p','fc-worker','--','research','dataset','build-main','--market-scope','financial_system','--from','1990-01-01','--to','2026-12-11','--point-in-time-mode','best_effort','--dataset-id','formal_v1_ext_stress_1990_daily','--label-version','formal_label_v1_ext_stress')
if ($code -ne 0) { Write-Host 'CHAIN STOPPED at ext-stress'; exit 1 }

$code = Step 'dataset-ext-acute' @('run','-q','-p','fc-worker','--','research','dataset','build-main','--market-scope','financial_system','--from','1987-01-01','--to','2026-12-11','--point-in-time-mode','best_effort','--dataset-id','formal_v1_ext_acute_pre1990','--label-version','formal_label_v1_ext_acute')
if ($code -ne 0) { Write-Host 'CHAIN STOPPED at ext-acute'; exit 1 }

Write-Host '=== CHAIN COMPLETE ==='
Add-Content $log 'CHAIN COMPLETE'