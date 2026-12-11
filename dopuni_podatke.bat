@echo off
REM UrbanCool Podgorica - ulice, nazivi na mapi i provjera satelitske serije (traje 2-5 minuta)
cd /d "%~dp0obrada"
echo 1/3 Preuzimam ulice Podgorice (OpenStreetMap)...
python preuzmi_ulice.py
echo.
echo 2/3 Pravim nazive za mapu...
python nazivi.py
echo.
echo 3/3 Provjera: satelit i temperatura vazduha (Open-Meteo arhiva)...
python provjera.py
echo.
echo GOTOVO. Posalji ova tri fajla:
echo   podaci\ulice.json
echo   web\podaci\nazivi.json
echo   web\podaci\provjera.json
pause
