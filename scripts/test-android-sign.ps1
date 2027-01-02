<#
.SYNOPSIS
Test of android-sign-and-upload.ps1 with a throwaway key: the refusals, the signing, the checks of the certificate.

.DESCRIPTION
Makes its own key (keytool) and its own stand-in for an unsigned APK in a temporary folder, and runs the script
against them. It never touches the development key of the maintainer and never publishes anything: the tests of
`-Upload` run against a fake `gh` that only writes down what it was asked. Needs pwsh 7, keytool and the Android build-tools
(apksigner, zipalign); without them it says `n/a` (CI-16).
#>
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-Line([string]$Message) { [Console]::Out.WriteLine($Message) }

$script = Join-Path $PSScriptRoot 'android-sign-and-upload.ps1'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$tools = Get-ChildItem -LiteralPath (Join-Path $sdk 'build-tools') -Directory -ErrorAction SilentlyContinue |
  Where-Object { Test-Path (Join-Path $_.FullName 'apksigner.bat') }
$aapt2 = $tools | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'aapt2.exe' } | Where-Object { Test-Path $_ } | Select-Object -First 1
$androidJar = Get-ChildItem -Path (Join-Path $sdk 'platforms\android-*\android.jar') -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending | Select-Object -First 1
if (-not (Get-Command keytool -ErrorAction SilentlyContinue) -or -not $tools -or -not $aapt2 -or -not $androidJar) {
  Write-Line 'n/a  keytool, the Android build-tools (with aapt2) or an Android platform are missing on this machine'
  return
}

