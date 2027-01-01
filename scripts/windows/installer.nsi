; Per-user, unsigned installer for CEO of Agents (no administrator rights needed).
; Built by scripts/package-win.mjs: makensis /DVERSION=... /DSRC_DIR=... /DOUT_FILE=... /DICON=... /DUNINST_LIST=... /DPYCACHE_LIST=... /DPYTHON_DEFINES=... installer.nsi
; Supports /S (silent) for install and uninstall; a custom folder only through /D=<folder> (no folder page).
; The uninstaller deletes only the files the installer wrote (the generated UNINST_LIST include), never the whole
; folder, so files the user keeps next to the app survive. Nothing is deleted recursively, and no link is followed into.
; Two kinds of folder are emptied of files the installer did not write one by one: resources\python (the shipped Python),
; only when the marker this installer writes says it is ours, and the .pyc files of the __pycache__ folders beside the
; plugin's scripts. Keep this file ASCII.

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
  !error "Pass /DPYCACHE_LIST=<generated include with one RemovePycache line per folder>"
!endif
!ifndef PYTHON_DEFINES
  !error "Pass /DPYTHON_DEFINES=<generated include with PYTHON_MARKER_LINE and STOP_PYTHON_PS>"
!endif
!include "${PYTHON_DEFINES}"

!define APP_NAME "CEO of Agents"
!define APP_EXE "CEO of Agents.exe"
!define PUBLISHER "CEO of Agents contributors"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CEOOfAgents"
!define PYTHON_DIR "$INSTDIR\resources\python"
; Says that the folder above is ours. Outside it, so that an interrupted removal keeps it.
!define PYTHON_MARKER "$INSTDIR\resources\python-installed-by-app.txt"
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

; The usual welcome text, made shorter so that the sentence on the Microsoft conditions fits on the page.
!define MUI_WELCOMEPAGE_TEXT "Setup will guide you through the installation of ${APP_NAME}.$\r$\n$\r$\nIt is recommended that you close all other applications before continuing.$\r$\n$\r$\n$_CLICK$\r$\n$\r$\nThis app includes Python and Microsoft runtime files. By installing, you agree to the Microsoft conditions in THIRD_PARTY_NOTICES.md, installed with the app and published at github.com/ceo-of-agents/ceo-of-agents-desktop."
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

; $7 = 16 for a folder that is not a link. A link (reparse point), a file and a missing path give another value.
!macro FolderKind PATH
  StrCpy $6 "${PATH}"
  System::Call 'kernel32::GetFileAttributes(t r6) i .r7'
  IntOp $7 $7 & 0x410
!macroend

; The files of one folder we know, then the folder when that leaves it empty. Never through a link.
!macro DeleteKnownFolder DIR
  !insertmacro FolderKind "${DIR}"
  ${If} $7 = 16
    Delete "${DIR}\*.*"
    RMDir "${DIR}"
  ${EndIf}
!macroend

; The .pyc files Python wrote beside the plugin's scripts (the generated PYCACHE_LIST has one line per folder).
!macro RemovePycache FOLDER
  !insertmacro FolderKind "${FOLDER}"
  ${If} $7 = 16
    !insertmacro FolderKind "${FOLDER}\__pycache__"
    ${If} $7 = 16
      Delete "${FOLDER}\__pycache__\*.pyc"
      RMDir "${FOLDER}\__pycache__"
    ${EndIf}
  ${EndIf}
!macroend

; $9 = 1 when the marker this installer writes is there: its line is checked, not only that the file exists.
!macro ReadPythonMarker
  StrCpy $9 0
  ClearErrors
  FileOpen $8 "${PYTHON_MARKER}" r
  ${IfNot} ${Errors}
    FileRead $8 $7
    FileClose $8
    ${If} $7 == "${PYTHON_MARKER_LINE}$\r$\n"
      StrCpy $9 1
    ${EndIf}
  ${EndIf}
  ClearErrors
!macroend

; Written before the files, and only where there is no resources\python yet: a folder that is already there without the
; marker is not ours, and nothing in it is ever deleted.
!macro MarkShippedPython
  ${IfNot} ${FileExists} "${PYTHON_DIR}"
    CreateDirectory "$INSTDIR\resources"
    !insertmacro FolderKind "$INSTDIR\resources"
    ${If} $7 = 16
      ClearErrors
      FileOpen $8 "${PYTHON_MARKER}" w
      ${IfNot} ${Errors}
        FileWrite $8 "${PYTHON_MARKER_LINE}$\r$\n"
        FileClose $8
      ${EndIf}
      ClearErrors
    ${EndIf}
  ${EndIf}
!macroend

