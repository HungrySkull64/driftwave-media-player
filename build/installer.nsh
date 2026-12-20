; Registers Driftwave with Windows' "Default apps" (Settings > Apps > Default apps),
; so people can pick it as their player there. Windows never lets an app make
; itself the default; the app only opens that page. The ProgIDs match the
; fileAssociations names in package.json (test/installer.test.js checks this).
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities" "ApplicationName" "Driftwave Media Player"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities" "ApplicationDescription" "A minimal music and video player with trippy visualizers"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".mp3" "MP3 audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".wav" "WAV audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".flac" "FLAC audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".ogg" "OGG audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".opus" "Opus audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".m4a" "M4A audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".aac" "AAC audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".mp4" "MP4 video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".m4v" "M4V video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".mov" "QuickTime video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".mkv" "Matroska video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".webm" "WebM video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".avi" "AVI video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".wmv" "Windows Media video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".flv" "Flash video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".mpg" "MPEG video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".mpeg" "MPEG video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".m2ts" "Blu-ray video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".mts" "AVCHD video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".3gp" "3GP video"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".wma" "Windows Media audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".aiff" "AIFF audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".aif" "AIFF audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".ape" "Monkey's Audio"
  WriteRegStr SHELL_CONTEXT "Software\Driftwave Media Player\Capabilities\FileAssociations" ".mka" "Matroska audio"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "Driftwave Media Player" "Software\Driftwave Media Player\Capabilities"
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey SHELL_CONTEXT "Software\Driftwave Media Player"
    DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "Driftwave Media Player"
  ${endIf}
!macroend