$work = Join-Path ([IO.Path]::GetTempPath()) ("android-sign-test-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$null = New-Item -ItemType Directory -Force $work
$failed = 0
function Check([string]$Name, [bool]$Ok, [string]$Detail = '') {
  if ($Ok) { Write-Line "ok   $Name" } else { Write-Line "FAIL $Name $Detail"; $script:failed++ }
}
function Run([string[]]$Arguments, [hashtable]$Env = @{}) {
  # The script in a child process: its exit code is the answer, and its environment is exactly what the test sets.
  $old = @{}
  foreach ($k in $Env.Keys) { $old[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $Env[$k]) }
  try {
    $out = & pwsh -NoProfile -File $script @Arguments 2>&1 | Out-String
    return [pscustomobject]@{ Code = $LASTEXITCODE; Out = $out }
  } finally {
    foreach ($k in $old.Keys) { [Environment]::SetEnvironmentVariable($k, $old[$k]) }
  }
}

try {
  $pass = 'test-' + [guid]::NewGuid().ToString('N')
  $ks = Join-Path $work 'throwaway.jks'
  & keytool -genkeypair -keystore $ks -alias testing-dev -keyalg RSA -keysize 2048 -validity 30 `
    -storepass $pass -keypass $pass -dname 'CN=throwaway' 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'keytool could not make the throwaway key' }
  $other = Join-Path $work 'other.jks'
  & keytool -genkeypair -keystore $other -alias testing-dev -keyalg RSA -keysize 2048 -validity 30 `
    -storepass $pass -keypass $pass -dname 'CN=other' 2>&1 | Out-Null

  # A stand-in for an unsigned APK: aapt2 links an empty app (a manifest and nothing else), which apksigner accepts.
  $apk = Join-Path $work 'unsigned.apk'
  $manifest = Join-Path $work 'AndroidManifest.xml'
  Set-Content -LiteralPath $manifest -Value '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="test.throwaway"><uses-sdk android:minSdkVersion="24"/><application/></manifest>'
  & $aapt2 link -o $apk --manifest $manifest -I $androidJar.FullName --min-sdk-version 24 --target-sdk-version 34 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $apk)) { throw 'aapt2 could not make the stand-in APK' }
  function Build-Apk([int]$VersionCode) {
    $file = Join-Path $work "unsigned-$VersionCode.apk"
    & $aapt2 link -o $file --manifest $manifest -I $androidJar.FullName --min-sdk-version 24 --target-sdk-version 34 `
      --version-code $VersionCode --version-name '0.1.0' 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "aapt2 could not make the stand-in APK $VersionCode" }
    return $file
  }

  $sha = '1234567890abcdef1234567890abcdef12345678'
  $passEnv = @{ TESTING_TEST_KEYPASS = $pass; TESTING_ANDROID_DEV_KEYSTORE = $null; TESTING_ANDROID_DEV_CERT_SHA256 = $null; NVIM_MACHINE_ROLE = 'default' }

  # The refusals come before anything slow.
  $r = Run @('-Apk', $apk, '-Sha', $sha, '-OutDir', "$work\o1") @{ TESTING_ANDROID_DEV_KEYSTORE = $null; TESTING_ANDROID_DEV_CERT_SHA256 = $null; NVIM_MACHINE_ROLE = 'default' }
  Check 'no keystore: refused with exit 2 and a message that names the variable' ($r.Code -eq 2 -and $r.Out -match 'TESTING_ANDROID_DEV_KEYSTORE') $r.Out

  $r = Run @('-Apk', $apk, '-Sha', $sha, '-Keystore', $ks, '-OutDir', "$work\o2") @{ NVIM_MACHINE_ROLE = 'workstation' }
  Check 'workstation: refused, nothing signed' ($r.Code -eq 2 -and $r.Out -match 'workstation' -and -not (Test-Path "$work\o2\testing-mobile-dev-1234567.apk")) $r.Out

  $r = Run @('-Apk', $apk, '-Sha', $sha, '-Keystore', $ks, '-OutDir', "$work\o2b") @{ NVIM_MACHINE_ROLE = 'something-else' }
  Check 'an unknown machine role: refused' ($r.Code -eq 2) $r.Out

  $inside = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')).Path 'throwaway-inside.jks'
  Copy-Item $ks $inside
  try {
    $r = Run @('-Apk', $apk, '-Sha', $sha, '-Keystore', $inside, '-OutDir', "$work\o3") @{ NVIM_MACHINE_ROLE = 'default' }
    Check 'a keystore inside the repository: refused' ($r.Code -eq 2 -and $r.Out -match 'inside this repository') $r.Out
  } finally { Remove-Item -LiteralPath $inside -Force -ErrorAction SilentlyContinue }

  # Signing with the throwaway key.
  $r = Run @('-Apk', $apk, '-Sha', $sha, '-Keystore', $ks, '-KeyEnvVar', 'TESTING_TEST_KEYPASS', '-OutDir', "$work\o4") $passEnv
  $signed = "$work\o4\testing-mobile-dev-1234567.apk"
  Check 'signs the stand-in and names it after the commit' ($r.Code -eq 0 -and (Test-Path $signed)) $r.Out
  Check 'the password is not printed' (-not ($r.Out -like "*$pass*"))
  $info = if (Test-Path "$work\o4\android.json") { Get-Content -Raw "$work\o4\android.json" | ConvertFrom-Json } else { $null }
  Check 'android.json holds the commit, the file and a 64-digit certificate checksum' `
    ($null -ne $info -and $info.commit -eq $sha -and $info.apk -eq 'testing-mobile-dev-1234567.apk' -and $info.certificate_sha256 -match '^[0-9a-f]{64}$')
  Check 'an APK without a version code gets none in android.json, not a 0' `
    ($null -ne $info -and -not $info.PSObject.Properties['version_code'])
  if ($info) {
    $sums = Get-Content "$work\o4\SHA256SUMS-android"
    $real = (Get-FileHash -Algorithm SHA256 -LiteralPath $signed).Hash.ToLowerInvariant()
    Check 'SHA256SUMS-android lists the signed file with its real checksum' ($sums -contains "$real  testing-mobile-dev-1234567.apk")
    Check 'without -Upload nothing is published and the commands are only printed' ($r.Out -match 'not published')
  }

  # The certificate check: the right one passes, a wrong keystore fails and keeps nothing.
  $cert = $info.certificate_sha256
  $r = Run @('-Apk', $apk, '-Sha', $sha, '-Keystore', $ks, '-KeyEnvVar', 'TESTING_TEST_KEYPASS', '-OutDir', "$work\o5", '-CertSha256', $cert.ToUpperInvariant()) $passEnv
  Check 'the expected certificate (any case) passes' ($r.Code -eq 0) $r.Out
  $r = Run @('-Apk', $apk, '-Sha', $sha, '-Keystore', $other, '-KeyEnvVar', 'TESTING_TEST_KEYPASS', '-OutDir', "$work\o6", '-CertSha256', $cert) $passEnv
  Check 'a wrong keystore: exit 1, the APK is not kept' ($r.Code -eq 1 -and -not (Test-Path "$work\o6\testing-mobile-dev-1234567.apk")) $r.Out
  $r = Run @('-Apk', $apk, '-Sha', $sha, '-Keystore', $ks, '-KeyEnvVar', 'TESTING_TEST_KEYPASS', '-Alias', 'nope', '-OutDir', "$work\o7") $passEnv
  Check 'a wrong alias: exit 1' ($r.Code -eq 1) $r.Out

  # -Upload with a fake gh that knows no green run: refused before anything is built or published.
  $fake = Join-Path $work 'fakebin'
  $null = New-Item -ItemType Directory -Force $fake
  Set-Content -LiteralPath (Join-Path $fake 'gh.cmd') -Value "@echo off`r`necho []`r`nexit /b 0"
  $withFake = $passEnv + @{ PATH = "$fake;$env:PATH" }
  $r = Run @('-Apk', $apk, '-Sha', $sha, '-Keystore', $ks, '-KeyEnvVar', 'TESTING_TEST_KEYPASS', '-OutDir', "$work\o8", '-Upload') $withFake
  Check '-Upload of a commit without a green CI: refused, nothing signed' `
    ($r.Code -eq 1 -and $r.Out -match 'not green' -and -not (Test-Path "$work\o8\testing-mobile-dev-1234567.apk")) $r.Out

  # The build path: a tiny repository, and a fake pnpm and cargo that write down the arguments they got, each one
  # separately. A command line that reaches a native program as one string ("install --frozen-lockfile") shows here.
  $repo = Join-Path $work 'fakerepo'
  $null = New-Item -ItemType Directory -Force (Join-Path $repo 'scripts'), (Join-Path $repo 'ui'), (Join-Path $repo 'mobile')
  Copy-Item -LiteralPath $script -Destination (Join-Path $repo 'scripts\android-sign-and-upload.ps1')
  Set-Content -LiteralPath (Join-Path $repo 'ui\package.json') -Value '{}'
  Set-Content -LiteralPath (Join-Path $repo 'mobile\Cargo.toml') -Value '[package]'
  $gitEnv = @{ GIT_AUTHOR_NAME = 't'; GIT_AUTHOR_EMAIL = 't@example.invalid'; GIT_COMMITTER_NAME = 't'; GIT_COMMITTER_EMAIL = 't@example.invalid' }
  foreach ($k in $gitEnv.Keys) { [Environment]::SetEnvironmentVariable($k, $gitEnv[$k]) }
  & git -C $repo init -q -b main
  & git -C $repo add -A
  $tree = (& git -C $repo write-tree).Trim()
  $commit = (& git -C $repo commit-tree $tree -m 'fake').Trim()
  # main has two commits, `side` branches off after the first one.
  $first = $commit
  $commit = (& git -C $repo commit-tree $tree -p $first -m 'second').Trim()
  $side = (& git -C $repo commit-tree $tree -p $first -m 'side').Trim()
  & git -C $repo update-ref refs/heads/main $commit
  & git -C $repo update-ref refs/heads/side $side
  & git -C $repo remote add origin $repo
  $calls = Join-Path $work 'calls.txt'
  # pnpm is a PowerShell script on this machine (pnpm.ps1 comes first on the PATH), and a script receives an array
  # argument as one argument: the fake is a script too, so the test sees what the real one sees.
  Set-Content -LiteralPath (Join-Path $fake 'pnpm.ps1') -Value 'Add-Content -LiteralPath $env:CALLS -Value ("pnpm [" + ($args -join "][") + "]")'
  Set-Content -LiteralPath (Join-Path $fake 'cargo.cmd') -Value ("@echo off`r`necho cargo [%~1][%~2][%~3][%~4][%~5][%~6][%~7]>>`"%CALLS%`"`r`n" +
    "type `"%~8`">>`"%CALLS%`"`r`n" +
    "mkdir gen\android\app\build\outputs\apk\universal\release 2>nul`r`n" +
    "copy /y `"%STANDIN%`" gen\android\app\build\outputs\apk\universal\release\app-universal-release-unsigned.apk >nul`r`n" +
    # A process that keeps a file of the build tree open, as a Gradle daemon does: Windows then cannot delete the folder.
    "start `"`" /b powershell -NoProfile -Command `"`$f = [IO.File]::Open('%CD%\hold.lock', 'OpenOrCreate', 'ReadWrite', 'None'); Start-Sleep 12`"`r`n" +
    "ping -n 3 127.0.0.1 >nul`r`nexit /b 0")
  $built = $passEnv + @{ PATH = "$fake;$env:PATH"; CALLS = $calls; STANDIN = (Build-Apk 100002) }
  $saved = $script
  $script = Join-Path $repo 'scripts\android-sign-and-upload.ps1'
  try {
    $r = Run @('-Keystore', $ks, '-KeyEnvVar', 'TESTING_TEST_KEYPASS', '-OutDir', "$work\o9") $built
  } finally { $script = $saved }
  $short = $commit.Substring(0, 7)
  Check 'the build path builds, signs and names the APK after the commit' ($r.Code -eq 0 -and (Test-Path "$work\o9\testing-mobile-dev-$short.apk")) $r.Out
  Check 'a build folder that Windows cannot delete is reported, and the signed APK is kept' ($r.Out -match 'could not remove') $r.Out
  $seen = if (Test-Path $calls) { @(Get-Content $calls) } else { @() }
  Check 'pnpm gets "install" and "--frozen-lockfile" as two arguments' ($seen -contains 'pnpm [install][--frozen-lockfile]') ($seen -join ' | ')
  Check 'pnpm gets "mobile:build" as one argument' ($seen -contains 'pnpm [mobile:build]') ($seen -join ' | ')
  Check 'cargo gets "tauri android build --target aarch64 --apk" as separate arguments' `
    ($seen -contains 'cargo [tauri][android][build][--target][aarch64][--apk][--config]') ($seen -join ' | ')

  # The version code: 100000 + the commits up to the newest one shared with main, in the configuration of the build, in
  # the APK and in android.json.
  $setting = ($seen | Where-Object { $_ -notmatch '^(pnpm|cargo) ' }) -join ''
  $given = try { ($setting | ConvertFrom-Json).bundle.android.versionCode } catch { $null }
  Check 'the build gets the version code 100000 + the number of commits' ($given -eq 100002) "$setting"
  $info = if (Test-Path "$work\o9\android.json") { Get-Content -Raw "$work\o9\android.json" | ConvertFrom-Json } else { $null }
  Check 'android.json holds the version code and name of the APK' `
    ($null -ne $info -and $info.version_code -eq 100002 -and $info.version_name -eq '0.1.0' -and $info.schema -eq 'testing-android-dev/1') "$info"

  # In the tiny repository from here on, with ready-made APKs. The fake gh answers from its environment.
  $script = Join-Path $repo 'scripts\android-sign-and-upload.ps1'
  Set-Content -LiteralPath (Join-Path $fake 'gh.ps1') -Value @'
Add-Content -LiteralPath $env:CALLS -Value ("gh " + ($args -join " "))
switch ("$($args[0]) $($args[1])") {
  # As GitHub: the runs of a commit are found by its full id, a short one has none.
  'run list' { if ("$args " -match '--commit [0-9a-f]{40} ') { '[{"status":"completed","conclusion":"success"}]' } else { '[]' } }
  'release view' {
    if ($env:GH_VIEW -eq 'none') { 'release not found'; exit 1 }
    if ($env:GH_VIEW -eq 'offline') { 'error connecting to api.github.com'; exit 1 }
    $env:GH_VIEW -split ','
  }
  'release download' { $env:GH_JSON }
}
exit 0
'@
  $runs = 0
  function Publish([string]$Commit, [string]$File, [string]$View, [string]$Json = '', [string[]]$More = @('-Upload')) {
    # One run with a ready-made APK: its answer, what gh was asked to change, and its folder.
    $script:runs++
    $out = "$work\p$($script:runs)"
    Remove-Item -LiteralPath $calls -Force -ErrorAction SilentlyContinue
    $r = Run (@('-Apk', $File, '-Sha', $Commit, '-Keystore', $ks, '-KeyEnvVar', 'TESTING_TEST_KEYPASS', '-OutDir', $out) + $More) `
      ($passEnv + @{ PATH = "$fake;$env:PATH"; CALLS = $calls; GH_VIEW = $View; GH_JSON = $Json })
    $asked = if (Test-Path $calls) { @(Get-Content $calls) } else { @() }
    $changed = @($asked | Where-Object { $_ -match '^gh release (create|edit|upload|delete-asset)' })
    $kept = @(Get-ChildItem -LiteralPath $out -Filter '*' -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^testing-mobile-dev|^android\.json$|^SHA256SUMS' })
    return [pscustomobject]@{ Code = $r.Code; Out = $r.Out; Changed = $changed; Kept = $kept }
  }
  $one = Build-Apk 100001
  $two = Build-Apk 100002

  $r = Publish $commit $one 'none' '' @()
  Check 'an APK with another version code than its commit: exit 1, nothing kept' `
    ($r.Code -eq 1 -and $r.Kept.Count -eq 0 -and $r.Out -match '100001' -and $r.Out -match '100002') $r.Out
  $r = Publish $side $one 'none' '' @()
  Check 'a local build of a branch gets the number of the newest commit shared with main' ($r.Code -eq 0 -and $r.Kept.Count -eq 3) $r.Out

  $r = Publish $commit $two 'none'
  Check 'the first upload: the release is made and the files go up' `
    ($r.Code -eq 0 -and @($r.Changed -match 'release upload').Count -eq 1) "$($r.Out) $($r.Changed -join ' | ')"
  $r = Publish $short $two 'none'
  Check '-Upload with the short id of the commit finds its green CI' ($r.Code -eq 0 -and @($r.Changed -match 'release upload').Count -eq 1) $r.Out
  $r = Publish $side $one 'none'
  Check '-Upload of a commit beside main: refused, nothing published' ($r.Code -eq 1 -and $r.Changed.Count -eq 0 -and $r.Out -match 'not on origin/main') $r.Out

  $older = @{ commit = $first; version_code = 100001 } | ConvertTo-Json -Compress
  $r = Publish $commit $two 'android.json,testing-mobile-dev-aaaaaaa.apk' $older
  Check 'an older published one is replaced' ($r.Code -eq 0 -and @($r.Changed -match 'release upload').Count -eq 1) $r.Out
  $r = Publish $commit $two 'android.json' (@{ commit = $first } | ConvertTo-Json -Compress)
  Check 'a published record without a version code goes by its commit' ($r.Code -eq 0 -and @($r.Changed -match 'release upload').Count -eq 1) $r.Out
  $r = Publish $commit $two 'android.json' (@{ commit = $first; version_code = 100007 } | ConvertTo-Json -Compress)
  Check 'a published higher version code: nothing is uploaded' ($r.Code -eq 1 -and $r.Changed.Count -eq 0 -and $r.Out -match '100007') $r.Out
  $r = Publish $first $one 'android.json' (@{ commit = $commit } | ConvertTo-Json -Compress)
  Check 'a published newer commit: nothing is uploaded' ($r.Code -eq 1 -and $r.Changed.Count -eq 0 -and $r.Out -match 'not an ancestor') $r.Out
  $r = Publish $first $one "testing-mobile-dev-$short.apk"
  Check 'without android.json the names of the published APKs decide' ($r.Code -eq 1 -and $r.Changed.Count -eq 0 -and $r.Out -match 'not an ancestor') $r.Out
  $r = Publish $commit $two 'offline'
  Check 'what is published cannot be read: nothing is uploaded' ($r.Code -eq 1 -and $r.Changed.Count -eq 0 -and $r.Out -match 'cannot be read') $r.Out

  # A shallow clone knows one commit and would count 1.
  $shallow = Join-Path $work 'shallow'
  & git clone -q --depth 1 ("file:///" + ($repo -replace '\\', '/')) $shallow 2>&1 | Out-Null
  $script = Join-Path $shallow 'scripts\android-sign-and-upload.ps1'
  $r = Publish $commit $two 'none'
  Check 'a shallow clone: refused, it cannot count' ($r.Code -eq 1 -and $r.Changed.Count -eq 0 -and $r.Out -match 'shallow') $r.Out
} finally {
  # The process of the last test lets go of its file after a few seconds.
  for ($i = 0; $i -lt 20 -and (Test-Path -LiteralPath $work); $i++) {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $work) { Start-Sleep -Seconds 1 }
  }
}

if ($failed -gt 0) { Write-Line "$failed check(s) failed"; exit 1 }
Write-Line 'all checks passed'
