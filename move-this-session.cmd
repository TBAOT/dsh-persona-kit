@echo off
chcp 65001 >nul
setlocal

REM 把本会话移到插件仓库工作区（DSH 必须在关闭状态运行本脚本）
REM 用法：关掉 DeepSeek Harness 之后，双击本文件。

set SESSION=session-54284837-4b34-43ba-b351-8747044c2db0
set TARGET=C:\A\work\优质项目\dsh-persona-kit

cd /d "%~dp0"
echo.
echo   会话：%SESSION%
echo   目标工作区：%TARGET%
echo.
echo   请确认 DeepSeek Harness 已经关闭（任务栏和托盘都要退出）。
echo.
pause

node scripts\move-session.mjs --session=%SESSION% --to="%TARGET%"
if errorlevel 1 (
  echo.
  echo 迁移失败 —— 上面的错误信息里说明了原因；备份在 %%USERPROFILE%%\.dsh\trash 下。
  echo.
  pause
  exit /b 1
)

echo.
echo 完成。现在重新打开 DeepSeek Harness，确认：
echo   1) 该会话出现在「dsh-persona-kit」工作区下；
echo   2) 角色仍然是「验证角色」（记忆没有断）。
echo.
pause
