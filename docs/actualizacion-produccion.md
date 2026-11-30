# Actualizar ADAI POS en Windows

GitHub es el canal principal de distribución. La computadora del local ya
tiene Git y un checkout de ADAI con GitHub configurado como `origin`.
`git fetch` recibe los commits sin cambiar la instalación en uso. El
actualizador instala un hash completo aprobado después del respaldo y la
conciliación. Sustituí el uso habitual de `git pull` en producción por
este procedimiento. La instalación requiere su propia ventana autorizada.

Publicá la versión autorizada desde el repositorio de desarrollo con
`git push origin main` y comunicá el hash completo que se debe instalar.

## Recibir el commit aprobado

Requiere Node.js 24 o posterior, npm, Git y acceso a las dependencias de los
lockfiles. Ajustá las rutas. La carpeta de preparación debe ser nueva y
quedar fuera de la instalación.

```powershell
$prod = 'C:/ruta/adai-pos-system'
$prep = 'C:/ruta/adai-candidata'
$version = '<hash completo aprobado>'

$urlGithub = git -C $prod remote get-url origin
if ($LASTEXITCODE -ne 0 -or !$urlGithub) { throw 'Falta configurar origin' }
$urlGithub
git -C $prod status --short
$versionAnterior = git -C $prod rev-parse HEAD
if ($LASTEXITCODE -ne 0) { throw 'La ruta de producción no es el checkout de ADAI' }
if ($version -notmatch '^[a-f0-9]{40}$') { throw 'Indicá el hash completo aprobado' }
git -C $prod fetch origin
if ($LASTEXITCODE -ne 0) { throw 'No se pudo recibir la candidata' }
git -C $prod merge-base --is-ancestor $version origin/main
if ($LASTEXITCODE -ne 0) { throw 'El hash aprobado no está en origin/main' }

git clone --local --no-hardlinks --no-checkout -- $prod $prep
if ($LASTEXITCODE -ne 0) { throw 'No se pudo preparar el checkout separado' }
git -C $prep remote set-url origin $urlGithub
if ($LASTEXITCODE -ne 0) { throw 'No se pudo configurar GitHub en la candidata' }
git -C $prep checkout --detach $version
if ($LASTEXITCODE -ne 0 -or (git -C $prep rev-parse HEAD) -ne $version) {
    throw 'El checkout preparado no coincide con el hash aprobado'
}
npm.cmd --prefix "$prep/server" ci --engine-strict --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'No se pudieron preparar las dependencias' }
$actualizador = "$prep/scripts/actualizar-produccion.ps1"
```

Confirmá que `origin` apunta al repositorio de GitHub esperado. Si hay
cambios locales en la instalación, revisalos antes de continuar. Usá
la copia separada del actualizador con `-Instalacion $prod`, incluso si
la versión instalada todavía carece del script.

## Consultar y ensayar

```powershell
& $actualizador -Check -Instalacion $prod -Candidato $version
```

En la ventana autorizada, cerrá caja con la versión anterior y el recuento
real. Suspendé el acceso de operadores, detené ADAI normalmente y pausá la
tarea de respaldos y demás lectores de SQLite. Conservá una copia privada
de la instalación anterior y generá un snapshot nuevo con la API de SQLite,
que incluye las escrituras confirmadas en WAL.

```powershell
$privado = 'C:/datos-privados'
New-Item -ItemType Directory -Force -Path $privado | Out-Null
$snapshot = Join-Path $privado ("adai-final-{0:yyyyMMdd-HHmmss}.db" -f (Get-Date))
node "$prod/respaldos/nube/crear-respaldo.js" $snapshot
if ($LASTEXITCODE -ne 0) { throw 'Falló el respaldo verificado' }
Get-FileHash -Algorithm SHA256 -LiteralPath $snapshot
& $actualizador -Check -Instalacion $prod -Candidato $version -Copia $snapshot
if ($LASTEXITCODE -ne 0) { throw 'Check rechazó el snapshot' }
& $actualizador -DryRun -Instalacion $prod -Candidato $version -Copia $snapshot
if ($LASTEXITCODE -ne 0) { throw 'DryRun falló; revisá el informe' }
```

- `Check` comprueba el hash, la versión instalada, el estado de Git, Node,
  npm, configuración, espacio, presencia de la base y de la barrera de
  actualización, y ocupación del puerto local. Si se entrega
  un snapshot autónomo autorizado, lee una copia temporal y verifica
  integridad y cajas abiertas en esa fecha.
- `DryRun` prepara un clon local separado, instala los lockfiles, ejecuta
  lint, build y pruebas y concilia el esquema, las filas y los saldos sobre
  una copia del snapshot. Deja un informe y una candidata fuera de la
  instalación. El archivo de entrada sigue siendo la fuente del ensayo.
- El resultado `compatible_con_condiciones` requiere resolver las
  condiciones operativas del informe. Una caja abierta solo se cierra
  mediante la versión instalada y el recuento real. Continuá con
  `compatible`, cero diferencias inesperadas y rollback verificado.

## Aplicar en una ventana autorizada

```powershell
& $actualizador -Apply -Instalacion $prod -Candidato $version -Confirmar $version
```

