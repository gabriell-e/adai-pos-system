# Adai POS System — LEARNING

## Dos formas de servir el cliente

Express monta la API y sirve `client/dist`. El cliente usa Axios con base `/api` y
JWT. En desarrollo Vite sirve las fuentes y envía la API al Express del puerto
3001. Por eso un cambio puede verse en Vite antes de que aparezca en Express.

`f21ecbb` registró el modo producción de un solo puerto. `1a378aa` corrigió
la interfaz vieja con HTML sin caché y caché inmutable para recursos con hash.
El import perezoso de gráficas entró en `b18ffd5`. En Windows, `iniciar.bat`
usa `chcp 65001` para mostrar los mensajes del servidor y el lanzador. El AGENTS
previo registra diferencias de visualización de los acentos y glifos según el
editor, además de bloqueos del runner por dejar el servidor en primer plano.
[Servidor](server/index.js), [Vite](client/vite.config.js),
[Axios](client/src/api/axios.js), [Dashboard](client/src/pages/dashboard/Dashboard.jsx),
[lanzador](iniciar.bat)

## SQLite en WAL, instancia y respaldo

- `a554cf5` registra un incidente de corrupción y lo atribuye a dos procesos del servidor. También documenta la recuperación con una sola instancia, preservación de la base y sus archivos laterales, y uso de un respaldo íntegro. La causa raíz y el resultado operativo se conocen por ese registro. `905d215` sí muestra el cambio que introdujo el guard de arranque. El control por PID cubre los arranques que pasan por `server/index.js`. [Esquema y conexión](server/db.js), [guard](server/utils/instancia.unica.js)
- El respaldo local usa `db.backup()`, se intenta al iniciar y se programa según la configuración. El servicio puede resumir una copia con `integrity_check` y conteos. La restauración guarda un respaldo previo, cierra la conexión, copia el archivo elegido y retira los laterales. El controlador apaga el proceso para que el siguiente inicio reabra la base. `cac80b6` incorporó los respaldos automáticos y el aviso por correo. [Servicio](server/services/backup.service.js), [controlador](server/controllers/respaldos.controller.js)
- `25b6d2b` agregó la tarea independiente para Drive. Abre la base con better-sqlite3 fuera del guard del servidor, toma un snapshot con la API de SQLite, verifica integridad y comprueba la copia remota con rclone. La coexistencia diseñada es entre el servidor y el proceso de snapshot. Los scripts de migración también abren SQLite por su cuenta, con efectos diferentes. La comprobación en la máquina del local está pendiente. [Respaldo SQLite](respaldos/nube/crear-respaldo.js), [tarea y guía](respaldos/nube/LEEME.md), [migración externa](scripts/migrar-produccion.js)
- El esquema usa DDL transaccional. Para instalaciones antiguas, `db.js` consulta `table_info` y agrega columnas ausentes antes de crear los índices dependientes. `001_mejoras.js` delega en esa inicialización. `migrar-produccion.js` recibe una ruta explícita, genera una copia SQLite íntegra y aplica su propia transacción. [Esquema](server/db.js), [migraciones y estado](HANDOFF.md)

## Venta, stock, compras y auditoría

Nueva Venta carga productos, clientes y caja activa, y envía cabecera, ítems y
reparto de pago por `POST /api/ventas`. El controlador comprueba caja abierta,
calcula factura e IVA, persiste cabecera y detalle, actualiza stock y deuda y
registra movimientos en la misma transacción. El IVA incluido se extrae con
`Math.round(subtotal / 11)` para 10 % y `Math.round(subtotal / 21)` para 5 %.
Los datos de timbrado y correlativo vienen de `configuracion`.

`300cfa7` incorporó presentaciones con stock en unidad base. Ventas y compras
convierten las cantidades con `unidades_por_paquete`. La compra incorpora stock
y puede actualizar el costo. La venta guarda `precio_compra_unitario` en el
detalle para mantener histórico el costo unitario. `98f6db0` corrigió su
conversión en ventas. Los movimientos guardan tipo, referencia y origen. La
anulación de consumo revierte stock con un movimiento `manual`.
[Nueva Venta](client/src/pages/ventas/NuevaVenta.jsx),
[ventas](server/controllers/ventas.controller.js),
[compras](server/controllers/compras.controller.js),
[consumo](server/controllers/consumo.controller.js)

## Fiado, pagos mixtos y caja

