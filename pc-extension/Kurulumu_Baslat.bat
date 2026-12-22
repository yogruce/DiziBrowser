@echo off
chcp 65001 >nul
echo ========================================================
echo   DiziBrowser Watch Party (PC) - Kurulum Yardimcisi
echo ========================================================
echo.
echo 1. Tarayicinizda chrome://extensions (veya edge://extensions) aciliyor...
echo 2. Sag ustten "Gelistirici Modu"nu ACIN.
echo 3. "Paketlenmemis Oge Yukle" butonuna tiklayip bu klasoru secin:
echo    %~dp0
echo.
start "" chrome "chrome://extensions" 2>nul || start "" msedge "edge://extensions" 2>nul
explorer "%~dp0"
pause
