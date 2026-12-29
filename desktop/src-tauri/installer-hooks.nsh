; Pinlo's own leftovers. Tauri's uninstaller already removes the
; program, its shortcuts, its uninstall entry and the "Pinlo" start-up entry,
; and the notes only when "delete app data" is ticked. An update keeps all.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ; Written by Pinlo itself, for its notifications' name and icon.
    DeleteRegKey HKCU "Software\Classes\AppUserModelId\${BUNDLEID}"
    ; Task Manager's on/off switch for the start-up entry.
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
  ${EndIf}
!macroend
