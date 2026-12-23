# From a clean checkout on Windows x64, run pwsh -File build.ps1
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (Test-Path build/payload) { throw 'Use a clean checkout; build/payload already exists.' }
function Run([string]$command, [string[]]$params) {
    & $command @params
    if ($LASTEXITCODE -ne 0) { throw "$command failed ($LASTEXITCODE)" }
}
function Fetch([string]$uri, [string]$file, [string]$hash) {
    if (!(Test-Path -LiteralPath $file)) { Invoke-WebRequest -Uri $uri -OutFile $file }
    if ((Get-FileHash -LiteralPath $file).Hash -ne $hash) { throw "Unexpected SHA-256: $file" }
}
New-Item -Type Directory -Force build,dist | Out-Null
Run 'npm.cmd' @('ci','--ignore-scripts','--no-audit','--no-fund','--prefer-offline')
Run 'npm.cmd' @('ci','--prefix','tools','--ignore-scripts','--no-audit','--no-fund','--prefer-offline')
Run 'npm.cmd' @('run','check')
Run 'npm.cmd' @('run','models')
Fetch 'https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-win32-x64.zip' 'build/runtime.zip' '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3'
Fetch 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z' 'build/nsis.7z' '9877df902530f96357d13a7a31ae2b9df67f48b11ffc9a1700a7c961574ec5fa'
$seven = "$env:ProgramFiles\7-Zip\7z.exe"
Run $seven @('x','-y','-bso0','build/runtime.zip','-obuild/runtime')
Run $seven @('x','-y','-bso0','build/nsis.7z','-obuild/nsis')
if (!(Test-Path build/fox-engines)) {
    Run 'pwsh' @('-NoProfile','-File','tools/prepare-engines.ps1')
}
Run 'node.exe' @('tools/web-pack.cjs')
Run 'node.exe' @('tools/assemble.cjs')
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Visual Studio C++ build tools required' }
Import-Module "$vs\Common7\Tools\Microsoft.VisualStudio.DevShell.dll"
Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=x86 -host_arch=x64'
Run 'rc.exe' @('/nologo','/fo','build\controls.res','build\controls.rc')
Run 'cl.exe' @('/nologo','/MT','/O2','/W4','/LD','/DUNICODE','/D_UNICODE','/Fobuild\FoxControls.obj','installer\FoxControls.cpp','build\controls.res','user32.lib','gdi32.lib','comctl32.lib','/link','/OUT:installer\FoxControls.dll','/EXPORT:Style','/DYNAMICBASE','/NXCOMPAT')
$env:NSISDIR=(Resolve-Path build/nsis).Path
Run "$env:NSISDIR\makensis.exe" @('/V2','/INPUTCHARSET','UTF8','installer\FoxVoxel.nsi')
$version=(Get-Content package.json -Raw|ConvertFrom-Json).version
$file="dist/FoxVoxel-Setup-$version-x64.exe"
foreach ($f in @($file,'build/payload/FoxVoxel.exe','installer/FoxControls.dll')) {
    $info=(Get-Item -LiteralPath $f).VersionInfo
    Write-Host "$f : $($info.ProductName) $($info.ProductVersion) $($info.FileVersion)"
    if ($info.ProductName -ne 'FoxVoxel' -or $info.ProductVersion -ne ($version -replace '-fox\.','.') -or $info.FileVersion -ne ($version -replace '-fox\.','.')) { throw "Wrong metadata: $f" }
}
Run $seven @('t',$file)
Get-FileHash $file | Format-List
