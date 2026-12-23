# Verify the local test certificate and the side-by-side package before making the artifact available.
param([Parameter(Mandatory)][string]$project,[Parameter(Mandatory)][string]$Address)
$ErrorActionPreference='Stop'
$private = Join-Path $env:LOCALAPPDATA 'JrujuTV\OnePlus-1.1.0'
if ((Split-Path -Parent $project) -ne $private -or (Split-Path -Leaf $project) -notmatch '^build-[a-f0-9]{32}$') { throw 'Expected a local staging build.' }
$metadata = Join-Path $private 'device-1.2.0.json'
$server = Join-Path $private "server-$Address"
$dist = Join-Path $PSScriptRoot '..\..\scratch\oneplus'
$target = Join-Path $dist 'JrujuTV-Test-1.2.0.apk'
$tools = Join-Path $env:LOCALAPPDATA 'Android\Sdk\build-tools\36.0.0'
if ($env:ANDROID_HOME) { $tools=Join-Path $env:ANDROID_HOME 'build-tools\36.0.0' }
$apksigner=Join-Path $tools 'apksigner.bat'
$apk=Join-Path $project 'signed.apk'
$pub=Join-Path $project 'signer.cer'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($apk)
try {
    $entries=@($zip.Entries | Where-Object { $_.FullName -match '^res/.+\.cer$' })
    if($entries.Count -ne 1){throw 'Expected one embedded local certificate in APK.'}
    $entry=$entries[0]
    $hash=[Security.Cryptography.SHA256]::Create()
    $stream=$entry.Open()
    try { $embedded=[BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','') }
    finally { $stream.Dispose();$hash.Dispose() }
    if ($embedded -ne (Get-FileHash -LiteralPath "$server.cer" -Algorithm SHA256).Hash) { throw 'TLS trust mismatch.' }
} finally { $zip.Dispose() }
$expected=(Get-FileHash -LiteralPath $pub -Algorithm SHA256).Hash.ToLowerInvariant()
$prod=(Get-Content -LiteralPath 'src/constants/kidsArtifact.json' -Raw | ConvertFrom-Json).certificateSha256
$verified=& $apksigner verify --min-sdk-version 28 --verbose --print-certs $apk
if ($LASTEXITCODE -ne 0 -or !($verified -match "Signer #1 certificate SHA-256 digest: $expected") -or $expected -eq $prod -or !($verified -match 'Verified using v3 scheme .*true') -or !($verified -match 'Number of signers: 1$')) {throw 'The test signer did not verify.'}
$badging=& (Join-Path $tools 'aapt.exe') dump badging $apk
if ($LASTEXITCODE -ne 0 -or !($badging -match "^package: name='com\.jrujutv\.kids\.staging' versionCode='3' versionName='1\.2\.0'") -or ($badging -match 'application-debuggable|testOnly|BIND_DEVICE_ADMIN')) {throw 'The staging package is invalid.'}
$xml=& (Join-Path $tools 'aapt.exe') dump xmltree $apk AndroidManifest.xml
if ($LASTEXITCODE -ne 0 -or !($xml -match 'networkSecurityConfig') -or ($xml -match 'onrender|BIND_DEVICE_ADMIN|GuardianAdmin|PushService|FirebaseInitProvider|ProvisionActivity|WatchActivity')) {throw 'Unexpected staging component.'}
$sha=(Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
$details=@{ip=$Address;apk=$sha;signer=$expected;cert=(Get-FileHash -LiteralPath "$server.cer" -Algorithm SHA256).Hash.ToLowerInvariant()}
if (Test-Path -LiteralPath $metadata) {
    $old = Get-Content -LiteralPath $metadata -Raw | ConvertFrom-Json
    if ($old.signer -ne $expected) { throw 'The staging signer changed. Preserve the previous installation.' }
}
[void][IO.Directory]::CreateDirectory($dist)
Copy-Item -LiteralPath $apk -Destination $target
[IO.File]::WriteAllText("$target.sha256","$sha  JrujuTV-Test-1.2.0.apk"+[Environment]::NewLine)
[IO.File]::WriteAllText($metadata,($details | ConvertTo-Json))
"Verified signed staging build. SHA-256 $sha"
"Signer SHA-256 $expected"
