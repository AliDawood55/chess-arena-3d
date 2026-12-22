param([string]$Serial='emulator-5596',[int]$Port=5097)
$ErrorActionPreference='Stop'
function Invoke-TestDevice { & "$env:ANDROID_HOME/platform-tools/adb.exe" -P $Port -s $Serial @args }
if((Invoke-TestDevice emu avd name|Select-Object -First 1).Trim() -ne 'RoyalTest'){throw 'Use isolated RoyalTest AVD'}
$runner='com.royalarena.chess.debug.test/androidx.test.runner.AndroidJUnitRunner'
try{
 foreach($layout in 'portrait','landscape','tablet'){
  if($layout -eq 'tablet'){
   Invoke-TestDevice shell wm size 1600x2400
   Invoke-TestDevice shell wm density 260
  }else{
   Invoke-TestDevice shell wm size reset
   Invoke-TestDevice shell wm density reset
  }
  $angle=[int]($layout -ne 'portrait')
  Invoke-TestDevice shell wm user-rotation lock $angle
  foreach($n in 1..5){
   $log=".tools/$layout-$n.log"
   Invoke-TestDevice shell am instrument -w -e class 'com.royalarena.chess.ProfileTest#automaticGraphics' $runner > $log
   if(!(Select-String -Quiet 'OK \(1 test\)' $log)){throw "Failed $log"}
   $summary=((Select-String 'RoyalProfile ' $log).Line -split 'RoyalProfile ')[1]|ConvertFrom-Json
   if(!$summary.royal.drawCalls){throw 'No profiler'}
   "$layout $n $($summary.loadMs) $($summary.warmMs)"
  }
 }
}finally{
 Invoke-TestDevice shell wm size reset
 Invoke-TestDevice shell wm density reset
 Invoke-TestDevice shell wm user-rotation free
}