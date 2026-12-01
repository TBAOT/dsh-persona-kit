@echo off
setlocal

REM Move this session into another workspace.
REM Close DeepSeek Harness completely (window AND tray) before running this.
REM ASCII-only on purpose: a UTF-8 .cmd with Chinese breaks cmd.exe line parsing.

cd /d "%~dp0"
chcp 65001 >nul

echo.
echo   Close DeepSeek Harness completely, then press any key to continue.
echo.
pause >nul

node scripts\move-session.mjs --request=move-session.request.json
if errorlevel 1 goto failed

echo.
echo Done. Reopen DeepSeek Harness and check:
echo   1) the session is listed under the target workspace
echo   2) the persona is unchanged ^(memory is continuous^)
echo.
pause
exit /b 0

:failed
echo.
echo FAILED. See the error above; backups are under %USERPROFILE%\.dsh\trash
echo.
pause
exit /b 1
