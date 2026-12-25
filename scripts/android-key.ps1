# Onedaisy Note'un Android imza anahtarını bu bilgisayarda üretir (Windows PowerShell 5.1 ya da 7).
# Çalıştırma: README, "Android imza anahtarı". Hiçbir yere bir şey göndermez; iki değeri sırayla panoya kopyalar.
& {
  $ErrorActionPreference = 'Stop'
  # Uzaktan komut konsolunda pano ve sorular kullanıcıya ulaşmaz, anahtar da başka hesabın klasörüne yazılırdı.
  $remote = [Security.Principal.WindowsIdentity]::GetCurrent().IsSystem -or ([Environment]::GetCommandLineArgs() -match '^[-/]noni')
  if ($remote) {
    throw 'Bu komut uzaktan konsolda ya da SYSTEM hesabıyla çalışmaz. Kendi bilgisayarında Başlat > PowerShell penceresini açıp orada çalıştır. Hiçbir şey oluşturulmadı.'
  }
  $documents = [Environment]::GetFolderPath('MyDocuments')
  if (-not $documents) { $documents = $env:USERPROFILE } # Belgeler klasörü yoksa ya da erişilemiyorsa.
  $dir = Join-Path $documents 'Onedaisy-Note-imza'
  $pfx = Join-Path $dir 'onedaisy-note.p12'
  $txt = Join-Path $dir 'parola.txt'

  if ((Test-Path $pfx) -and (Test-Path $txt)) {
    Write-Host "Anahtar zaten var, yenisi üretilmedi: $dir" -ForegroundColor Yellow
  } elseif ((Test-Path $pfx) -or (Test-Path $txt)) {
    throw "$dir klasöründe yarım bir anahtar var. Yedeğini geri koy; emin değilsen silme."
  } else {
    New-Item -ItemType Directory -Force $dir | Out-Null
    $bytes = New-Object byte[] 24
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $password = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    $cert = New-SelfSignedCertificate -Type Custom -Subject 'CN=Onedaisy Note' -KeyAlgorithm RSA -KeyLength 4096 `
      -HashAlgorithm SHA256 -KeyUsage DigitalSignature -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(30) `
      -CertStoreLocation 'Cert:\CurrentUser\My'
    try {
      $secure = ConvertTo-SecureString $password -AsPlainText -Force
      Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $secure | Out-Null
      [IO.File]::WriteAllText($txt, $password)
    } finally {
      Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey
    }
    Write-Host "Anahtar üretildi: $dir" -ForegroundColor Green
  }

  Write-Host ''
  Write-Host 'GitHub''da "New repository secret" sayfasını aç:'
  Write-Host '  https://github.com/hakandinler27/odoo/settings/secrets/actions/new'
  Set-Clipboard ([Convert]::ToBase64String([IO.File]::ReadAllBytes($pfx)))
  Write-Host ''
  Write-Host '1) Name:   ANDROID_KEYSTORE_BASE64' -ForegroundColor Cyan
  Write-Host '   Secret: Ctrl+V (panoda), sonra Add secret'
  Read-Host 'Kaydedince Enter''a bas' | Out-Null
  Set-Clipboard ([IO.File]::ReadAllText($txt))
  Write-Host '2) Name:   ANDROID_KEYSTORE_PASSWORD' -ForegroundColor Cyan
  Write-Host '   Secret: Ctrl+V (panoda), sonra Add secret'
  Read-Host 'Kaydedince Enter''a bas' | Out-Null
  Set-Clipboard ' '
  Write-Host "Bitti. $dir klasörünü güvenli bir yere yedekle ve kimseyle paylaşma." -ForegroundColor Green
}
