@echo off
REM UrbanCool Podgorica - ulice i nazivi na mapi (1-5 minuta)
cd /d "%~dp0obrada"
python preuzmi_ulice.py
if errorlevel 1 goto greska
python nazivi.py
echo.
echo GOTOVO. Posalji fajl web\podaci\nazivi.json
pause
exit /b
:greska
echo.
echo Preuzimanje ulica nije uspjelo - uslikaj ovaj prozor i posalji ga.
pause
