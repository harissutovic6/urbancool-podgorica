@echo off
REM UrbanCool Podgorica - prodavnice, kiosci, pumpe i cesme za osvjezenje na ruti (1-2 minuta)
cd /d "%~dp0obrada"
python preuzmi_osvjezenje.py
if errorlevel 1 goto greska
echo.
echo GOTOVO. Posalji fajl web\podaci\osvjezenje.json
pause
exit /b
:greska
echo.
echo Preuzimanje nije uspjelo - uslikaj ovaj prozor i posalji ga.
pause
