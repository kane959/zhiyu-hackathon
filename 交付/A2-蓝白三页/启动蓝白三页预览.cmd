@echo off
setlocal
pushd "%~dp0" || exit /b 1
where py.exe >nul 2>nul
if errorlevel 1 (
  python -B -X utf8 preview.py --port 0 --open %*
) else (
  py -3 -B -X utf8 preview.py --port 0 --open %*
)
set "ZHIYU_EXIT=%ERRORLEVEL%"
popd
if not "%ZHIYU_EXIT%"=="0" pause
exit /b %ZHIYU_EXIT%
