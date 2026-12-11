param(
  [Parameter(Mandatory=$true)][string]$ExtensionId,
  [ValidateSet('Chrome','Edge','Firefox')][string]$Browser='Chrome',
  [string]$HostPath,
  [string]$YtDlpPath,
  [string]$FfmpegPath,
  [string]$RuntimePath,
  [switch]$Uninstall
)
$ErrorActionPreference='Stop'
if ($Browser -ne 'Firefox' -and $ExtensionId -notmatch '^[a-p]{32}$') { throw 'Copie o ID da extensão mostrado em Instalar o Snagly Local.' }
if ($Browser -eq 'Firefox' -and $ExtensionId -ne 'snagly@snagly-extension') { throw 'Use o ID snagly@snagly-extension no Firefox.' }
$installRoot=Join-Path $env:LOCALAPPDATA 'Snagly\Native'
$registryBase=switch($Browser) { 'Chrome' {'HKCU:\Software\Google\Chrome\NativeMessagingHosts'} 'Edge' {'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts'} 'Firefox' {'HKCU:\Software\Mozilla\NativeMessagingHosts'} }
$registryPath=Join-Path $registryBase 'com.snagly.native'
$manifestPath=Join-Path $installRoot ('com.snagly.native.'+$Browser.ToLowerInvariant()+'.json')
if($Uninstall){
  if(Test-Path -LiteralPath $registryPath){Remove-Item -LiteralPath $registryPath}
  if(Test-Path -LiteralPath $manifestPath){Remove-Item -LiteralPath $manifestPath}
  Write-Output 'Conector desregistrado. Os executáveis permanecem em AppData\Local\Snagly\Native para outros navegadores.'
  exit 0
}
function Find-Tool([string]$Provided,[string]$Name){
  if($Provided){$candidate=$Provided}else{$command=Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1;if($command){$candidate=$command.Source}}
  if(-not $candidate -or -not(Test-Path -LiteralPath $candidate -PathType Leaf)){throw "Não encontrei $Name. Informe o caminho do executável ou instale a ferramenta oficial."}
  return (Resolve-Path -LiteralPath $candidate).Path
}
if(-not $HostPath){
  $builtHost=Join-Path $PSScriptRoot 'target\release\snagly-native.exe'
  $packagedHost=Join-Path $PSScriptRoot 'snagly-native.exe'
  if(Test-Path -LiteralPath $packagedHost){$HostPath=$packagedHost}else{$HostPath=$builtHost}
}
$hostSource=Find-Tool $HostPath 'snagly-native.exe'
$ytSource=Find-Tool $YtDlpPath 'yt-dlp.exe'
$ffSource=Find-Tool $FfmpegPath 'ffmpeg.exe'
if(-not $RuntimePath){$runtime=Get-Command deno.exe,node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1;if($runtime){$RuntimePath=$runtime.Source}}
if(-not $RuntimePath){throw 'Instale Deno ou Node.js para os desafios JavaScript do YouTube e execute novamente.'}
$runtimeSource=(Resolve-Path -LiteralPath $RuntimePath).Path
$runtimeName=[System.IO.Path]::GetFileName($runtimeSource)
if($runtimeName -notin @('node.exe','deno.exe')){throw 'RuntimePath deve apontar para node.exe ou deno.exe.'}
New-Item -ItemType Directory -Path $installRoot -Force | Out-Null
foreach($pair in @(@($hostSource,'snagly-native.exe'),@($ytSource,'yt-dlp.exe'),@($ffSource,'ffmpeg.exe'),@($runtimeSource,$runtimeName))){
  $destination=Join-Path $installRoot $pair[1]
  if([System.IO.Path]::GetFullPath($pair[0]) -ne [System.IO.Path]::GetFullPath($destination)){Copy-Item -LiteralPath $pair[0] -Destination $destination -Force}
}
$notices=Join-Path $PSScriptRoot 'THIRD_PARTY_NOTICES.txt'
if(Test-Path -LiteralPath $notices){Copy-Item -LiteralPath $notices -Destination (Join-Path $installRoot 'THIRD_PARTY_NOTICES.txt') -Force}
$manifest=@{name='com.snagly.native';description='Snagly Local';path=(Join-Path $installRoot 'snagly-native.exe');type='stdio'}
if($Browser -eq 'Firefox'){$manifest.allowed_extensions=@($ExtensionId)}else{$manifest.allowed_origins=@('chrome-extension://'+$ExtensionId+'/')}
[System.IO.File]::WriteAllText($manifestPath,($manifest|ConvertTo-Json -Depth 4),[System.Text.UTF8Encoding]::new($false))
New-Item -Path $registryPath -Force | Out-Null
Set-Item -LiteralPath $registryPath -Value $manifestPath
Write-Output "Snagly Local instalado para $Browser. Recarregue a extensão e tente baixar um vídeo."
Write-Output 'Para atualizar yt-dlp/FFmpeg, execute novamente este instalador com os executáveis atualizados.'
