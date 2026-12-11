@echo off
REM UrbanCool Podgorica - automatski testovi (ekspertni sistem, podaci, ruta)
cd /d "%~dp0"
echo === Python: ekspertni sistem, pragovi i podaci ===
python -m unittest discover testovi -v
echo.
echo === JavaScript: zakljucivanje i ruta u pretrazivacu ===
where node >nul 2>nul && (node testovi\test_web.js) || echo Node.js nije instaliran - JavaScript testovi preskoceni.
pause
