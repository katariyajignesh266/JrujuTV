[CmdletBinding()]
param(
    [ValidateSet('Build','Check','Start','Emulator')][string]$Action='Start',
    [string]$Address
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$private = Join-Path $env:LOCALAPPDATA 'JrujuTV\OnePlus-1.1.0'
$dist = Join-Path $root 'scratch\oneplus'
$target = Join-Path $dist 'JrujuTV-Test-1.2.0.apk'
$metadata = Join-Path $private 'device-1.2.0.json'
$secretPath = Join-Path $private 'protected.json'
function Invoke-StageTool {
    param([string]$Program,[string[]]$Parameters)
    & $Program @Parameters
    if ($LASTEXITCODE -ne 0) { throw "Local staging step failed ($Program)." }
}
function New-StagePassword {
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $data = New-Object byte[] 32
    try { $rng.GetBytes($data); return (ConvertFrom-SecureString (ConvertTo-SecureString ([Convert]::ToBase64String($data)) -AsPlainText -Force)) }
    finally { $rng.Dispose(); [Array]::Clear($data,0,$data.Length) }
}
function Read-StagePassword([string]$Protected) {
    return ([Net.NetworkCredential]::new('', (ConvertTo-SecureString $Protected))).Password
}
function Assert-PrivateAddress([string]$Ip) {
    if ($Ip -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' -or !(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $Ip -ErrorAction SilentlyContinue)) {
        throw 'The private Wi-Fi address is unavailable. Check the test network. If the PC address changed, rebuild the separate test APK.'
    }
}
Push-Location $root
try {
    if ($Action -eq 'Build') {
        if (!$Address) { $Address = (Get-NetIPConfiguration | Where-Object { $_.InterfaceAlias -like 'Wi-Fi*' -and $_.IPv4DefaultGateway } | Select-Object -First 1).IPv4Address.IPAddress }
        Assert-PrivateAddress $Address
        if (!(Test-Path -LiteralPath $private)) {
            [void][IO.Directory]::CreateDirectory($private)
            $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
            $security = Get-Acl -LiteralPath $private
            $security.SetAccessRuleProtection($true,$false)
            $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
            Set-Acl -LiteralPath $private -AclObject $security
        }
        if (!(Test-Path -LiteralPath $secretPath)) {
            if (@(Get-ChildItem -LiteralPath $private -File -Filter '*.p12').Count) { throw 'Keep the existing credentials intact. Restore the matching protected settings first.' }
            [IO.File]::WriteAllText($secretPath,(@{sign=New-StagePassword;tls=New-StagePassword;auth=New-StagePassword} | ConvertTo-Json))
        }
    }
    $secrets = Get-Content -LiteralPath $secretPath -Raw | ConvertFrom-Json
    $signer = Join-Path $private 'test-signing.p12'
    if ($Action -eq 'Build') {
        $env:ANDROID_HOME = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
        $tools = Join-Path $env:ANDROID_HOME 'build-tools\36.0.0'
        $gradle = 'C:\Gradle\gradle-8.13\bin\gradle.bat'
        if (!(Test-Path -LiteralPath $gradle)) { $gradle = (Get-Command gradle.bat).Source }
        $server = Join-Path $private ("server-$Address")
        try {
            if (!(Test-Path -LiteralPath $signer)) {
                if (Test-Path -LiteralPath $metadata) { throw 'Existing staging signing key missing. Restore the original test key.' }
                $env:JTV_LOCAL_PASS = Read-StagePassword $secrets.sign
                Invoke-StageTool keytool @('-genkeypair','-storetype','PKCS12','-keystore',$signer,'-storepass:env','JTV_LOCAL_PASS','-alias','oneplus-test','-keyalg','RSA','-keysize','3072','-validity','3650','-dname','CN=JrujuTV Private Staging Only')
            }
            $env:JTV_LOCAL_PASS = Read-StagePassword $secrets.tls
            if (!(Test-Path -LiteralPath "$server.p12")) {
                Invoke-StageTool keytool @('-genkeypair','-storetype','PKCS12','-keystore',"$server.p12",'-storepass:env','JTV_LOCAL_PASS','-alias','local-tls','-keyalg','RSA','-keysize','3072','-validity','365','-dname','CN=JrujuTV Local Staging','-ext',"SAN=IP:$Address,IP:127.0.0.1",'-ext','EKU=serverAuth','-ext','KU=digitalSignature,keyEncipherment')
            }
            if (!(Test-Path -LiteralPath "$server.cer")) {
                Invoke-StageTool keytool @('-exportcert','-keystore',"$server.p12",'-storepass:env','JTV_LOCAL_PASS','-alias','local-tls','-file',"$server.cer")
            }
        } finally { $env:JTV_LOCAL_PASS=$null }
        $id=[guid]::NewGuid().ToString('N')
        $project=Join-Path $private "build-$id"
        Invoke-StageTool node @('scripts/oneplus/prepare.mjs',$id,$Address)
        Invoke-StageTool $gradle @('-p',$project,'--no-daemon','assembleRelease','lintRelease')
        $unsigned=@(Get-ChildItem -LiteralPath (Join-Path $project 'build\outputs\apk\release') -Filter '*-unsigned.apk')
        if ($unsigned.Count -ne 1) { throw 'Expected a unique staging assembly.' }
        $apk=Join-Path $project 'signed.apk'
        $apksigner=Join-Path $tools 'apksigner.bat'
        try {
            $env:JTV_LOCAL_PASS = Read-StagePassword $secrets.sign
            Invoke-StageTool $apksigner @('sign','--ks',$signer,'--ks-pass','env:JTV_LOCAL_PASS','--ks-key-alias','oneplus-test','--out',$apk,$unsigned[0].FullName)
            $pub=Join-Path $project 'signer.cer'
            Invoke-StageTool keytool @('-exportcert','-keystore',$signer,'-storepass:env','JTV_LOCAL_PASS','-alias','oneplus-test','-file',$pub)
        } finally { $env:JTV_LOCAL_PASS=$null }
        & (Join-Path $PSScriptRoot 'verify-apk.ps1') -project $project -Address $Address
    } else {
        $details=Get-Content -LiteralPath $metadata -Raw | ConvertFrom-Json
        if ($Action -eq 'Start') { Assert-PrivateAddress $details.ip }
        if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $details.apk) { throw 'Local test package has changed.' }
        $env:JTV_LOCAL_TLS=Read-StagePassword $secrets.tls
        $env:JTV_LOCAL_AUTH=Read-StagePassword $secrets.auth
        Invoke-StageTool node @('scripts/oneplus/server.mjs',$Action)
    }
} finally {
    $env:JTV_LOCAL_TLS=$null
    $env:JTV_LOCAL_AUTH=$null
    $env:JTV_LOCAL_PASS=$null
    Pop-Location
}
