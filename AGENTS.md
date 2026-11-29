# AGENTS.md

Contexto del proyecto para cualquier agente o persona que trabaje acá.

## Reglas aplicables

- Al iniciar, leé las reglas globales de Development Workflow (DW) en `../../development-workflow/rules/AGENTS.md`, ruta relativa a la carpeta de este `AGENTS.md`. La fuente canónica es `rules/AGENTS.md` del repositorio Development Workflow, **v0.1 aprobada el 2026-11-27**, presente en el commit `71be2ca`.
- Si el checkout de DW está en otra ubicación, resolvé `rules/AGENTS.md` desde la raíz de DW facilitada para esa sesión. La ruta relativa corresponde a la disposición de carpetas usada aquí.
- Leé este archivo y el [HANDOFF vigente](HANDOFF.md). Consultá [LEARNING](LEARNING.md) por tema cuando necesites antecedentes técnicos.

## 1. Qué es esto

**Adai POS System** es un punto de venta para despensas y comercios chicos
en Paraguay. La documentación operativa registra su uso en producción
en un local y en un solo PC. Tratá la base de ese local como datos reales.

Cubre compras, ventas comerciales, registro de comprobantes preimpresos, inventario y stock transaccional,
caja diaria, fiado, consumo propio, gastos, reportes Excel y respaldos.

### Stack

| Capa | Tecnología | Ubicación y función |
| --- | --- | --- |
| Frontend | React 19, Vite 8, React Router 7, Tailwind CSS 4, Recharts 3 | SPA ESM en `client/`. Las gráficas se cargan al abrirlas. |
| HTTP y sesión | Axios, JWT, bcryptjs | Axios usa `/api` y cierra la sesión ante un 401 fuera del login. Express verifica el JWT de 12 h, la época de sesión y el rol vigente de un usuario activo. |
| Backend | Node.js y Express 5, CommonJS | `server/index.js` monta 14 módulos de API, sirve el cliente compilado y programa respaldos. |
| Persistencia | SQLite y better-sqlite3 | `server/db.js` abre `server/adai.db` en WAL, con claves foráneas activas. Las operaciones son síncronas, con API de respaldo asíncrona. |
| Reportes y respaldos | xlsx, nodemailer, PowerShell y rclone | Exportación Excel, respaldos locales con `db.backup()`, avisos por correo y tarea independiente para Drive. |

### Estructura

- `client/src/main.jsx` y `App.jsx` montan el cliente y las rutas. `context/` lleva la sesión, `components/` incluye el menú por rol y `pages/` agrupa los módulos.
- `server/routes/`, `controllers/` y `middlewares/` exponen la API, aplican reglas de negocio y controlan el acceso. `server/services/backup.service.js` gestiona respaldos locales.
- `server/migrations/`, `server/seeders/` y `scripts/` contienen operaciones sobre datos. `iniciar.bat` inicia el servidor en Windows y [respaldos/nube](respaldos/nube/LEEME.md) documenta la tarea de Drive.
- La zona horaria es `America/Asuncion`. Usá [server/.env.example](server/.env.example) para configurar `PORT`, `JWT_SECRET` y `TZ` en el entorno que corresponda.

## 2. Comandos que deben devolver el control a la terminal

- Desde el runner del agente, arrancá el servidor en un proceso desacoplado. En PowerShell, la práctica registrada usa `Win32_Process.Create` con el directorio de trabajo `server/`. Evitá `Start-Process` con redirección a archivos en ese runner.
- Antes de arrancar, identificá la instancia de ADAI por su PID y el puerto configurado. Si ya corre la instancia del entorno de prueba que necesitás, reutilizala. Identificá y cerrá de forma ordenada únicamente el proceso ADAI autorizado cuando haga falta detenerlo.
- Verificá el arranque con un socket TCP de espera acotada, liberalo al terminar y consultá el log si falla. Usá llamadas cortas y evitá `-Wait`, `WaitForExit()` y esperas largas para procesos persistentes. Para la API, usá solicitudes con timeout.
- En Windows, preferí un `.ps1` en el directorio temporal para pruebas de API y un `.js` temporal para SQL complejo. Evitá comillas anidadas, backticks y SQL complejo en `node -e`. Usá datos de prueba y mantené scripts y copias temporales fuera del árbol del proyecto.

## 3. Cliente: dos puertos

