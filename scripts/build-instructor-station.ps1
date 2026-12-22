$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$stationDir = Join-Path $repoRoot "instructor-station"
$distDir = Join-Path $repoRoot "dist"
New-Item -ItemType Directory -Path $distDir -Force | Out-Null

$csc = @(
    "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $csc) {
    throw "Could not find .NET Framework v4.0 csc.exe compiler."
}

$exeOut = Join-Path $distDir "G1000NXi-Failure-Instructor-Station.exe"
$csFile = Join-Path $stationDir "FailureStationProgram.cs"
$htmlRes = Join-Path $stationDir "webui\index.html"

$cscArgs = @(
    "/nologo",
    "/optimize+",
    "/platform:x64",
    "/target:exe",
    "/out:$exeOut",
    "/reference:System.dll",
    "/reference:System.Core.dll",
    "/reference:System.Web.Extensions.dll",
    "/resource:$htmlRes,index.html",
    $csFile
)

& $csc @cscArgs
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exeOut)) {
    throw "Failed to compile G1000NXi-Failure-Instructor-Station.exe."
}

Write-Host "Built: $exeOut ($([Math]::Round((Get-Item $exeOut).Length / 1KB, 1)) KB)" -ForegroundColor Green

& $exeOut --self-test
if ($LASTEXITCODE -ne 0) {
    throw "Failure Instructor Station self-test failed with exit code $LASTEXITCODE"
}
