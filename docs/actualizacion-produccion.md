# Actualizar ADAI POS en Windows

El actualizador trabaja con un commit completo que ya esté en el Git local.
Requiere Node.js 24 o posterior, npm, Git y una instalación que haya adoptado
la barrera del lanzador. Usa la ruta donde está instalado ADAI por defecto.
Para señalar otra instalación, incluí `-Instalacion "C:/ruta/adai-pos-system"`.

## Consultar y ensayar

```powershell
$version = '<hash completo aprobado>'
$snapshot = 'C:/datos-privados/respaldo-autonomo.db'
.\scripts\actualizar-produccion.ps1 -Check -Candidato $version
.\scripts\actualizar-produccion.ps1 -Check -Candidato $version -Copia $snapshot
.\scripts\actualizar-produccion.ps1 -DryRun -Candidato $version -Copia $snapshot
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
  mediante la versión instalada y el recuento real.

## Aplicar en una ventana autorizada

```powershell
.\scripts\actualizar-produccion.ps1 -Apply -Candidato $version -Confirmar $version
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

## Recuperar antes de habilitar el comercio

Si falla la candidata antes de admitir tráfico, el actualizador intenta
restablecer la base, el código y los artefactos anteriores. Si se
interrumpe y queda un diario activo, el lanzador detiene nuevos arranques
y el candidato de prueba termina al perder su canal con el actualizador.

```powershell
$versionAnterior = '<hash anterior del informe>'
.\scripts\actualizar-produccion.ps1 -Recover -Confirmar $versionAnterior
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
