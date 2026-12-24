; electron-builder includes this in the installer. Remove the keys MSP++ writes
; when "Links from Other Apps" is turned on (src/main/browser-registration.js),
; but not when an update runs the old uninstaller.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\RegisteredApplications" "MSP++"
    DeleteRegKey HKCU "Software\MSPPlusPlus"
    DeleteRegKey HKCU "Software\Classes\MSPPlusPlusURL"
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\MSP++"
  ${endIf}
!macroend