- `0079c34` habilitó que una venta mixta deje saldo fiado. Los medios son `efectivo`, `transferencia`, `qr`, `debito`, `fiado` y `mixto`. `condicion_venta` puede ser `contado` o `credito`. La venta mixta usa un arreglo de objetos `{ tipo, monto }` serializado en `pago_detalle` y guarda lo cobrado en `monto_pagado`.
- `9eb0a3c` corrigió la deuda del listado para incluir el saldo de las mixtas. El cálculo toma ventas completadas con `fiado_pagada = 0`, sumando `total` en fiados completos y `json_extract(j.value, '$.monto')` en las entradas fiadas de `json_each(v.pago_detalle)`. `j.value` contiene un objeto JSON y su conversión directa a REAL pierde el monto. Crear, cobrar y anular mantienen `clientes.deuda_total`. El listado lo recalcula. Cada cobro cancela el saldo fiado completo de la venta.
- Caja suma el efectivo cobrado, incluido su componente en ventas mixtas según el período de caja, y resta gastos registrados para obtener el esperado. La ganancia bruta usa el costo histórico de ventas. Consumo propio usa el costo de compra que devuelve el endpoint, corrección registrada en `87e0857`. Los gastos tienen estados `registrado` y `anulado`. Los cálculos que aún difieren quedan detallados en [HANDOFF](HANDOFF.md).
[Clientes](server/controllers/clientes.controller.js),
[ventas](server/controllers/ventas.controller.js),
[caja](server/controllers/caja.controller.js),
[gastos](server/controllers/gastos.controller.js),
[consumo](server/controllers/consumo.controller.js)

## Entrada local, búsquedas y fechas

La entrada de cantidades admite coma y punto con `inputMode="decimal"`.
`numeroDecimal` normaliza la coma, retira caracteres ajenos al número y
devuelve texto para que la interfaz permita seguir editando. `ef6d165`
documenta la escritura libre y la validación al confirmar en Nueva Venta.

La normalización del cliente y la del servidor usa minúsculas y elimina
acentos. En la SPA, los helpers puntúan coincidencias y el código de barras.
En SQL, `db.js` registra `norm()` para filtrar listas paginadas.
`eafb89c` registra la mejora de búsquedas con acentos. Los importes usan
`es-PY` y el helper `ahora()` usa `sv-SE` con `America/Asuncion` para
obtener marcas de tiempo ordenables. `b0c8a7c` documenta el ajuste a hora
local.
[Decimales](client/src/utils/validar.js), [búsqueda cliente](client/src/utils/buscar.js),
[texto servidor](server/utils/texto.js), [fecha](server/utils/fecha.js)


## Auditoría de noviembre de 2026

- Una comprobación de stock por renglón ignoraba los renglones anteriores
  del mismo producto. La comprobación durante la escritura, dentro de
  la transacción, cubre también presentaciones que apuntan al mismo
  producto. Una prueba fuerza un fallo en el movimiento de stock y
  comprueba que se conserven el stock, el correlativo y la deuda.
- La cantidad comprada en paquetes se convierte a unidades base. El
  costo unitario base se calcula dividiendo el costo del paquete por su
  factor. Para ventas nuevas, se conserva también la cantidad base del
  momento de la venta. Las anulaciones usan el movimiento original de
  stock cuando existe. Recalcular con la presentación actual alteraba
  históricos tras editar el tamaño del paquete.
- Para comprobar WAL, el caso de prueba fuerza un checkpoint, desactiva
  el checkpoint automático, mantiene la conexión abierta, inserta un
  registro sintético y verifica que el respaldo contiene ese registro.
  `integrity_check` confirma estructura, `foreign_key_check` detecta
  huérfanos y ambos se complementan con invariantes de negocio.
- Verificar exportaciones abriendo el libro y comparando celdas. En
  ventas, el resumen incluye el descuento de cabecera y el costo
  histórico. Un filtro por producto selecciona las ventas que lo
  contienen y conserva sus líneas completas en ambos formatos.
- Los pasos reutilizables para Development Workflow son una plantilla
  de línea base con Git y resultados reales, una prueba de integración
  con copia por lista permitida y un caso de fallo intermedio con
  aserciones sobre SQLite. Un checklist de auditoría puede exigir
  evidencia de aislamiento de archivos, red y procesos antes del primer
  arranque. Se valida reaplicándolo en otro repositorio con persistencia.


- Guardar cantidad base y costo cuando ocurre la operación permite
  reproducir su valoración aunque cambie el catálogo. Aplicar el mismo
  patrón a consumo. Para filas previas conservar el dato disponible.
  [Esquema](server/db.js)
- En pagos mixtos, probar reparto original, total cobrado, deuda
  persistida, saldo calculado y efecto de repetir el cobro. [Regresiones](server/test/pos.test.cjs)
- Una prueba de PowerShell con ejecutable local simulado permite
  comprobar hash, salidas de fallo y conservación del snapshot sin usar
  cuentas ni credenciales de Drive.


