; Per-user, unsigned installer for CEO of Agents (no administrator rights needed).
; Built by scripts/package-win.mjs: makensis /DVERSION=... /DSRC_DIR=... /DOUT_FILE=... /DICON=... /DUNINST_LIST=... /DPYCACHE_LIST=... installer.nsi
; Supports /S (silent) for install and uninstall; a custom folder only through /D=<folder> (no folder page).
; The uninstaller deletes only the files the installer wrote (the generated UNINST_LIST include), never the whole
; folder, so files the user keeps next to the app survive. The two exceptions are folders only the app writes:
; resources\python (the shipped Python) and the __pycache__ folders beside the plugin's scripts. Keep this file ASCII.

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
!ifndef PYCACHE_LIST
  !error "Pass /DPYCACHE_LIST=<generated include with RMDir /r lines for __pycache__ folders>"
!endif

!define APP_NAME "CEO of Agents"
!define APP_EXE "CEO of Agents.exe"
!define PUBLISHER "CEO of Agents contributors"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CEOOfAgents"
!define PYTHON_DIR "$INSTDIR\resources\python"
; Where files that are still locked are moved, so that new ones can be written.
!define PYTHON_OLD_DIR "$INSTDIR\resources\python-old"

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

; Stops the processes whose executable is under the shipped Python folder (left over from a chat or a terminal). By path,
; never by name: the person's own Python is not touched. The folder reaches PowerShell in an environment variable, so no
; character of it is read as code; WMI gives the paths of 64-bit processes to this 32-bit installer too.
!macro StopShippedPython
  StrCpy $1 "${PYTHON_DIR}\"
  System::Call 'kernel32::SetEnvironmentVariable(t "COA_PYTHON_DIR", t r1)'
  nsExec::Exec /TIMEOUT=30000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:COA_PYTHON_DIR, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue; Wait-Process -Id $$_.ProcessId -Timeout 5 -ErrorAction SilentlyContinue }"'
  Pop $0
  System::Call 'kernel32::SetEnvironmentVariable(t "COA_PYTHON_DIR", p 0)'
!macroend

; Moves the files left in DIR (locked: a running program can be renamed, not deleted) to names of their own.
!macro MoveLockedFiles DIR
  FindFirst $2 $3 "${DIR}\*.*"
  ${DoWhile} $3 != ""
    ${IfNot} ${FileExists} "${DIR}\$3\*.*"
      CreateDirectory "${PYTHON_OLD_DIR}"
      StrCpy $4 0
      ${Do}
        IntOp $4 $4 + 1
      ${LoopWhile} ${FileExists} "${PYTHON_OLD_DIR}\$4.coa-old"
      Rename "${DIR}\$3" "${PYTHON_OLD_DIR}\$4.coa-old"
    ${EndIf}
    FindNext $2 $3
  ${Loop}
  FindClose $2
!macroend

; Files moved aside by an earlier run: only those, and the folder when nothing else is in it.
!macro RemoveMovedFiles
  Delete "${PYTHON_OLD_DIR}\*.coa-old"
  RMDir "${PYTHON_OLD_DIR}"
!macroend

; Removes the shipped Python before new files are written or at uninstall, so that no file of another version stays, and
; the __pycache__ folders beside the plugin's scripts. Never asks anything.
!macro RemoveShippedPython
  !insertmacro RemoveMovedFiles
  ${If} ${FileExists} "${PYTHON_DIR}\python3.exe"
    !insertmacro StopShippedPython
    StrCpy $5 0
    ${Do}
      RMDir /r "${PYTHON_DIR}"
      ${IfNot} ${FileExists} "${PYTHON_DIR}\*.*"
        ${ExitDo}
      ${EndIf}
      IntOp $5 $5 + 1
      Sleep 500
    ${LoopUntil} $5 >= 5
    ${If} ${FileExists} "${PYTHON_DIR}\*.*"
      !insertmacro MoveLockedFiles "${PYTHON_DIR}\as-python"
      !insertmacro MoveLockedFiles "${PYTHON_DIR}"
      RMDir "${PYTHON_DIR}\as-python"
      RMDir "${PYTHON_DIR}"
    ${EndIf}
  ${EndIf}
  !include "${PYCACHE_LIST}"
  ClearErrors
!macroend

Section "Install"
  !insertmacro CloseRunningApp
  !insertmacro RemoveShippedPython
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
  !insertmacro RemoveShippedPython
  !insertmacro RemoveMovedFiles ; before the list removes the folders above
  !include "${UNINST_LIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\CEOOfAgents"
SectionEnd
