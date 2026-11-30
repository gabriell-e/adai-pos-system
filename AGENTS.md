# AGENTS.md — Adai POS

Consultá las [reglas globales de DW v0.2](../../../development-workflow/rules/AGENTS.md). Si Development Workflow está en otro checkout, usá la raíz indicada para la sesión. Leé [HANDOFF](HANDOFF.md) al retomar y consultá [LEARNING](LEARNING.md) y README por tema.

## Producción

POS en producción: un local y PC. La base es producción. No ejecutes migraciones, pruebas, restauraciones ni comandos destructivos contra ella sin autorización y ventana coordinada. Ensayá con copias autorizadas y aisladas.

## Invariantes

- **Dinero.** Precios con IVA incluido (10 %, 5 % o exento) en guaraníes enteros. Conservá `calcularIVA`, el formato de comprobante y el timbrado. Venta requiere caja abierta; fiado, `cliente_id`. Mantené `pago_detalle`, `monto_pagado`, `fiado_pagada` y la deuda de ventas completadas y pendientes; `clientes.deuda_total` debe coincidir con el listado. Sin evidencia de costo o cantidad, el resultado es indeterminado.
- **Stock.** Ventas, compras, consumo y anulaciones son atómicas e incluyen movimientos de auditoría. Unidad base, `unidades_por_paquete`, costo histórico por detalle y cantidades históricas al revertir. Las presentaciones comparten saldo.
- **Caja.** Gastos registrados se descuentan del efectivo esperado y se guardan en `caja.total_gastos`; excluí anulados. Consumo propio a costo. No cambies la fórmula del resultado diario sin consultar HANDOFF.
- **Movimientos.** Cada movimiento tiene sesión, medio, actor y referencia. Compensá solo tras confirmar la devolución del dinero. Los cierres usan la foto persistida, no se recalculan.
- **Idempotencia.** Escrituras críticas con `Idempotency-Key` UUID v4; verificá autorización en replay y guardá la respuesta en la misma transacción.
- **Fiscal.** Número interno independiente del comprobante físico. Asociá solo el número usado en papel y conservá la versión fiscal al anular. Sin régimen y procedimiento confirmados por el contador, no habilites preimpresos.
- **Roles.** `admin` y `cajero`. Al cambiar permisos, revisá API, middleware, menú y rutas SPA.
- **Instancia.** Una por base. Antes de tocar la operativa, detené la instancia y coordiná respaldos. Comprobá con `PRAGMA integrity_check`; preservá `adai.db`, `-wal`, `-shm` y copias forenses.

## Seguridad

Mantené fuera de Git los secretos, `.env`, credenciales, bases operativas, WAL/SHM, respaldos, logs y copias forenses. Los archivos de adopción se versionan con contexto apto para el repositorio.

## Verificación

Dinero, stock, seguridad, migraciones, respaldos y producción son críticos: comprobá invariantes, regresiones, integridad y recuperación. En cambios menores, verificá proporcionalmente; sin suite completa ni auditorías. Distinguí lo observado de lo no probado.

## Git

Rama `main`; mensajes en español con verbo de acción. Actualizá HANDOFF al dejar trabajo relevante, LEARNING con conocimiento duradero y README solo si cambia el uso.

GitHub (`origin`) es el canal principal de distribución. En producción recibí los commits con `git fetch` e instalá el hash aprobado con respaldo y conciliación previos al cambio de versión.

Stack, comandos, convenciones y pruebas: [docs/desarrollo.md](docs/desarrollo.md). Actualización y rollback: [docs/actualizacion-produccion.md](docs/actualizacion-produccion.md).
