@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "ROOT=%CD%"
set "TEMP=%ROOT%\cache\tmp"
set "TMP=%TEMP%"
set "UV_CACHE_DIR=%ROOT%\cache\uv"
set "UV_PYTHON_INSTALL_DIR=%ROOT%\python"
set "UV_PYTHON_BIN_DIR=%ROOT%\tools"
set "UV_NO_CONFIG=1"
set "UV_NO_PROGRESS=1"
set "UV_LINK_MODE=copy"
set "UV_NO_PYTHON_DOWNLOADS="
set "UV_INDEX_URL=https://pypi.org/simple"
set "UV_DEFAULT_INDEX=https://pypi.org/simple"
set "UV_EXTRA_INDEX_URL="
set "UV_INDEX="
set "HF_HOME=%ROOT%\cache\hf"
for %%D in (cache cache\tmp tools models python) do if not exist "%%D" mkdir "%%D"
echo PaperPin local formula OCR for Windows x64
echo Destination: "%ROOT%"
echo [1/4] Downloading and verifying the environment manager...
if not exist "cache\uv.zip" (
  curl.exe --fail --location --retry 3 --output cache\uv.part https://github.com/astral-sh/uv/releases/download/0.8.22/uv-x86_64-pc-windows-msvc.zip || goto fail
  move /Y cache\uv.part cache\uv.zip >nul || goto fail
)
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; if ((Get-FileHash -LiteralPath 'cache\uv.zip' -Algorithm SHA256).Hash -ne '5049375aa2a5162f132b2c1cb992e25d42d47d934cab8c174dbe6f60973dcc12') {throw 'uv download checksum mismatch. Remove cache\uv.zip and retry.'}; Expand-Archive -LiteralPath 'cache\uv.zip' -DestinationPath 'tools' -Force" || goto fail
echo [2/4] Preparing isolated Python 3.12...
if not exist "runtime\Scripts\python.exe" (
  tools\uv.exe venv --managed-python --python 3.12 runtime || goto fail
)
echo [3/4] Installing offline CPU inference dependencies...
tools\uv.exe pip install --only-binary :all: --python "runtime\Scripts\python.exe" -r requirements.txt || goto fail
echo [4/4] Checking model files and testing local inference...
runtime\Scripts\python.exe -I -B setup_models.py || goto fail
echo.
echo Ready. In Zotero, open a PDF and click the formula button.
echo Choose this trusted engine folder:
echo "%ROOT%"
if /i not "%~1"=="--ci" pause
exit /b 0
:fail
echo.
echo Installation failed. Check your internet connection and free space.
echo Leave this folder in place and run Install.cmd again to retry.
if /i not "%~1"=="--ci" pause
exit /b 1
