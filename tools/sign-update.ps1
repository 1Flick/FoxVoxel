# Windows release workstation only. Private material never enters Git or the CI runner.
param([string]$Installer, [switch]$Initialize, [switch]$Web)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$public=Join-Path $root 'electron/update-key.pem'
$version=(Get-Content (Join-Path $root 'package.json') -Raw|ConvertFrom-Json).version
$name="FoxVoxel-Setup-$version-x64.exe"
$keyName='FoxVoxel.Update.Release.v1'
if ($Initialize) {
    if ((Test-Path $public) -or [Security.Cryptography.CngKey]::Exists($keyName)) { throw 'Refusing to replace the existing update key' }
    $p=[Security.Cryptography.CngKeyCreationParameters]::new()
    $p.ExportPolicy=[Security.Cryptography.CngExportPolicies]::None
    $p.KeyUsage=[Security.Cryptography.CngKeyUsages]::Signing
    $p.Parameters.Add([Security.Cryptography.CngProperty]::new('Length',[BitConverter]::GetBytes([int]3072),0))
    $key=[Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::Rsa,$keyName,$p)
} else {
    $key=[Security.Cryptography.CngKey]::Open($keyName)
}
$rsa=[Security.Cryptography.RSACng]::new($key)
try {
    $pem=$rsa.ExportSubjectPublicKeyInfoPem()
    if ($Initialize) {
        [IO.File]::WriteAllText($public,$pem)
        Write-Host "Initialized public key for FoxVoxel updates ($($rsa.KeySize) bits, export policy $($key.ExportPolicy))"
        return
    }
    if (((Get-Content $public -Raw).Replace("`r","").Trim()) -cne $pem.Replace("`r","").Trim()) { throw 'Release key mismatch' }
    $domain='FoxVoxel/windows-x64/v1'
    if ($Web) {
        $domain='FoxVoxel/web/v1'
        $name="FoxVoxel-Web-$version.json.gz"
    }
    $exe=Get-Item -LiteralPath $Installer
    if ($Web) {
        if ($exe.Name -cne $name -or $exe.Length -gt 12MB -or $exe.Length -eq 0) {throw 'Wrong web package'}
    } else {
        if ($exe.Name -cne $name -or $exe.VersionInfo.ProductName -ne 'FoxVoxel' -or $exe.VersionInfo.ProductVersion -ne ($version -replace '-fox\.','.')) {throw 'Incorrect installer metadata'}
    }
    $hash=(Get-FileHash $exe.FullName).Hash.ToLowerInvariant()
    $message="$domain|$version|$name|$($exe.Length)|$hash"
    $sig=$rsa.SignData([Text.Encoding]::UTF8.GetBytes($message),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
    [IO.File]::WriteAllBytes($exe.FullName+'.sig',$sig)
    Write-Host "$name $hash"
} finally { $rsa.Dispose(); $key.Dispose() }
