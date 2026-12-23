Unicode true
!addplugindir /x86-unicode "."
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FoxVoxel"
!include "version.nsh"
Name "FoxVoxel"
OutFile "..\dist\FoxVoxel-Setup-${VERSION}-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\FoxVoxel"
RequestExecutionLevel user
SetCompressor zlib
SetDatablockOptimize on
ShowInstDetails nevershow
ShowUninstDetails nevershow
BrandingText "FoxVoxel  ${VERSION}   /   Windows x64"
VIProductVersion "${NUMVERSION}"
VIAddVersionKey "ProductName" "FoxVoxel"
VIAddVersionKey "CompanyName" "1Flick"
VIAddVersionKey "FileDescription" "FoxVoxel Setup (Windows x64)"
VIAddVersionKey "FileVersion" "${NUMVERSION}"
VIAddVersionKey "ProductVersion" "${NUMVERSION}"
VIAddVersionKey "OriginalFilename" "FoxVoxel-Setup-${VERSION}-x64.exe"
VIAddVersionKey "LegalCopyright" "FoxVoxel | 1Flick and contributors. See included licenses."
!define MUI_ICON "..\src\FoxVoxel.ico"
!define MUI_UNICON "..\src\FoxVoxel.ico"
!define MUI_ABORTWARNING
!define MUI_CUSTOMFUNCTION_GUIINIT FoxWindow
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.FoxWindow
!define MUI_WELCOMEFINISHPAGE_BITMAP "wizard.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH "FitControl"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "header.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "header.bmp"
!define MUI_BGCOLOR "080F29"
!define MUI_TEXTCOLOR "FFF4DE"
!define MUI_INSTFILESPAGE_COLORS "51E1F2 080F29"
!define MUI_WELCOMEPAGE_TITLE "$(FoxWelcome)"
!define MUI_FINISHPAGE_TITLE "$(FoxReady)"
!define MUI_FINISHPAGE_TEXT "$(FoxNext)"
!define MUI_WELCOMEPAGE_TEXT "$(WelcomeText)"
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfUpdating
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FoxWelcomeStyle
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FoxProgress
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\FoxVoxel.exe"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(DesktopLink)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION AddDesktop
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfUpdating
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FoxFinishStyle
!insertmacro MUI_PAGE_FINISH
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.FoxConfirm
!insertmacro MUI_UNPAGE_CONFIRM
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.FoxProgress
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "PortugueseBR"
LangString FoxWelcome ${LANG_ENGLISH} "Welcome to FoxVoxel"
LangString FoxWelcome ${LANG_PORTUGUESEBR} "Boas-vindas ao FoxVoxel"
LangString FoxReady ${LANG_ENGLISH} "FoxVoxel is ready!"
LangString FoxReady ${LANG_PORTUGUESEBR} "FoxVoxel instalado!"
LangString FoxNext ${LANG_ENGLISH} "Find FoxVoxel in the Start menu. Start with the fox or load a PNG skin or CPM model. Then turn on the webcam and calibrate."
LangString FoxNext ${LANG_PORTUGUESEBR} "Abra o FoxVoxel no menu Iniciar. Use a raposinha ou carregue uma skin PNG ou um modelo CPM. Depois, ligue a webcam e calibre."
LangString WelcomeText ${LANG_ENGLISH} "Install FoxVoxel for your Windows account. The app will be available in the Start menu.$\r$\n$\r$\nClose any running copy of FoxVoxel first. Your saved settings and recordings will be kept.$\r$\n$\r$\nLocation: $INSTDIR"
LangString WelcomeText ${LANG_PORTUGUESEBR} "Instale o FoxVoxel para sua conta do Windows. O aplicativo ficará disponível no menu Iniciar.$\r$\n$\r$\nFeche o FoxVoxel antes de instalar. Seus ajustes e gravações serão mantidos.$\r$\n$\r$\nPasta: $INSTDIR"
LangString DesktopLink ${LANG_ENGLISH} "Create a desktop shortcut"
LangString DesktopLink ${LANG_PORTUGUESEBR} "Criar atalho na área de trabalho"
LangString InvalidFolder ${LANG_ENGLISH} "The destination contains other files. Choose an empty folder or a previous FoxVoxel installation."
LangString InvalidFolder ${LANG_PORTUGUESEBR} "A pasta de destino contém outros arquivos. Use uma pasta vazia ou uma instalação anterior do FoxVoxel."
LangString Used ${LANG_ENGLISH} "Close FoxVoxel and try again."
LangString Used ${LANG_PORTUGUESEBR} "Feche o FoxVoxel e tente novamente."
Var LocalOnly
Var Updating
Function SkipIfUpdating
  StrCmp $Updating 1 0 +2
  Abort
FunctionEnd
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "FoxVoxel requires Windows x64." /SD IDOK
    Abort
  ${EndIf}
  StrCpy $LocalOnly 0
  StrCpy $Updating 0
  ; Only the app-managed update cache and an existing standard installation qualify.
  ; Launches from Downloads and custom installations keep the full wizard.
  StrCmp $EXEDIR "$LOCALAPPDATA\FoxVoxel\Updates\${VERSION}" 0 ordinary
  StrCmp $EXEFILE "FoxVoxel-Setup-${VERSION}-x64.exe" 0 ordinary
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\FoxVoxel" 0 ordinary
  IfFileExists "$INSTDIR\FoxVoxel.install" 0 ordinary
  IfFileExists "$INSTDIR\FoxVoxel.exe" 0 ordinary
  SetRegView 64
  ReadRegStr $1 HKCU "${KEY}" "InstallLocation"
  StrCmp $1 "$INSTDIR" 0 ordinary
  StrCpy $Updating 1
  SetAutoClose true
  ordinary:
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/NOINTEGRATION" $1
  ${IfNot} ${Errors}
    StrCpy $LocalOnly 1
  ${EndIf}
  ClearErrors