## Patrones confirmados al resolver A16–A23

- Una venta genera resultado comercial en su fecha. Una cobranza posterior
  se imputa a su propio día, medio y sesión. La anulación comercial y la
  restitución del dinero reflejan hechos distintos.
- El cierre guarda la cifra vigente y los movimientos incluidos. Una
  corrección posterior crea un ajuste enlazado para que se pueda seguir
  el dinero sin reescribir el contado histórico.
- Probar idempotencia con operaciones concurrentes, fallo antes del commit
  y reinicio. La autorización del actor y del objeto debe evaluarse antes
  de devolver una respuesta archivada.
- Inventariar todas las vías de acceso a archivos SQLite. La reserva de
  instancia debe adquirirse antes de abrir la base. Para recuperación,
  combinar exclusión de lectores con snapshots, diario y transiciones
  reanudables. Un test de interrupción de proceso tiene un alcance distinto
  de una prueba de pérdida eléctrica.
- Cantidades y costos históricos se reconstruyen solo con evidencia
  contemporánea. Un saldo fiable y un desfase respaldado son conceptos
  distintos. Mantener visibles los importes conocidos y los indeterminados.
- Confirmar por separado las reglas técnicas, la política comercial y el
  régimen fiscal acreditado del comercio.

La propuesta [Auditar software](docs/propuestas/development-workflow/auditar-software/SKILL.md)
se preparó siguiendo la separación de reglas, skill y verificación
de Development Workflow. Queda en este repositorio para revisión.

## Catálogo, módulos interactivos y ensayo de versiones

- Tratar las presentaciones como formas de expresar un saldo compartido.
  Validar el carrito sumando cantidades convertidas por producto. Probar
  dos presentaciones en la misma venta y comparar la existencia persistida
  con los renglones que siguen visibles. Una venta por caja y otra por
  unidad deben usar el mismo costo vigente por unidad del saldo común.
  Los precios de compra por presentación sirven para sugerir el importe
  de una compra y conservar su antecedente.
- La cantidad mostrada, el cálculo previo y el payload deben reflejar
  la misma edición antes de confirmar. Un test con el navegador debe
  contrastar el texto del campo con el saldo real de SQLite.
- Una intervención integrada conserva los permisos del módulo original.
  Reutilizar Compras con su costeo para una compra real y registrar
  movimientos de inventario específicos para un recuento o ingreso de
  mercadería ya adquirida. Guardar origen e idempotencia con el movimiento.
- En un pago de varias deudas, registrar cada aplicación y su referencia
  dentro de la misma transacción. Mantener la búsqueda y posición del
  listado actualizando solamente la ficha afectada.
- Ensayar el esquema mediante un inicializador con conexión inyectada,
  independientemente del arranque operativo. Comparar cantidad, huella
  de filas, estructura, saldos e integridad. Distinguir un ensayo compatible
  de una actualización autorizada. Una copia de rollback comprobada prueba
  la reversibilidad del snapshot, y la conciliación se ensaya aparte si
  ya se registraron operaciones con la versión nueva.

## El correlativo vive también fuera del POS

- Asociar manualmente el comprobante real permite que el talonario sirva
  también para operaciones externas. Reservar el número al guardar el
  comprobante, con unicidad e idempotencia en una sola transacción.
- Distinguir fecha del papel, fecha de la venta y fecha de registro. Los
  timbrados vencidos pueden tener documentos históricos válidos. La
  anulación comercial conserva el vínculo y exige tratar por separado
  una devolución de fondos y el procedimiento de corrección fiscal.
- Separar importe gravado IVA incluido, importe exento y liquidación.
  Una tasa se puede aplicar al total neto de ese grupo. Si el descuento
  atraviesa tasas distintas, conservar la incertidumbre hasta contrastar
  su distribución con el original. Las comprobaciones aritméticas y
  la validación de la situación tributaria requieren evidencias distintas.

## La barrera de operaciones define cuándo es seguro revertir

- Preparar y verificar un commit exacto, con sus dependencias y build
  instalados en una copia. El respaldo final se hace bajo exclusión,
  después de cerrar caja y detener la versión anterior. Un respaldo
  usado para ensayar no sirve como origen de la migración definitiva.
- Usar un diario para mantener la API cerrada durante el control de salud.
  La apertura al tráfico marca el límite para la reversión automática.
  Después, resguardar también los movimientos nuevos y conciliarlos.
- Probar la pérdida del actualizador y las fases de recuperación on disk.
  Para operaciones SQLite con WAL, mantener una copia coherente mediante
  la API de respaldo y comprobar integridad antes de reemplazar archivos.
