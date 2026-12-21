@echo off
setlocal
set "RUNNER="
if exist "%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe" set "RUNNER=%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe"
if not defined RUNNER if exist "%ProgramFiles%\Microsoft VS Code\Code.exe" set "RUNNER=%ProgramFiles%\Microsoft VS Code\Code.exe"
if not defined RUNNER for %%I in (code.cmd) do if not "%%~$PATH:I"=="" for %%J in ("%%~$PATH:I") do if exist "%%~dpJ..\Code.exe" set "RUNNER=%%~dpJ..\Code.exe"
if not defined RUNNER for %%I in (node.exe) do set "RUNNER=%%~$PATH:I"
if not defined RUNNER (
  echo Open the source folder in VS Code and press Ctrl+Shift+B to build.
  exit /b 1
)
set "ELECTRON_RUN_AS_NODE=1"
"%RUNNER%" "%~dp0build.cjs"
exit /b %ERRORLEVEL%
