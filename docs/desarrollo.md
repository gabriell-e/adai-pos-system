# Desarrollo de ADAI POS

Detalle técnico bajo demanda. [AGENTS.md](../AGENTS.md) conserva las invariantes; este documento reúne stack, estructura, comandos y convenciones.

## Stack

| Capa | Tecnología | Uso |
| --- | --- | --- |
| Frontend | React 19, Vite 8, React Router 7, Tailwind CSS 4, Recharts 3 | SPA ESM en `client/`; las gráficas se cargan al abrirlas. |
| HTTP y sesión | Axios, JWT, bcryptjs | Axios usa `/api` y cierra sesión ante un 401 fuera del login. Express verifica JWT de 12 h, época de sesión y rol vigente. |
| Backend | Node.js 24 y Express 5, CommonJS | `server/index.js` monta la API, sirve el cliente compilado y programa respaldos. |
| Persistencia | SQLite y better-sqlite3 | `server/db.js` abre `server/adai.db` en WAL con claves foráneas activas. Operaciones síncronas; respaldo asíncrono. |
| Reportes y respaldos | xlsx, nodemailer, PowerShell y rclone | Exportación Excel, respaldos locales con `db.backup()`, avisos por correo y tarea independiente para Drive. |

La zona horaria es `America/Asuncion`. Usá [server/.env.example](../server/.env.example) para `PORT`, `JWT_SECRET` y `TZ`.

## Estructura

- `client/src/main.jsx` y `App.jsx` montan el cliente y las rutas. `context/` lleva la sesión, `components/` el menú por rol y `pages/` los módulos.
- `server/routes/`, `controllers/` y `middlewares/` exponen la API, aplican reglas de negocio y controlan el acceso. `server/services/backup.service.js` gestiona respaldos locales.
- `server/migrations/`, `server/seeders/` y `scripts/` operan sobre datos. `iniciar.bat` inicia el servidor en Windows; [respaldos/nube](../respaldos/nube/LEEME.md) documenta la tarea de Drive.

## Comandos

| Directorio | Comando | Uso |
| --- | --- | --- |
| `server/` y `client/` | `npm ci` | Instalación desde lockfiles. Node.js 24 LTS verificado en Windows. |
| `server/` | `npm run dev`, `npm start` | Express con Node; `dev` usa el modo watch nativo. |
| `client/` | `npm run dev`, `npm run build`, `npm run build:watch`, `npm run lint`, `npm run preview` | Vite, compilación, lint y vista del build. |
| `server/` | `npm run build`, `npm run start:prod` | Compilar el cliente desde el servidor o compilarlo e iniciar Express. |
| `server/` | `npm run seed`, `npm run seed:prod`, `npm run migrate` | Datos demo, inicialización de producción y migración. Escriben datos o esquema. |
| Raíz, Windows | `iniciar.bat` | Ejecuta ADAI en la misma consola y abre el navegador al verificar el puerto. Si esa instalación ya responde, abre su URL sin iniciar otro servidor. |

## Cliente: dos puertos

- `localhost:5173` es Vite en desarrollo; redirige `/api` al backend en `localhost:3001` según [vite.config.js](../client/vite.config.js).
- Express sirve `client/dist` en `localhost:3001`. El HTML usa `no-store` y los archivos con hash, `immutable`.
- Iterá con Vite o `npm run build:watch` en `client/`. Si cambió el cliente, terminá con `npm run build` y comprobá la interfaz compilada en el puerto del backend. Reiniciá el servidor si cambió el backend.

## Base de datos y migraciones