- `localhost:5173` es el servidor de Vite en desarrollo. Sirve las fuentes y redirige `/api` al backend en `localhost:3001` según [vite.config.js](client/vite.config.js).
- Express, en `localhost:3001` con la configuración de ejemplo, sirve `client/dist`. El HTML usa `no-store` y los archivos estáticos con hash reciben `immutable`.
- Usá Vite o `npm run build:watch` en `client/` para iterar. Si cambiaste código o recursos del cliente, terminá la verificación con `npm run build` y comprobá la interfaz compilada en el puerto del backend. Reiniciá el servidor si cambió el backend.

## 4. Base de datos

- Mantené una sola instancia del servidor por base. `server/utils/instancia.unica.js` toma una reserva SQLite antes de abrir la base de trabajo. Los scripts independientes pueden abrir la base por fuera de ese control.
- Para ensayos que escriban datos, usá una base sintética o una copia de trabajo autorizada y aislada. Antes de intervenir sobre la base operativa, detené la instancia específica de ADAI y coordiná cualquier tarea de respaldo que use esa base.
- Creá snapshots de una base en uso con `db.backup()`. Para una recuperación manual autorizada, comprobá el respaldo con `PRAGMA integrity_check`, preservá el conjunto original `adai.db`, `-wal` y `-shm` que exista, y reanudá con una sola instancia. Conservá las copias forenses `*.CORRUPTA_*` y `*.REVERTIDA_*`.
- Tratá como privados la base, archivos WAL/SHM, copias forenses, respaldos, logs operativos, `.env` y credenciales de correo o Drive. Los archivos de adopción en la raíz contienen contexto apto para versionarse y omiten esos datos. Los scripts de respaldo y `.env.example` pueden versionarse.
- Al agregar columnas, actualizá el `CREATE TABLE` para bases nuevas y el `ALTER TABLE` idempotente de `db.js` para bases existentes. Revisá los índices y el plan de consultas nuevas sobre tablas voluminosas. Confirmá con el usuario cualquier migración aplicada en producción. El estado de `001_mejoras.js` figura en [HANDOFF](HANDOFF.md).

## 5. Reglas de negocio

- **Facturación.** Los precios incluyen IVA de 10 %, 5 % o exento. Usá la extracción de `calcularIVA` en guaraníes enteros y conservá el formato `establecimiento-punto_expedicion-correlativo` con siete dígitos para el correlativo. El timbrado y su vencimiento se configuran en Configuración.
- **Ventas y fiado.** Requerí una caja abierta para vender y un `cliente_id` cuando quede cualquier saldo fiado. Mantené el reparto de un pago mixto en `pago_detalle` y guardá en `monto_pagado` la parte cobrada. Contá en la deuda las ventas completadas y pendientes, tanto las totalmente fiadas como la parte fiada de las mixtas. `fiado_pagada` marca el cobro completo del saldo de la venta. Si se cambia el flujo, comprobá que `clientes.deuda_total` coincida con lo que recalcula el listado.
- **Stock.** Conservá transacciones atómicas para venta, compra, consumo y sus anulaciones, incluida la escritura de movimientos de auditoría. Llevá el stock en unidad base, convertí las presentaciones mediante `unidades_por_paquete` y preservá el costo histórico de cada detalle de venta.
- **Caja, consumo y gastos.** Conservá el descuento de gastos registrados del efectivo esperado al cierre y su registro en `caja.total_gastos`. El consumo propio se valora a costo de compra y su anulación repone stock con un movimiento de auditoría. Excluí gastos anulados. La regla documentada para el resultado diario es ventas menos costo de mercadería, gastos y consumo. Consultá [HANDOFF](HANDOFF.md) antes de cambiarla o extenderla a otros reportes.
- **Roles.** Usá los roles `admin` y `cajero`. Al modificar permisos, revisá tanto las rutas API y su middleware como el menú y las rutas de la SPA. La discrepancia actual de reportes y gastos figura en [HANDOFF](HANDOFF.md).

## 6. Convenciones de código

- Usá español para comentarios, textos de interfaz y mensajes de error. Guardá los archivos en UTF-8. La convención local para código nuevo evita emojis, con la excepción ya existente en los mensajes de arranque.
- Usá ESM con `import` en el cliente y CommonJS con `require` en el servidor.
- Para cantidades y precios decimales, usá `type="text"`, `inputMode="decimal"` y `numeroDecimal` de [validar.js](client/src/utils/validar.js). Conservá la entrada con coma o punto.
- Para búsquedas locales, usá `buscarProductos` o `buscarTexto` de [buscar.js](client/src/utils/buscar.js). Para listados SQL paginados, usá `norm()`. Si cambia la normalización de acentos y mayúsculas, sincronizá el helper del cliente con `normalizarSql` de [texto.js](server/utils/texto.js).
- Mostrá guaraníes con el formato `Gs. 1.234.567` en `es-PY`. Para timestamps del servidor, reutilizá `ahora()` de [fecha.js](server/utils/fecha.js), que devuelve `YYYY-MM-DD HH:MM:SS` en hora de Asunción.

