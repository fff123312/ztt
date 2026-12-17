param(
    [switch]$NoPush,
    [switch]$NoCommit
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "生成站点..."
& python -X utf8 "scripts\build.py"
if ($LASTEXITCODE -ne 0) {
    Write-Error "构建失败，未发布。"
    exit $LASTEXITCODE
}

$Docs = Join-Path $Root "docs"
$DocsData = Join-Path $Docs "data"
$DocsNotes = Join-Path $Docs "notes"
New-Item -ItemType Directory -Force -Path $DocsData | Out-Null
New-Item -ItemType Directory -Force -Path $DocsNotes | Out-Null

Copy-Item -LiteralPath (Join-Path $Root "index.html") -Destination (Join-Path $Docs "index.html") -Force
Copy-Item -LiteralPath (Join-Path $Root "data\library.json") -Destination (Join-Path $DocsData "library.json") -Force

Get-ChildItem -LiteralPath $DocsNotes -File -Force | Remove-Item -Force
Get-ChildItem -LiteralPath (Join-Path $Root "notes") -Filter "*.md" -File | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $DocsNotes -Force
}

$NoJekyll = Join-Path $Docs ".nojekyll"
if (-not (Test-Path -LiteralPath $NoJekyll)) {
    New-Item -ItemType File -Path $NoJekyll | Out-Null
}

& git add -A
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

$pending = & git status --porcelain
if (-not $pending) {
    Write-Host "没有需要提交的改动。"
    exit 0
}

if ($NoCommit) {
    Write-Host "已生成 docs，未提交（-NoCommit）。"
    exit 0
}

$stamp = Get-Date -Format "yyyy-MM-dd HH:mm"
& git commit -m "Update daily reading $stamp"
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

if ($NoPush) {
    Write-Host "已提交，未推送（-NoPush）。"
    exit 0
}

& git push origin main
if ($LASTEXITCODE -ne 0) {
    Write-Error "推送失败。请先在这台电脑上登录 GitHub，然后重新运行 scripts\publish.ps1。"
    exit $LASTEXITCODE
}

Write-Host "已推送到 GitHub，GitHub Pages 会自动发布最新内容。"
