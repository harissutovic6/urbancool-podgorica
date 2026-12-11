@echo off
REM UrbanCool Podgorica - preuzimanje novih satelitskih snimaka i ponovna obrada
cd /d "%~dp0"
echo Instaliram biblioteke...
python -m pip install -q -r requirements.txt
cd obrada
echo.
echo Preuzimam satelitske snimke (prvi put moze trajati 20-30 minuta)...
python preuzmi_landsat.py
echo.
echo Klasifikujem zone...
python glavni.py
echo.
echo Provjera sa temperaturom vazduha...
python provjera.py
echo.
echo GOTOVO. Sajt u folderu web je azuriran.
pause
