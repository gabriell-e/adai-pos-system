@echo off
title Adai POS System

:: La consola de Windows usa una codificacion vieja y los acentos y los
:: simbolos de los mensajes salian rotos. Con 65001 se muestran bien.
chcp 65001 >nul

echo ================================
echo   Iniciando Adai POS System
echo ================================
echo.

if exist "%~dp0server\recuperacion-actualizacion\activa.json" (
    echo Actualizacion pendiente. Consulta el diario del actualizador.
    exit /b 1
)
pushd "%~dp0server" || exit /b 1
echo Iniciando servidor...
start "" cmd /c "title Adai POS - Servidor && npm start"
echo Esperando a que el servidor este listo...
:: Verificar si el servidor arranco
node utils/verificar-arranque.js
set "ADAI_RESULTADO=%ERRORLEVEL%"
popd
if "%ADAI_RESULTADO%"=="0" (
    echo.
    echo    Abrilo en tu navegador manualmente.
    echo.
) else (
    echo.
    echo    Revisa la consola del servidor.
    echo.
)
pause
exit /b %ADAI_RESULTADO%
