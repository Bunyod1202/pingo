@echo off
chcp 65001 >nul
title Pingvin muzeyi
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js topilmadi. https://nodejs.org dan o'rnating. & pause & exit /b)
node server.mjs
pause
