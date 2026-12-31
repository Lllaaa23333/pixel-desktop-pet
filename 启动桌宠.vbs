Option Explicit
Dim fso, shell, appDir, electronExe, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
electronExe = fso.BuildPath(appDir, "node_modules\electron\dist\electron.exe")
If Not fso.FileExists(electronExe) Then
  MsgBox "Electron not found: " & electronExe, 16, "Desktop Pet"
  WScript.Quit 1
End If
shell.CurrentDirectory = appDir
cmd = """" & electronExe & """ """ & appDir & """"
shell.Run cmd, 0, False
