@echo off
REM UrbanCool Podgorica - ljeta 2013-danas: toplota i izgradjenost po godinama (za klizac godina)
REM Preuzima samo isjecak Podgorice iz svakog snimka; traje 30-60 minuta. Moze se prekinuti i ponovo pokrenuti -
REM vec preuzeti snimci se preskacu.
cd /d "%~dp0obrada"
python -m pip install -r ..\requirements.txt --quiet
python ljeta.py
if errorlevel 1 goto greska
echo.
echo GOTOVO. Posalji fajl web\podaci\ljeta.json
pause
exit /b
:greska
echo.
echo Nesto nije uspjelo - uslikaj ovaj prozor i posalji ga.
pause
