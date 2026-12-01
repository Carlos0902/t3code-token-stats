Set fso = CreateObject("Scripting.FileSystemObject")
winDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(winDir)
psScript = fso.BuildPath(winDir, "T3TokenHUD.ps1")

Set shell = CreateObject("WScript.Shell")
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -STA -File """ & psScript & """ -RepoRoot """ & repoRoot & """"
shell.Run cmd, 0, False
