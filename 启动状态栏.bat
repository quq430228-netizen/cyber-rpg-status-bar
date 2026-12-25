@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ==========================================
echo   赛博 RPG 状态栏 v2.0 本地服务启动中...
echo   启动后请手动在浏览器打开: http://127.0.0.1:8790
echo   关闭本窗口或按 Ctrl+C 即可停止服务
echo ==========================================
python server.py
pause