; At uninstall, last: only once the folder is gone.
!macro RemovePythonMarker
  !insertmacro ReadPythonMarker
  !insertmacro FolderKind "$INSTDIR\resources"
  ${If} $7 = 16
  ${AndIf} $9 = 1
  ${AndIfNot} ${FileExists} "${PYTHON_DIR}"
    Delete "${PYTHON_MARKER}"
    RMDir "$INSTDIR\resources"
  ${EndIf}
!macroend

; Stops the processes whose executable is under the shipped Python folder (left over from a chat or a terminal). By path,
; never by name: the person's own Python is not touched. The folder reaches PowerShell in an environment variable, so no
; character of it is read as code; WMI gives the paths of 64-bit processes to this 32-bit installer too. The script is
; scripts\windows\stop-shipped-python.ps1.
!macro StopShippedPython
  ${If} $INSTDIR != ""
    StrCpy $1 "${PYTHON_DIR}\"
    System::Call 'kernel32::SetEnvironmentVariable(t "COA_PYTHON_DIR", t r1) i .r0'
    ${If} $0 <> 0
      nsExec::Exec /TIMEOUT=30000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "${STOP_PYTHON_PS}"`
      Pop $0
      System::Call 'kernel32::SetEnvironmentVariable(t "COA_PYTHON_DIR", p 0)'
    ${EndIf}
  ${EndIf}
!macroend

; Moves the files left in DIR (locked: a running program can be renamed, not deleted) to names of their own.
!macro MoveLockedFiles DIR
  !insertmacro FolderKind "${DIR}"
  ${If} $7 = 16
    FindFirst $2 $3 "${DIR}\*.*"
    ${DoWhile} $3 != ""
      ${IfNot} ${FileExists} "${DIR}\$3\*.*"
        CreateDirectory "${PYTHON_OLD_DIR}"
        !insertmacro FolderKind "${PYTHON_OLD_DIR}"
        ${If} $7 = 16
          StrCpy $4 0
          ${Do}
            IntOp $4 $4 + 1
          ${LoopWhile} ${FileExists} "${PYTHON_OLD_DIR}\$4.coa-old"
          Rename "${DIR}\$3" "${PYTHON_OLD_DIR}\$4.coa-old"
        ${EndIf}
      ${EndIf}
      FindNext $2 $3
    ${Loop}
    FindClose $2
  ${EndIf}
!macroend

; Files moved aside by an earlier run: only those, and the folder when nothing else is in it.
!macro RemoveMovedFiles
  !insertmacro FolderKind "$INSTDIR\resources"
  ${If} $7 = 16
    !insertmacro FolderKind "${PYTHON_OLD_DIR}"
    ${If} $7 = 16
      Delete "${PYTHON_OLD_DIR}\*.coa-old"
      RMDir "${PYTHON_OLD_DIR}"
    ${EndIf}
  ${EndIf}
!macroend

; The three folders of the shipped Python, the two inside first.
!macro DeletePythonFolders
  !insertmacro DeleteKnownFolder "${PYTHON_DIR}\as-python3"
  !insertmacro DeleteKnownFolder "${PYTHON_DIR}\as-python"
  !insertmacro DeleteKnownFolder "${PYTHON_DIR}"
!macroend

; Removes the shipped Python before new files are written or at uninstall, so that no file of another version stays, and
; the __pycache__ files beside the plugin's scripts. It asks for no file to be there, so an interrupted removal is
; completed by the next one. Never asks anything.
!macro RemoveShippedPython
  !insertmacro FolderKind "$INSTDIR\resources"
  ${If} $INSTDIR != ""
  ${AndIf} $7 = 16
    !insertmacro RemoveMovedFiles
    !insertmacro ReadPythonMarker
    !insertmacro FolderKind "${PYTHON_DIR}"
    ${If} $9 = 1
    ${AndIf} $7 = 16
      !insertmacro StopShippedPython
      StrCpy $5 0
      ${Do}
        !insertmacro DeletePythonFolders
        ${IfNot} ${FileExists} "${PYTHON_DIR}\*.*"
          ${ExitDo}
        ${EndIf}
        IntOp $5 $5 + 1
        Sleep 500
      ${LoopUntil} $5 >= 5
      ${If} ${FileExists} "${PYTHON_DIR}\*.*"
        !insertmacro MoveLockedFiles "${PYTHON_DIR}\as-python3"
        !insertmacro MoveLockedFiles "${PYTHON_DIR}\as-python"
        !insertmacro MoveLockedFiles "${PYTHON_DIR}"
        !insertmacro DeletePythonFolders
      ${EndIf}
    ${EndIf}
    !include "${PYCACHE_LIST}"
  ${EndIf}
  ClearErrors
!macroend

Section "Install"
  !insertmacro CloseRunningApp
  !insertmacro RemoveShippedPython
  !insertmacro MarkShippedPython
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
  !insertmacro RemovePythonMarker
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\CEOOfAgents"
SectionEnd
