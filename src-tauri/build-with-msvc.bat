@echo off
REM Set MSVC env (link.exe, LIB, INCLUDE) — required because MSYS' `link`
REM otherwise shadows MSVC link.exe and breaks rustc on Windows.
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvarsall.bat" amd64 >nul
if errorlevel 1 (
    echo vcvarsall failed
    exit /b 1
)
set RUSTUP_HOME=D:\software\rust\rustup
set CARGO_HOME=D:\software\rust\cargo
set PATH=D:\software\rust\cargo\bin;%PATH%
cd /d "%~dp0"
D:\software\rust\cargo\bin\cargo.exe %*
