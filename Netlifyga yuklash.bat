@echo off
chcp 65001 >nul
title Pingvin muzeyi - Netlifyga yuklash
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js topilmadi. https://nodejs.org dan o'rnating. & pause & exit /b)
echo.
echo  1-qadam: kutubxonalar o'rnatilmoqda...
call npm install --no-audit --no-fund
echo.
echo  2-qadam: Netlify akkauntingizga kirish (brauzer ochiladi)...
call npx -y netlify-cli login
echo.
echo  3-qadam: saytni yaratish va yuklash.
echo  Savol berilsa: "Create ^& configure a new project" ni tanlang, nomini yozing.
call npx -y netlify-cli deploy --prod
if errorlevel 1 goto xato
echo.
echo  4-qadam: admin paroli. Login: admin
echo  Birinchi marta yuklayotgan bo'lsangiz, parol o'ylab yozing.
echo  Avval qo'ygan bo'lsangiz, hech narsa yozmay Enter bosing: eski parol qoladi.
set "PW="
set /p "PW= Parol: "
if not defined PW goto tayyor
call npx -y netlify-cli env:set ADMIN_PASSWORD "%PW%"
if errorlevel 1 goto xato
echo.
echo  5-qadam: parol bilan qayta yuklanmoqda...
call npx -y netlify-cli deploy --prod
if errorlevel 1 goto xato
:tayyor
echo.
echo  Tayyor! Yuqoridagi "Production URL" — muzeyingiz manzili. Uni do'stlaringizga yuboring.
echo  Admin sayti: shu manzil oxiriga /admin qo'shiladi. Login: admin
pause
exit /b
:xato
echo.
echo  XATO: yuklash tugamadi. Yuqoridagi yozuvni suratga olib, yordam so'rang.
pause