Acordá la versión, coordiná la ventana y cerrá la caja antes de detener
ADAI. Conservá una copia privada independiente. El script prepara y
prueba el código antes de esperar la detención normal del servidor.
Si el puerto sigue activo, tenés hasta cinco minutos para cerrar ADAI
desde su consola mediante Ctrl+C en esa instancia. El script toma dos
reservas SQLite para excluir otro arranque o una tarea de backup que aún
esté usando la base. Los scripts externos versionados respetan el diario.
Si en el equipo hay otras herramientas que abren directamente SQLite,
coordiná también su pausa durante el mantenimiento.

Apply repite la comprobación de caja bajo exclusión, genera y verifica un
snapshot final con la API SQLite y ensaya las migraciones sobre ese archivo.
Concilia las filas existentes y los indicadores calculados. Conserva los
archivos operativos locales, la base original y las dependencias y build
anteriores. En un Git limpio cambia al commit exacto y activa los artefactos
ya construidos. El proceso candidato arranca con la API bloqueada mientras
el verificador comprueba el ping identificado por el cambio, el HTML y al
menos un recurso JavaScript compilado. El retiro del diario habilita el
tráfico y la programación de respaldos.

Los informes, el respaldo final y los artefactos anteriores quedan en el
directorio privado `.adai-actualizacion-*` junto a la instalación. El
informe identifica también el directorio de recuperación SQLite que
conserva los archivos originales bajo `server`. Si falla una
conciliación, revisá `ensayo.json` en ese directorio para ver las diferencias
y los bloqueos detectados. Antes de usar un
commit candidato, verificá que su código y sus migraciones sean de
confianza. El actualizador solo acepta una instalación de origen que
incluya el arranque con barrera. Para la primera adopción desde una
versión que carezca de ese mecanismo, usá el procedimiento supervisado
con cierre de caja, snapshot y ensayo documentado en HANDOFF.

Si Check indica `barrera_instalada: false`, prepará el build en `$prep`
(`npm.cmd --prefix "$prep/client" ci` y
`npm.cmd --prefix "$prep/client" run build`). Incorporá la configuración
privada y una copia del snapshot conciliado como `server/adai.db` de
la candidata separada. Con el lanzador y los respaldos detenidos,
conservá la instalación anterior completa y activá la candidata en
la ruta operativa. Arrancá con `iniciar.bat` para inicializar esa copia
de SQLite. Mantené el acceso suspendido hasta completar las comprobaciones.

## Comprobar antes de reabrir

Confirmá el hash con `git -C $prod rev-parse HEAD`, el estado
`confirmada` del informe si usaste Apply y la respuesta de
`/api/ping` en el puerto configurado. Iniciá sesión y cotejá el último
cierre, las ventas recientes, el stock y los saldos de fiado con el
control anterior. Reanudá el acceso de operadores y la tarea de
respaldo después de verificar esos controles.

## Recuperar antes de habilitar el comercio

Si falla la candidata antes de admitir tráfico, el actualizador intenta
restablecer la base, el código y los artefactos anteriores. Si se
interrumpe y queda un diario activo, el lanzador detiene nuevos arranques
y el candidato de prueba termina al perder su canal con el actualizador.

```powershell
$versionAnterior = '<hash anterior del informe>'
& $actualizador -Recover -Instalacion $prod -Confirmar $versionAnterior
```

Si la copia del lanzador dejó de estar disponible durante la recuperación,
ejecutá la copia que quedó en la etapa del informe y apunta a la misma
instalación con `-Instalacion`. Si la reserva sigue ocupada, usá el PID
del arranque controlado que figura en el informe, verificá que corresponde
a esa instalación y detené esa instancia antes de reintentar. Conservá el
diario y todas las copias hasta verificar el resultado.

Una vez habilitado el tráfico, el snapshot anterior sirve como referencia
de conciliación. Si ya hay operaciones posteriores, preservá el estado
actual, compará movimientos y acordá cómo recuperarlos antes de cualquier
reversión de datos.

Los errores operativos devuelven código de salida distinto de cero.
`DryRun` y `Apply` registran la versión anterior y candidata, las fases,
ubicación de los respaldos e informes, duración, errores y estado.
Si ejecutás PowerShell desde otro proceso, dirigí su salida a archivos.
En Windows, una captura por tubería puede quedar abierta mientras siga
ejecutándose el servidor iniciado por Apply.

## Alternativa de traslado sin acceso a GitHub

Si la computadora del local no puede conectar a GitHub, trasladá un bundle
que contenga el commit aprobado. Esta alternativa distribuye solo objetos
Git. Conservá la base, configuración privada y respaldos por separado.

```powershell
# En el repositorio de desarrollo
git bundle create 'E:/adai-candidata.bundle' main
git bundle verify 'E:/adai-candidata.bundle'

# En el local, con $prod, $prep, $version y $urlGithub definidos como arriba
git -C $prod fetch 'E:/adai-candidata.bundle' refs/heads/main:refs/adai/candidata
if ($LASTEXITCODE -ne 0) { throw 'No se pudo recibir el bundle' }
git -C $prod merge-base --is-ancestor $version refs/adai/candidata
if ($LASTEXITCODE -ne 0) { throw 'El bundle no contiene el hash aprobado' }
```

Continuá desde el checkout separado del paso **Recibir el commit
aprobado**. El respaldo, la conciliación y la instalación son los mismos.