FunctionEnd
Function AddDesktop
  ${If} $LocalOnly == 0
    CreateShortcut "$DESKTOP\FoxVoxel.lnk" "$INSTDIR\FoxVoxel.exe"
  ${EndIf}
FunctionEnd
!macro CheckRunning
  IfFileExists "$INSTDIR\FoxVoxel.exe" 0 notbusy
  ClearErrors
  FileOpen $1 "$INSTDIR\FoxVoxel.exe" a
  IfErrors inuse
  FileClose $1
  Goto notbusy
  inuse:
    MessageBox MB_ICONSTOP "$(Used)" /SD IDOK
    Abort
  notbusy:
!macroend
Section "FoxVoxel"
  SetShellVarContext current
  SetRegView 64
  IfFileExists "$INSTDIR\FoxVoxel.install" ready
  IfFileExists "$INSTDIR\*.*" 0 ready
  MessageBox MB_ICONSTOP "$(InvalidFolder)" /SD IDOK
  Abort
  ready:
  StrCmp $Updating 1 0 normalcheck
  StrCpy $2 60
  waitForApp:
    ClearErrors
    FileOpen $1 "$INSTDIR\FoxVoxel.exe" a
    IfErrors stillBusy
    FileClose $1
    Goto normalcheck
  stillBusy:
    Sleep 250
    IntOp $2 $2 - 1
    IntCmp $2 0 normalcheck normalcheck waitForApp
  normalcheck:
  !insertmacro CheckRunning
  SetOverwrite on
  SetOutPath "$INSTDIR"
  File /r "..\build\payload\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  FileOpen $0 "$INSTDIR\FoxVoxel.install" w
  FileWrite $0 "FoxVoxel ${VERSION}$\r$\n"
  FileClose $0
  ${If} $LocalOnly == 0
    CreateShortcut "$SMPROGRAMS\FoxVoxel.lnk" "$INSTDIR\FoxVoxel.exe"
    WriteRegStr HKCU "${KEY}" "DisplayName" "FoxVoxel"
    WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${KEY}" "Publisher" "1Flick"
    WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\FoxVoxel.exe,0"
    WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegDWORD HKCU "${KEY}" "NoModify" 1
    WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
    ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
    WriteRegDWORD HKCU "${KEY}" "EstimatedSize" $0
  ${EndIf}
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  IfFileExists "$INSTDIR\FoxVoxel.install" +2
  Abort
  !insertmacro CheckRunning
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $0 == $INSTDIR
    Delete "$SMPROGRAMS\FoxVoxel.lnk"
    Delete "$DESKTOP\FoxVoxel.lnk"
    DeleteRegKey HKCU "${KEY}"
  ${EndIf}
  !include "manifest.nsh"
  Delete "$INSTDIR\FoxVoxel.install"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd

!macro DarkWindow
  FoxControls::Style /NOUNLOAD
  SetCtlColors $HWNDPARENT FFF4DE 080F29
  SetCtlColors $mui.Branding.Background 97AAC8 080F29
  SetCtlColors $mui.Branding.Text 97AAC8 080F29
  ; Windows 10/11 caption (COLORREF), older systems retain the system title bar.
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT,i 20,*i 1,i 4)i'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT,i 35,*i 0x00290F08,i 4)i'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT,i 36,*i 0x00DEF4FF,i 4)i'
  ClearErrors
!macroend
Function FoxWindow
  !insertmacro DarkWindow
FunctionEnd
Function un.FoxWindow
  !insertmacro DarkWindow
FunctionEnd
!macro FoxAccent Y COLOR
  Push $0
  ${NSD_CreateLabel} 0 ${Y} 100% 4 ""
  Pop $0
  SetCtlColors $0 ${COLOR} ${COLOR}
  System::Call 'USER32::SetWindowPos(p r0,p 0,i 0,i 0,i 0,i 0,i 19)'
  Pop $0
!macroend
!macro FoxSkyline
  !insertmacro FoxAccent 0 52E3F6
  !insertmacro FoxAccent -4 FF8259
!macroend
Function FoxWelcomeStyle
  !insertmacro FoxSkyline
  SetCtlColors $mui.WelcomePage.Title 51E1F2 080F29
FunctionEnd
Function FoxFinishStyle
  !insertmacro FoxSkyline
  SetCtlColors $mui.FinishPage.Title 51E1F2 080F29
  System::Call 'UXTHEME::SetWindowTheme(p$mui.FinishPage.Run,w" ",w" ")'
  System::Call 'UXTHEME::SetWindowTheme(p$mui.FinishPage.ShowReadme,w" ",w" ")'
  ClearErrors
FunctionEnd
!macro DarkProgress
  SetCtlColors $mui.InstFilesPage FFF4DE 080F29
  SetCtlColors $mui.InstFilesPage.Text FFF4DE 080F29
  SetCtlColors $mui.Header.Text 51E1F2 080F29
!macroend
Function FoxProgress
  !insertmacro DarkProgress
FunctionEnd
Function un.FoxProgress
  !insertmacro DarkProgress
FunctionEnd
Function un.FoxConfirm
  SetCtlColors $mui.UnConfirmPage FFF4DE 080F29
  SetCtlColors $mui.UnConfirmPage.Text FFF4DE 080F29
  SetCtlColors $mui.UnConfirmPage.DirectoryText FFF4DE 080F29
  SetCtlColors $mui.UnConfirmPage.Directory FFF4DE 111C3E
FunctionEnd
