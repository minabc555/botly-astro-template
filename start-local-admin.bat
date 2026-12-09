@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 站点文章后台启动器

echo ============================================
echo   站点文章后台 - 本地服务启动器
echo ============================================
echo.

rem 检查 4321 端口是否已有服务在跑
netstat -ano | findstr ":4321" | findstr "LISTENING" >nul 2>&1
if %errorlevel%==0 (
    echo [提示] 本地服务已经在运行，直接打开后台。
    start "" "http://localhost:4321/admin/index.html"
    echo.
    echo 后台已在浏览器打开。按任意键关闭本窗口。
    pause >nul
    exit /b
)

echo [提示] 正在启动本地服务，请稍候...
echo.

rem 在新窗口启动 dev 服务（关掉那个窗口就停服务）
start "Botly本地服务" /D "%~dp0" cmd /k "pnpm dev --host 127.0.0.1 --port 4321"

rem 轮询等待端口就绪，最多约 30 秒
set /a n=0
:wait
ping -n 2 127.0.0.1 >nul
netstat -ano | findstr ":4321" | findstr "LISTENING" >nul 2>&1
if %errorlevel%==0 goto ready
set /a n+=1
if %n% LSS 15 goto wait

echo [错误] 启动超时。请手动检查是否有报错窗口。
echo.
pause
exit /b

:ready
echo [成功] 本地服务已启动，正在打开后台...
start "" "http://localhost:4321/admin/index.html"
echo.
echo ============================================
echo  服务在另一个窗口运行，标题是"Botly本地服务"
echo  写文章中...
echo  · 用完想停服务，关掉那个窗口即可
echo  · 下次要用，再双击本文件即可
echo ============================================
echo.
echo 本窗口可以关闭。按任意键关闭。
pause >nul
