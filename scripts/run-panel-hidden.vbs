' PixelForge hidden launcher, called by the Windows scheduled task.
' Task -> wscript.exe //B run-panel-hidden.vbs -> run-panel.cmd -> node server.mjs
' The window stays hidden. The script waits for the panel process, so the task
' scheduler knows whether the panel is still running.
' NOTE: keep this file ASCII-only. Non-ASCII comments break the wscript parser
' because it reads the file as ANSI (GBK) instead of UTF-8.
Option Explicit

Dim sh, fso, baseDir, cmd
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

' This file lives in <project>\scripts, so the parent folder is the project root.
baseDir = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))

If Not fso.FolderExists(fso.BuildPath(baseDir, "logs")) Then
  fso.CreateFolder fso.BuildPath(baseDir, "logs")
End If

sh.CurrentDirectory = baseDir
cmd = """" & fso.BuildPath(fso.BuildPath(baseDir, "scripts"), "run-panel.cmd") & """"
WScript.Quit sh.Run(cmd, 0, True)
