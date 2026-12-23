@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "PY_CMD=py -3"
py -3 -c "import sys" >nul 2>nul
if not errorlevel 1 goto serve
set "PY_CMD=python"
python -c "import sys; sys.exit(sys.version_info.major != 3)" >nul 2>nul
if not errorlevel 1 goto serve
echo Mindflow needs Python 3. Install Python 3 for Windows and run this command again.
popd
exit /b 1

:serve
%PY_CMD% dev_server.py %*
set "SERVER_EXIT=%errorlevel%"
popd
exit /b %SERVER_EXIT%
