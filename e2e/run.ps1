$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force out | Out-Null
$exe = (Get-ChildItem C:\as -Recurse -Filter ApkStart.exe | Select-Object -First 1).FullName
$data = "$env:APPDATA\apkstart"; $pkg = 'com.demo.splitgame'
$adb = (Get-ChildItem $data -Recurse -Filter adb.exe | Select-Object -First 1).FullName
function Shot($n) { Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $b = [Windows.Forms.SystemInformation]::VirtualScreen; $i = New-Object Drawing.Bitmap $b.Width, $b.Height
  $g = [Drawing.Graphics]::FromImage($i); try { $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $i.Save("$pwd\out\$n.png") } catch { "shot: $_" } }
"exe=$exe adb=$adb"
Start-Process $exe -ArgumentList "`"$pwd\e2e\demo.apkm`""
$t0 = Get-Date; $ok = $false
while (((Get-Date) - $t0).TotalMinutes -lt 20) {
  Start-Sleep 10
  if ((Test-Path "$data\apps.json") -and (Select-String -Quiet $pkg "$data\apps.json")) { $ok = $true; break }
  if (-not (Get-Process ApkStart -ErrorAction SilentlyContinue)) { 'ApkStart exited'; break }
}
"INSTALLED=$ok after $([int]((Get-Date)-$t0).TotalSeconds)s"; Shot 'after-install'
$run = $false
if ($ok) {
  Get-Content "$data\apps.json"
  Start-Process $exe -ArgumentList '--launch', $pkg
  $t1 = Get-Date
  while (((Get-Date) - $t1).TotalMinutes -lt 6) {
    Start-Sleep 5
    $m = & $adb -P 5044 devices | Select-String '^(emulator-\d+)\s+device' | Select-Object -First 1
    $s = if ($m) { $m.Matches[0].Groups[1].Value } else { '' }
    if ($s) { $p = & $adb -P 5044 -s $s shell pidof $pkg; if ($p) { $run = $true; break } }
  }
  Start-Sleep 25; Shot 'after-launch'
  "RUNNING=$run pid=$p abis=$(& $adb -P 5044 -s $s shell getprop ro.product.cpu.abilist)"
  & $adb -P 5044 -s $s shell pm path $pkg
  & $adb -P 5044 -s $s shell "dumpsys activity activities | grep ResumedActivity"
  & $adb -P 5044 -s $s shell screencap -p /sdcard/s.png; & $adb -P 5044 -s $s pull /sdcard/s.png out/android.png
}
Get-ChildItem $data -File | Where-Object Extension -in '.log', '.json' | Copy-Item -Destination out
Get-ChildItem $env:APPDATA, $env:LOCALAPPDATA, $env:TEMP -Recurse -Filter app.log -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName; Copy-Item $_.FullName out; Get-Content $_.FullName -Tail 80 -Encoding utf8 }
$o = (Get-Content "$data\apps.json" -Raw | ConvertFrom-Json).apps[0].orientation; "ORIENTATION=$o"
if ($o -ne 'landscape') { exit 1 }
if (-not $run) { exit 1 }
