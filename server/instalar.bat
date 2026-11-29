@echo off
echo ================================
echo   Instalando Adai POS System
echo ================================

echo.
echo Instalando dependencias del servidor...
pushd "%~dp0" || exit /b 1
call npm ci || goto error

echo.
set /p MODO="Instalar con datos de ejemplo? (s/n): "
if /i "%MODO%"=="s" (
  call npm run seed || goto error
  echo Datos de ejemplo cargados.
) else (
  call npm run seed:prod || goto error
  echo Sistema listo para produccion.
)

echo.
echo Instalando dependencias del cliente...
call npm --prefix "%~dp0..\client" ci || goto error

echo.
echo Compilando frontend...
call npm run build || goto error

echo.
echo ================================
echo   Instalacion completada!
echo   Ejecuta iniciar.bat para arrancar
echo ================================
pause
popd
exit /b 0

:error
echo La instalacion no se pudo completar. Revisa el error anterior.
popd
pause
exit /b 1
