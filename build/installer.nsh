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

; First page: flashing lights, before anything is installed. On Linux and Mac,
; which have no setup, the app shows it instead (src/app/flashnote.js). Silent installs and
; in-app updates never show it, and "for everyone" installs, where the wizard
; starts itself again as administrator, don't show it twice. A page that is
; skipped is still shown if someone clicks Back to it: being the first page,
; skipping it backwards would close the setup.
!macro customWelcomePage
  Var driftwaveWarned
  Page custom driftwaveFlashPage
  Function driftwaveFlashPage
    ${If} $driftwaveWarned == ""
      StrCpy $driftwaveWarned "yes"
      ${If} ${isUpdated}
      ${OrIf} ${UAC_IsInnerInstance}
        Abort
      ${EndIf}
    ${EndIf}

    !insertmacro MUI_HEADER_TEXT "Warning: Flashing Lights" "Please read this before installing Driftwave Media Player."
    nsDialogs::Create 1018
    Pop $0

    ; Windows' own yellow warning sign
    ${NSD_CreateIcon} 0 2u 21u 20u ""
    Pop $0
    System::Call 'user32::LoadIconW(p 0, p 32515) p .r1'
    SendMessage $0 ${STM_SETICON} $1 0

    CreateFont $2 "$(^Font)" "11" "700"
    ${NSD_CreateLabel} 30u 4u 270u 16u "This application contains flashing lights"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $2 0

    CreateFont $3 "$(^Font)" "9" "400"
    ${NSD_CreateLabel} 30u 26u 268u 30u "Driftwave's visualizers can flash, strobe and show fast-moving patterns. These may trigger seizures in people with photosensitive epilepsy, including people who do not know they have it."
    Pop $0
    SendMessage $0 ${WM_SETFONT} $3 0
    ${NSD_CreateLabel} 30u 62u 268u 30u "If you or anyone in your family has epilepsy or has ever had a seizure, talk to a doctor before using the visualizers."
    Pop $0
    SendMessage $0 ${WM_SETFONT} $3 0
    ${NSD_CreateLabel} 30u 90u 268u 30u "Stop right away if you feel dizzy, your vision changes, or your eyes or muscles twitch."
    Pop $0
    SendMessage $0 ${WM_SETFONT} $3 0

    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:I understand"
    nsDialogs::Show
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