- `server/utils/instancia.unica.js` toma una reserva SQLite antes de abrir la base de trabajo. Los scripts independientes pueden abrirla fuera de ese control.
- Para ensayos que escriban datos, usá una base sintética o una copia autorizada y aislada. Antes de intervenir sobre la operativa, detené la instancia y coordiná la tarea de respaldo.
- Creá snapshots de una base en uso con `db.backup()`. En una recuperación autorizada, comprobá con `PRAGMA integrity_check`, preservá `adai.db`, `-wal` y `-shm`, y reanudá con una sola instancia. Conservá las copias `*.CORRUPTA_*` y `*.REVERTIDA_*`.
- Al agregar columnas, actualizá el `CREATE TABLE` para bases nuevas y el `ALTER TABLE` idempotente de `db.js` para existentes. Revisá índices y planes de consultas nuevas sobre tablas voluminosas. Confirmá con el usuario cualquier migración aplicada en producción.
- Los scripts de migración requieren una ventana sin instancia activa. Para ensayar, ejecutá `scripts/ensayar-migracion.js` sobre un snapshot autorizado y conservá bases e informes fuera del repositorio. El estado de `001_mejoras.js` figura en [HANDOFF](../HANDOFF.md).
- El guard usa una base SQLite de reserva distinta de `adai.db`; la restauración coordina un bloqueo de mantenimiento con los lectores externos. Conservá el diario y la copia previa hasta verificar la recuperación.

## Reglas de negocio

- El formato del comprobante es `establecimiento-punto_expedicion-correlativo`, con siete dígitos en el correlativo. El timbrado y su vencimiento se gestionan en Configuración.
- Resultado diario documentado: ventas menos costo de mercadería, gastos y consumo. Confirmá con [HANDOFF](../HANDOFF.md) antes de cambiarlo o extenderlo a otros reportes.
- Los informes usan evidencia histórica. Si un costo o una cantidad base no puede atribuirse, el resultado es indeterminado. Ejecutá `scripts/diagnosticar-historicos.js` solo sobre un snapshot autorizado fuera del directorio de operación.

## Convenciones

- Español para comentarios, interfaz y errores; UTF-8. Código nuevo sin emojis, salvo los mensajes de arranque existentes.
- ESM con `import` en el cliente y CommonJS con `require` en el servidor.
- Cantidades y precios decimales: `type="text"`, `inputMode="decimal"` y `numeroDecimal` de [validar.js](../client/src/utils/validar.js); se admite coma o punto.
- Búsquedas locales con `buscarProductos` o `buscarTexto` de [buscar.js](../client/src/utils/buscar.js); listados SQL paginados con `norm()`. Si cambia la normalización, sincronizá el helper del cliente con `normalizarSql` de [texto.js](../server/utils/texto.js).
- Guaraníes con `Gs. 1.234.567` en `es-PY`. Timestamps del servidor con `ahora()` de [fecha.js](../server/utils/fecha.js), en hora de Asunción.

## Verificación

- `npm test` en `server/` ejecuta pruebas HTTP y SQLite con Node. Copia el código a una carpeta temporal, limita el backend a loopback y bloquea SMTP. Construí el cliente antes para cubrir el build servido por Express.
- Para backend, verificá API y permisos con el entorno de prueba aislado. Un controller con `req` y `res` de prueba sirve para lógica puntual, pero cargarlo puede abrir SQLite y omite los middleware.
- Verificá flujos de stock y fiado con alta y anulación, y cotejá saldos, movimientos e integridad después de operar sobre datos.
- Desde el runner, arrancá el servidor en un proceso desacoplado (`Win32_Process.Create` con directorio `server/`); evitá `Start-Process` con redirección. Identificá PID y puerto, verificá el arranque con un socket TCP acotado y usá llamadas con timeout, sin `-Wait` ni `WaitForExit()`.
- Para pruebas de API usá un `.ps1` temporal y para SQL complejo un `.js` temporal, fuera del árbol del proyecto. Evitá comillas anidadas, backticks y SQL complejo en `node -e`.

## Entrega

- `client/dist` está ignorado; se recompila en el equipo del local. Para una actualización autorizada, detené ADAI, traé la versión acordada, prepará dependencias, compilá el cliente si cambió y reiniciá con `iniciar.bat`. Confirmá el puerto y el build servido.
- Para actualizaciones controladas, usá una candidata identificada por su hash completo, cerrá caja con la versión de origen y conservá la barrera de escrituras hasta aprobar la salud. Si el sistema ya admitió movimientos, preservalos y conciliá antes de revertir. Procedimiento y recuperación: [docs/actualizacion-produccion.md](actualizacion-produccion.md).
