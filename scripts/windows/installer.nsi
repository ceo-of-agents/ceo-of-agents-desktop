; Per-user, unsigned installer for CEO of Agents (no administrator rights needed).
; Built by scripts/package-win.mjs: makensis /DVERSION=... /DSRC_DIR=... /DOUT_FILE=... /DICON=... /DUNINST_LIST=... installer.nsi
; Supports /S (silent) for install and uninstall; a custom folder only through /D=<folder> (no folder page).
; The uninstaller deletes only the files the installer wrote (the generated UNINST_LIST include), never the whole
; folder, so files the user keeps next to the app survive. Keep this file ASCII.

!ifndef VERSION
  !error "Pass /DVERSION=<version>"
!endif
!ifndef SRC_DIR
  !error "Pass /DSRC_DIR=<folder with the unpacked app>"
!endif
!ifndef OUT_FILE
  !error "Pass /DOUT_FILE=<setup .exe to write>"
!endif
!ifndef ICON
  !error "Pass /DICON=<icon.ico>"
!endif

!ifndef UNINST_LIST
  !error "Pass /DUNINST_LIST=<generated include with Delete and RMDir lines>"
!endif

!define APP_NAME "CEO of Agents"
!define APP_EXE "CEO of Agents.exe"
!define PUBLISHER "CEO of Agents contributors"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CEOOfAgents"

Unicode true
Name "${APP_NAME}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "Software\CEOOfAgents" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ManifestDPIAware true
BrandingText "${APP_NAME} ${VERSION}"

!include "MUI2.nsh"
!include "LogicLib.nsh"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Run ${APP_NAME}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

; Closes a running app: asks first, except in silent mode (default answer OK).
!macro CloseRunningApp
  nsExec::ExecToStack 'cmd /c tasklist /FI "IMAGENAME eq ${APP_EXE}" /NH | find /I "${APP_EXE}"'
  Pop $0
  Pop $1
  ${If} $0 == 0
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "${APP_NAME} is running. Click OK to close it and continue." /SD IDOK IDOK +2
    Abort
    nsExec::Exec 'taskkill /F /T /IM "${APP_EXE}"'
    Pop $0
    Sleep 1500
  ${EndIf}
!macroend

Section "Install"
  !insertmacro CloseRunningApp
  SetOutPath "$INSTDIR"
  File /r "${SRC_DIR}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "Software\CEOOfAgents" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  !insertmacro CloseRunningApp
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"
  !include "${UNINST_LIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\CEOOfAgents"
SectionEnd
