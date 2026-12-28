@echo off
cd /d "%~dp0"
node --test tests.mjs worker-tests.mjs batch-tests.mjs cache-tests.mjs codec-tests.mjs
if errorlevel 1 goto fail
start "" "%~dp0index.html"
node bench.mjs
if errorlevel 1 goto fail
exit /b 0
:fail
pause
exit /b 1
