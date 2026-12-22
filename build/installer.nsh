; Installing straight into a drive (D:\) is allowed: NSIS greys out Install for a
; drive root by default. The trailing \ is dropped, so electron-builder's own
; step then makes it D:\Driftwave Media Player instead of the bare drive.
AllowRootDirInstall true
!macro customPageAfterChangeDir
  Page custom driftwaveTidyInstDir
  Function driftwaveTidyInstDir
    StrCpy $0 $INSTDIR 1 -1
    ${If} $0 == "\"
      StrCpy $INSTDIR $INSTDIR -1
    ${EndIf}
    Abort ; nothing to show, just the fix
  FunctionEnd
!macroend

; Updating replaces the old version and makes a new desktop shortcut every time,
; silent in-app updates included. Note here if Driftwave is installed without one
; (unticked on the last page, or deleted since), so customInstall can leave it out.
!macro customInit
  Var /GLOBAL driftwaveNoShortcut
  StrCpy $driftwaveNoShortcut "false"
  ${If} "$perUserInstallationFolder$perMachineInstallationFolder" != ""
    StrCpy $driftwaveNoShortcut "true"
    SetShellVarContext all
    ${If} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
      StrCpy $driftwaveNoShortcut "false"
    ${EndIf}
    SetShellVarContext current
    ${If} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
      StrCpy $driftwaveNoShortcut "false"
    ${EndIf}
    ${If} $installMode == "all"
      SetShellVarContext all
    ${EndIf}
  ${EndIf}
!macroend

!macro driftwaveRemoveShortcut
  WinShell::UninstShortcut "$newDesktopLink"
  Delete "$newDesktopLink"
  ClearErrors
!macroend

; Last page: "Run Driftwave" plus a "Create a desktop shortcut" box. The install
; step has already made the shortcut by then (or left it out, see customInit), so
; the box starts as things are and Finish makes the desktop match it. Silent
; installs and in-app updates never show this page.
; It uses the finish page's spare "Show readme" checkbox. StartApp is
; electron-builder's own, which a custom finish page has to bring along.
!macro customFinishPage
  Function StartApp
    ${If} ${isUpdated}
      StrCpy $1 "--updated"
    ${Else}
      StrCpy $1 ""
    ${EndIf}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "driftwaveFinishNothing"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW "driftwaveFinishShow"
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE "driftwaveFinishLeave"
  !insertmacro MUI_PAGE_FINISH

  ; After the page: its variables don't exist before it
  Function driftwaveFinishShow
    ${IfNot} ${FileExists} "$newDesktopLink"
      ${NSD_Uncheck} $mui.FinishPage.ShowReadme
    ${EndIf}
  FunctionEnd

  Function driftwaveFinishLeave
    ${NSD_GetState} $mui.FinishPage.ShowReadme $0
    ${If} $0 == ${BST_CHECKED}
      ${IfNot} ${FileExists} "$newDesktopLink"
        CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
        WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
      ${EndIf}
    ${ElseIf} ${FileExists} "$newDesktopLink"
      !insertmacro driftwaveRemoveShortcut
    ${EndIf}
    ClearErrors
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  FunctionEnd

  ; The box is handled in driftwaveFinishLeave, ticked or not
  Function driftwaveFinishNothing
  FunctionEnd
!macroend

; Windows allows one Driftwave setup at a time. If another one is still running
; (often hidden, e.g. a stuck update), electron-builder's setup would just close
; without a word. Say what is going on instead. Skipped for the elevated copy
; the wizard starts itself, which is expected to find the first one running.
!macro preInit
  ${IfNot} ${UAC_IsInnerInstance}
    System::Call 'kernel32::OpenMutexW(i 0x00100000, i 0, w "${APP_GUID}") p .r0'
    ${If} $0 != 0
      System::Call 'kernel32::CloseHandle(p r0)'
      IfSilent +2
      MessageBox MB_OK|MB_ICONEXCLAMATION "Another Driftwave setup is already running, maybe hidden in the background (for example an update that got stuck).$\r$\n$\r$\nFinish or close it first: open Task Manager and end any Driftwave setup task, or restart your PC. Then run this setup again."
    ${EndIf}
  ${EndIf}
!macroend

; Registers Driftwave with Windows' "Default apps" (Settings > Apps > Default apps),
; so people can pick it as their player there. Windows never lets an app make
; itself the default; the app only opens that page. The ProgIDs match the
; fileAssociations names in package.json (test/installer.test.js checks this).
!macro customInstall
  ${If} $driftwaveNoShortcut == "true"
    !insertmacro driftwaveRemoveShortcut
  ${EndIf}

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
    ; Private mode (set by the app for this user)
    DeleteRegValue HKCU "Software\Classes\MP3 audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\MP3 audio"
    DeleteRegValue HKCU "Software\Classes\WAV audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\WAV audio"
    DeleteRegValue HKCU "Software\Classes\FLAC audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\FLAC audio"
    DeleteRegValue HKCU "Software\Classes\OGG audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\OGG audio"
    DeleteRegValue HKCU "Software\Classes\Opus audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\Opus audio"
    DeleteRegValue HKCU "Software\Classes\M4A audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\M4A audio"
    DeleteRegValue HKCU "Software\Classes\AAC audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\AAC audio"
    DeleteRegValue HKCU "Software\Classes\MP4 video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\MP4 video"
    DeleteRegValue HKCU "Software\Classes\M4V video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\M4V video"
    DeleteRegValue HKCU "Software\Classes\QuickTime video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\QuickTime video"
    DeleteRegValue HKCU "Software\Classes\Matroska video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\Matroska video"
    DeleteRegValue HKCU "Software\Classes\WebM video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\WebM video"
    DeleteRegValue HKCU "Software\Classes\AVI video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\AVI video"
    DeleteRegValue HKCU "Software\Classes\Windows Media video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\Windows Media video"
    DeleteRegValue HKCU "Software\Classes\Flash video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\Flash video"
    DeleteRegValue HKCU "Software\Classes\MPEG video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\MPEG video"
    DeleteRegValue HKCU "Software\Classes\Blu-ray video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\Blu-ray video"
    DeleteRegValue HKCU "Software\Classes\AVCHD video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\AVCHD video"
    DeleteRegValue HKCU "Software\Classes\3GP video" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\3GP video"
    DeleteRegValue HKCU "Software\Classes\Windows Media audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\Windows Media audio"
    DeleteRegValue HKCU "Software\Classes\AIFF audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\AIFF audio"
    DeleteRegValue HKCU "Software\Classes\Monkey's Audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\Monkey's Audio"
    DeleteRegValue HKCU "Software\Classes\Matroska audio" "NoRecentDocs"
    DeleteRegKey /ifempty HKCU "Software\Classes\Matroska audio"
  ${endIf}
!macroend
