# Run before build.ps1 on a Windows x64 build machine with git and uv.
# Never put the proprietary NVIDIA runtimes in this bundle.
$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Split-Path $PSScriptRoot)
$dest='build/fox-engines'
if(Test-Path $dest){throw 'Use a fresh staging folder.'}
New-Item -ItemType Directory -Path "$dest/osf" |Out-Null
$zip='build/python-3.11.9-embed-amd64.zip'
Invoke-WebRequest -Uri 'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip' -OutFile $zip
if((Get-FileHash $zip).Hash -ne '009D6BF7E3B2DDCA3D784FA09F90FE54336D5B60F0E0F305C37F400BF83CFD3B'){throw 'Unexpected Python runtime'}
Expand-Archive -LiteralPath $zip -DestinationPath "$dest/python"
if((Get-AuthenticodeSignature "$dest/python/python.exe").Status -ne 'Valid'){throw 'Python signing check failed'}
& uv pip install --no-compile --target "$dest/python/Lib" --python-version 3.11 --only-binary=:all: -r native/requirements.txt
if($LASTEXITCODE){throw 'Dependency install failed'}
Set-Content "$dest/python/python311._pth" -Value @('python311.zip','.','Lib','..','../osf') -Encoding ASCII
& git clone -q https://github.com/emilianavt/OpenSeeFace.git build/OpenSeeFace
if($LASTEXITCODE){throw 'OpenSeeFace fetch failed'}
& git -C build/OpenSeeFace checkout -q 50c09741897010faad721a218b2bbe14ecad6251
if($LASTEXITCODE){throw 'OpenSeeFace revision not found'}
foreach($item in @('LICENSE','Licenses','tracker.py','retinaface.py','remedian.py','similaritytransform.py','models')){
  Copy-Item -LiteralPath "build/OpenSeeFace/$item" -Destination "$dest/osf" -Recurse
}
Copy-Item native/*.py $dest
& "$dest/python/python.exe" -I -B -c "from worker import OpenSeeFace; OpenSeeFace()"
if($LASTEXITCODE){throw 'OpenSeeFace smoke test failed'}
