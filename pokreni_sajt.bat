@echo off
REM UrbanCool Podgorica - pokretanje sajta na ovom racunaru
cd /d "%~dp0web"
start "" http://localhost:8000
echo Sajt radi na http://localhost:8000  -  zatvori ovaj prozor da ga ugasis.
python -m http.server 8000
