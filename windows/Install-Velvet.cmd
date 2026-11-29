@echo off
setlocal
set "SETUP=%~dp0payload\windows\setup_velvet.py"
if not exist "%SETUP%" set "SETUP=%~dp0setup_velvet.py"
where py.exe >nul 2>nul
if errorlevel 1 goto use_python
py.exe -3 "%SETUP%" %*
goto done
:use_python
where python.exe >nul 2>nul
if errorlevel 1 goto missing_python
python.exe "%SETUP%" %*
goto done
:missing_python
echo Install Python 3.10 or newer, then run this setup again.
pause
exit /b 1
:done
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" pause
exit /b %RESULT%