## 7. Desarrollo y verificación

| Directorio | Comandos definidos o documentados | Uso |
| --- | --- | --- |
| `server/` y `client/` | `npm ci` en cada uno | Instalación desde los lockfiles. Node.js 24 LTS verificado en Windows. |
| `server/` | `npm run dev`, `npm start` | Express con Node. Desarrollo usa el modo watch nativo. Requieren configuración local y el módulo nativo SQLite. El arranque inicializa la base e intenta crear un respaldo. |
| `client/` | `npm run dev`, `npm run build`, `npm run build:watch`, `npm run lint`, `npm run preview` | Vite, compilación, lint y vista del build. |
| `server/` | `npm run build`, `npm run start:prod` | Compilar el cliente desde el servidor o compilarlo y luego iniciar Express. |
| `server/` | `npm run seed`, `npm run seed:prod`, `npm run migrate` | Carga de demo, inicialización de producción y migración. Escriben datos o esquema. |
| Raíz, en Windows | `iniciar.bat` | Abre una consola para ADAI y verifica `/api/ping` en el `PORT` configurado. |

- Para backend, verificá API y permisos con el entorno de prueba aislado. Un controller con `req` y `res` de prueba sirve para revisar lógica puntual, pero cargarlo puede abrir SQLite y omite los middleware de la API.
- Verificá flujos de stock y fiado con alta y anulación, y cotejá saldos, movimientos e integridad de la copia después de operaciones sobre datos.
- `npm test` en `server/` ejecuta pruebas HTTP y SQLite con Node. Copia el código a una carpeta temporal, limita el backend a loopback y bloquea SMTP. Construí el cliente antes para cubrir también el build servido por Express.

## Finanzas y mantenimiento

- Las ventas comerciales no emiten comprobantes fiscales. El registro
  preimpreso requiere autorización del comercio, vigencia y rango de la serie.
  Conservá la versión de configuración asociada a cada comprobante.
- Los movimientos monetarios tienen sesión, medio, actor y referencia de
  negocio. Compensá un movimiento solo después de confirmar que se devolvió
  efectivamente el dinero. Los cierres nuevos se leen de la foto persistida.
- Las operaciones de escritura críticas requieren Idempotency-Key UUID v4.
  Verificá la autorización vigente antes de responder un replay y guardá
  la respuesta dentro de la misma transacción de negocio.
- El guard de instancia usa una base SQLite de reserva distinta de adai.db
  y la restauración coordina un bloqueo de mantenimiento separado con los
  lectores externos. Conservá el directorio del diario y la copia previa
  hasta verificar la recuperación. Los scripts de migración requieren
  una ventana sin instancia activa.
- Los informes usan evidencia histórica. Cuando un costo o una cantidad
  base no pueda atribuirse, marcá el resultado como indeterminado. Ejecutá
  diagnosticar-historicos.js solo sobre un snapshot autorizado fuera del
  directorio de operación.

- Las presentaciones comparten el saldo del producto. Registrá el
  equivalente en unidades de inventario al crear compras, ventas y
  reposiciones. Usá cantidades históricas al revertir una operación.
- Para ensayar actualizaciones, ejecutá `scripts/ensayar-migracion.js`
  sobre un snapshot SQLite autorizado. Conservá bases e informe fuera
  del repositorio. El inicializador admite una conexión aislada.

## 8. Commits y despliegue

- La rama habitual es `main`, con seguimiento de `origin/main`. Para commits autorizados, usá mensajes en español, con verbo de acción y el motivo del cambio cuando aporte contexto.
- Prepará y verificá el build cuando cambie el cliente. `client/dist` está ignorado y el procedimiento documentado lo recompila en el equipo del local. El alcance de una eventual entrega de binarios se decide con el usuario.
- Para una actualización autorizada en el PC del local, detené ADAI, traé la versión acordada, prepará dependencias si corresponde, compilá en `client/` si cambió el frontend y reiniciá con `iniciar.bat`. Confirmá el puerto y que la interfaz sirva el build esperado.

Los pendientes operativos y las discrepancias están en [HANDOFF](HANDOFF.md).
Los incidentes y la evidencia técnica que conviene conservar están en [LEARNING](LEARNING.md).
