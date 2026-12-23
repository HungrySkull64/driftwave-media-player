# What the PC is playing, and play/pause/skip for it, through Windows' own media
# controls (the ones behind the media keys). Run by listen.js only while "Listen to
# my PC" is on. Reads one command per line, writes one JSON line per look, and ends
# when its input closes (Driftwave quit).
$ErrorActionPreference = 'Stop'
$out = New-Object IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object Text.UTF8Encoding $false))
$out.AutoFlush = $true
$commands = New-Object IO.StreamReader([Console]::OpenStandardInput())
function Say($o) { $out.WriteLine((ConvertTo-Json $o -Compress)) }

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Await($op, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $task.Wait(3000)) { throw 'Windows took too long to answer' }
  $task.Result
}
$manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

# The app to follow: one that is playing, else the one followed so far, else
# Windows' own pick. Never Driftwave itself.
$followed = ''
function Get-Session {
  $all = @($manager.GetSessions() | Where-Object { $_ -and $_.SourceAppUserModelId -notmatch 'driftwave' })
  if (-not $all.Count) { return $null }
  $playing = @($all | Where-Object { [string]$_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' })
  $main = $manager.GetCurrentSession()
  $mainId = if ($main) { $main.SourceAppUserModelId } else { '' }
  foreach ($list in @($playing, $all)) {
    foreach ($id in @($script:followed, $mainId)) {
      foreach ($s in $list) { if ($id -and $s.SourceAppUserModelId -eq $id) { return $s } }
    }
    if ($list.Count) { return $list[0] }
  }
}

# (PowerShell can't call a Windows stream directly, so it goes through .NET's wrapper.)
$asStream = [IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1
function Get-Cover($thumb) {
  if (-not $thumb) { return $null }
  $source = Await ($thumb.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  $stream = $asStream.Invoke($null, @($source))
  $picture = New-Object IO.MemoryStream
  try {
    $part = New-Object byte[] 65536
    while (($n = $stream.Read($part, 0, $part.Length)) -gt 0) {
      $picture.Write($part, 0, $n)
      if ($picture.Length -gt 4MB) { return $null }
    }
    if ($picture.Length) { [Convert]::ToBase64String($picture.ToArray()) }
  } finally { $stream.Dispose() }
}

function Send-MediaCommand($line) {
  $s = Get-Session
  if (-not $s) { return }
  $word, $value = $line -split ' ', 2
  $op = switch ($word) {
    'toggle' { $s.TryTogglePlayPauseAsync() }
    'play' { $s.TryPlayAsync() }
    'pause' { $s.TryPauseAsync() }
    'next' { $s.TrySkipNextAsync() }
    'prev' { $s.TrySkipPreviousAsync() }
    'seek' { $s.TryChangePlaybackPositionAsync([long]([double]::Parse($value, [Globalization.CultureInfo]::InvariantCulture) * 1e7)) }
  }
  if ($op) { [void](Await $op ([bool])) }
}

$song = ''
$songAt = Get-Date
$looks = 0
function Show-State {
  $s = Get-Session
  if (-not $s) { $script:song = ''; $script:followed = ''; Say @{ app = $null }; return }
  $script:followed = $s.SourceAppUserModelId
  $info = $s.GetPlaybackInfo()
  $line = $s.GetTimelineProperties()
  $media = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $playing = [string]$info.PlaybackStatus -eq 'Playing'
  $length = ($line.EndTime - $line.StartTime).TotalSeconds
  $at = ($line.Position - $line.StartTime).TotalSeconds
  # Apps only report their position now and then: count on from the last report.
  if ($playing -and $line.LastUpdatedTime.Year -gt 2000) { $at += ([DateTimeOffset]::Now - $line.LastUpdatedTime).TotalSeconds }
  $state = @{
    app = $s.SourceAppUserModelId; title = $media.Title; artist = $media.Artist; album = $media.AlbumTitle
    playing = $playing; at = [Math]::Round([Math]::Max(0, $at), 2); length = [Math]::Round([Math]::Max(0, $length), 2)
    canSeek = [bool]$info.Controls.IsPlaybackPositionEnabled
    canNext = [bool]$info.Controls.IsNextEnabled; canPrev = [bool]$info.Controls.IsPreviousEnabled
  }
  # The cover is read once per song, and twice more shortly after: apps often
  # send it a moment later than the name.
  $now = @($state.app, $state.title, $state.artist, $state.album) -join '|'
  if ($now -ne $script:song) { $script:song = $now; $script:songAt = Get-Date; $script:looks = 0 }
  $age = ((Get-Date) - $script:songAt).TotalSeconds
  if ($script:looks -lt 3 -and $age -ge @(0, 1.2, 4)[$script:looks]) {
    $script:looks++
    try { $state.cover = Get-Cover $media.Thumbnail } catch { $state.coverError = [string]$_.Exception.Message }
  }
  Say $state
}

$next = $commands.ReadLineAsync()
while ($true) {
  if ($next.Wait(400)) {
    if ($null -eq $next.Result) { break }
    try { Send-MediaCommand $next.Result } catch { }
    $next = $commands.ReadLineAsync()
  }
  try { Show-State } catch { Say @{ error = [string]$_.Exception.Message } }
}
