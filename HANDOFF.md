# Adai POS System — HANDOFF

## Respaldo autónomo de Apply

- Apply consolida el respaldo final en modo SQLite `DELETE` antes de
  verificarlo y exige que quede en un solo archivo. El WAL de origen se
  incorpora mediante la API de backup de SQLite.
- La regresión reprodujo el rechazo del ensayo con una escritura
  confirmada todavía en el WAL. En instalaciones aisladas, Apply
  confirmó la actualización y Recover repuso la versión anterior tras
  un corte. Ambos conservaron esa escritura.

## Mantenimiento de catálogo y venta

- Productos y presentaciones permiten confirmar un costo cero. Las nuevas
  ventas y retiros guardan la confirmación con su costo. Los ceros
  históricos sin confirmación siguen indeterminados y los cierres
  persistidos conservan sus datos.
- Nueva Venta reconoce ráfagas de teclado con Enter fuera de campos
  editables. Los códigos desconocidos permiten asociar, crear, editar y
  configurar presentaciones con los formularios de Productos, conservando
  el carrito. Edge verificó el flujo con teclado simulado. Queda pendiente
  comprobar el lector físico y su cadencia.
- Seis regresiones de API, Edge, lint y build verificados. La migración
  ensayada sobre una copia del respaldo del 3 de diciembre tuvo cero
  diferencias inesperadas y rollback verificado.

## Corrección local de costos y cierres

- En una base sintética, editar una ficha con un PUT sin costo borraba el
  costo del producto y de su presentación individual. La siguiente venta
  guardaba un costo nulo. Se preservan ambos valores y su origen cuando se
  omite el costo. El cero explícito sigue representando costo desconocido.
- Dashboard y Caja comparten el cálculo de costos históricos. En Caja, las
  ventas antiguas sin sesión ya no disparan la alerta de cobros de sesiones
  nuevas. Las fotos guardadas conservan sus indicadores.
- Pasaron cinco escenarios dirigidos de API, el recorrido de Edge, lint y
  build. Se revisaron visualmente «Ganancia» y las advertencias desplegables
  en Dashboard y Caja.
- El respaldo del 3 de diciembre y el snapshot previo confirmaron otra
  causa para el incidente: el único producto afectado ya tenía costo cero
  antes del despliegue, tanto en ficha como en presentación. Se vendió
  dos veces el 30 de noviembre y dos el 2 de diciembre. El día 3 no se
  vendió. Los cálculos de ambas versiones coinciden para esos importes.
- Los respaldos acreditan la cantidad de las cuatro líneas. No contienen
  compras ni evidencia de costo para recuperarlas. Los mismos siete
  productos activos conservaban costo base cero en ambos respaldos.
  No hubo cambios de código ni escrituras en datos o cierres.

## Producción — 30/11/2026 a las 04:32:21 (Paraguay)

- Se instaló el commit `936dee3b9f1593ccea1c7216558a393d62a35cc6`
  y se completó la primera adopción supervisada.
- La migración fue compatible, con cero diferencias inesperadas e
  integridad de SQLite correcta. La revisión visual fue aprobada y
  se reabrieron las operaciones comerciales.
- Se conservaron la instalación anterior y los respaldos. Las próximas
  actualizaciones se harán con el actualizador PowerShell.
  [Guía de actualización](docs/actualizacion-produccion.md)

### Pendientes vigentes

- Probar el lector físico SAT LI102N Plus USB con sufijo Enter.
- Validar con el contador el régimen y la operativa antes de habilitar
  preimpresos.
- Confirmar que el respaldo posterior al despliegue se guardó y verificó
  en la nube.

## Registro histórico

Las secciones siguientes conservan las verificaciones y decisiones de
etapas anteriores. La lista vigente figura arriba.

## Candidata definitiva: Dashboard y guaraníes

- El Dashboard conserva las tarjetas y gráficas. Usa primero los costos
  registrados y completa importes visuales con el costo vigente del catálogo
  solo si es positivo y hay cantidades verificables para todas las filas
  del importe. La cobertura y el método se consultan en Ver detalles.
- Se cierra la investigación de recuperación histórica. El respaldo carece
  de evidencia suficiente para reponer los costos faltantes. La estimación
  visual no se guarda ni cambia los reportes oficiales o cierres.
- La interfaz usa un único formato de guaraníes, con punto de miles y cero
  decimales. Se conserva la precisión de los datos y los cálculos.

## Ajustes de UX y entorno local de prueba

- Cobro de fiados permite desplegar los productos de cada venta pendiente
  sin salir del diálogo. Nueva Venta propone Producto (unidad) cuando no
  tiene código y admite reposición de mercadería existente sin observación.
- Dashboard recupera las tarjetas, colores y gráficas anteriores usando
  los indicadores financieros corregidos. La cobertura se indica por
  período y sus detalles se despliegan bajo demanda. La gráfica puede
  estimar consumo con cantidades registradas y costo vigente positivo de
  catálogo para las filas faltantes. La estimación es visual y separada
  de los resultados oficiales.
- Pasaron lint, build, cinco escenarios HTTP dirigidos y Edge en
  escritorio y móvil. El entorno de revisión sigue en
  `http://127.0.0.1:18486` sobre la copia aislada anterior.

### Revisión previa de la candidata de producción

- `8e9574d` consolida el diagnóstico histórico y el tratamiento de costos
  y cantidades inválidos. `3d57ae6` verifica que una caja con costos de
  venta y consumo indeterminados cierra con efectivo esperado de Gs. 1.450,
  contado de Gs. 1.440 y diferencia de −Gs. 10. La foto conserva los
  indicadores indeterminados aunque luego cambien las filas de origen.
- Pasaron lint, build, 26 pruebas y subpruebas del servidor y Edge
  con el build verificado. Se cubrieron ventas, IVA, stock, presentaciones,
  fiado, cierres, facturación física y escaneo simulado. La migración sobre
  un duplicado del respaldo del 29 de noviembre pasó de 17 a 23 tablas,
  con 24 cambios esperados, cero diferencias inesperadas, SQLite íntegro
  y rollback verificado. El respaldo de ensayo contiene una caja abierta.
- Pasaron los nueve escenarios del actualizador en instalaciones
  sintéticas. La revisión corrigió la preparación de la prueba cuando
  la barrera ya estaba versionada. Check, DryRun, Apply y Recover
  pasaron, incluidos el rechazo ante diferencias y la recuperación
  tras una interrupción previa a la reapertura.
- La revisión técnica fue favorable para el POS comercial. La primera
  adopción y los controles operativos se completaron el 30/11/2026.


## Consolidación, facturas físicas e históricos

- `336c4e2` consolida la base verificada de integridad y usabilidad.
  `01b9e32` amplía el diagnóstico histórico. `7d36520` incorpora el
  registro de facturas físicas con pruebas de backend y navegador.
- A19 tiene resuelto el flujo técnico de registro y consulta. Una venta
  tiene su propio identificador. En su detalle, el administrador elige
  el talonario, transcribe el número real y confirma haber cotejado el
  papel. La numeración puede saltar por operaciones ajenas al POS. La
  asociación conserva fecha del comprobante, fecha del registro, actor,
  serie, autorización e importes. Al anular la venta mantiene el vínculo
  original y marca el estado comercial por separado.
- Antes de habilitar preimpresos, confirmar con el contador la
  clasificación y alta del RUC, notificaciones de Marandu, grupos y
  fechas aplicables de las RG DNIT 21/24 y 52/26, validez de timbrado,
  establecimiento, punto, rango y procedimiento de corrección o baja.
  La validez impresa por sí sola es insuficiente. El flujo pide
  conciliar descuentos con varias tasas y fracciones ambiguas. El
  contribuyente todavía debe confirmar esa operativa con el contador.
  [Facturación y timbrado](https://www.dnit.gov.py/en/web/portal-institucional/facturacion-y-timbrado)
  [Grupos DNIT 19 a 24](https://www.dnit.gov.py/web/e-kuatia/w/resoluci%C3%B3n-general-dnit-n%C2%B0-52/26-anexos-grupo-19-al-24-)
- Las operaciones por servicios facturadas fuera del POS pueden causar
  saltos en el papel. Para una futura función interna, evaluar un
  registro de ingreso por servicio con naturaleza e importe explícitos,
  sin entidad de inventario y con un comprobante asociado si corresponde.
  Los ajustes de caja existentes acreditan un movimiento de efectivo.

### Resultado agregado del respaldo autorizado

| Conjunto | Afectación | Observación |
| --- | ---: | --- |
| Ventas con costo indeterminado | 314 de 11.262 (2,79 %) | 313 completadas y una anulada, de mayo a noviembre de 2026. |
| Monto de ventas completadas afectadas | 2,96 % del monto total completado | El importe en guaraníes queda en el informe privado. |
| Detalles de venta | 337 de 18.932 (1,78 %) | Ceros heredados sin evidencia suficiente para afirmar costo cero ni para asignar un costo. |
| Consumo propio | 565 de 565 | Costo desconocido, de junio a noviembre de 2026. La columna faltaba en el esquema de origen. |
| Cantidades base faltantes | 18.932 de venta y 1.450 de compra | 17.316 y 1.120 recuperables por cantidades directas. Los demás tienen movimiento inequívoco. |
| Ventas sin vínculo de caja | 11.262 | Tienen detalle y movimiento. No hay un marcador que confirme importación. |
| Productos activos sin costo base positivo | 7 de 741 | Verificar el costo de catálogo antes de usarlo para resultados nuevos. |

El stock, las ventas registradas, los cobros y la deuda se conservan.
La falta de costo afecta los indicadores de costo, ganancia y resultado
después del consumo en los períodos implicados. Dashboard, Caja, Reportes
y Excel conservan las advertencias correspondientes. Los cierres
persistidos no se recalculan. Las cantidades reconstruibles se sustentan
en datos originales, y el ensayo no reescribe registros históricos.

El diagnóstico dirigido confirmó **260 productos distintos** con alguna
afectación (93 en ventas, 189 en consumo y 22 en ambos). El desglose
por producto y mes queda en el informe privado `diagnostico.json` del
directorio temporal `adai-costos-*`. Las ventas completadas afectadas
por mes, de mayo a noviembre, fueron 56, 9, 9, 6, 7, 84 y 142. Los
consumos afectados de junio a noviembre fueron 90, 108, 147, 49, 152
y 19. No hay evidencia suficiente para recuperar ninguno de los costos:
el respaldo carece de historial que vincule un costo a esas operaciones.
Los movimientos corroboran cantidades. Las compras y los valores de
catálogo o presentación no acreditan el costo aplicado en esa fecha.

Sobre la copia migrada, el resumen mensual devolvió `null` para costo
vendido, ganancia bruta, resultado operativo y resultado después del
consumo en los siete meses. Dashboard, Gráficas y Reportes muestran un
guion y una advertencia al recibir esos indicadores. Caja usa el mismo
indicador por sesión, pero el respaldo no contiene ventas vinculadas a
cajas con las que comprobar un cierre histórico afectado. El Excel de
ventas completadas marcó los totales como indeterminados y dejó en
blanco el costo de 336 líneas. La línea restante pertenece a una venta
anulada. Se corrigió el tratamiento de costos o cantidades inválidos
y de movimientos de salida ambiguos, con regresión HTTP aislada.

El ensayo de la nueva migración sobre el duplicado del respaldo informó
`compatible_con_condiciones`, cero diferencias inesperadas, SQLite
íntegro y cero referencias inválidas. Confirmó un cierre de caja pendiente
con la versión de origen. La copia de reversión coincidió con el origen.
El informe se conserva en el directorio temporal privado del operador.

### Actualización con candidata fija

El actualizador PowerShell acepta Check, DryRun, Apply y Recover. En el
ensayo real del esquema hubo 17 tablas antes y 23 después, con 24 cambios
esperados. La candidata no debe entrar al local antes de cerrar la caja
con la versión de origen y obtener un snapshot nuevo. La copia archivada
en la raíz se utilizó como fuente de ensayo.

Para autorizar Apply, validar el hash completo, mantener limpia la
instalación, comprobar que el origen ya incorpore la barrera y detener
el servidor anterior normalmente. Usar el respaldo final del actualizador
y conservar la instalación anterior. Si se interrumpe con el diario
activo, recuperar con el hash de origen y verificar la versión y saldos.
Después de habilitar operaciones, una reversión requiere conservar y
conciliar las operaciones nuevas.

La primera adopción desde un origen sin barrera requiere una ventana
manual y separada. Cerrá caja, detené la instancia anterior, mantené
detenidos el lanzador y los trabajos de respaldo durante la ventana y
tomá un respaldo SQLite final verificado. Contrastá ese respaldo con la
candidata exacta. Instalá el código y build convenidos y validá el
arranque y los saldos con acceso de operadores suspendido. Conservá
el código, los artefactos y el respaldo previos hasta cerrar la ventana.
[Comandos exactos y recuperación](docs/actualizacion-produccion.md)

Check identifica si el origen ya tiene la barrera de actualización.
DryRun y Apply conservan el informe de conciliación junto a la etapa,
también cuando hay diferencias que impiden continuar. Los ensayos de
actualización se ejecutan en repositorios y bases sintéticas aisladas.
Se comprobaron Check, DryRun y Apply desde Windows PowerShell, con
instalación desde lockfiles, respaldo final y verificación HTTP. Recover
repuso la versión anterior en un corte antes de habilitar tráfico.

### Verificación de la consolidación

- Instalación reproducible en cliente y servidor con `npm ci`. Lint y
  build correctos. Las dos ejecuciones de `npm audit` dieron 0 hallazgos.
- La suite del servidor pasó 24 pruebas y subpruebas. Edge pasó el flujo
  de reposición, cobro en móvil y factura física, incluyendo número con
  salto, control de fecha y persistencia sin repetir caja ni stock.
- Los escenarios del actualizador se ejecutaron en instalaciones y bases
  sintéticas. Cubren copia inválida, espacio insuficiente simulado, hash
  o candidata inválidos, dependencias y build fallidos, exclusión,
  caja abierta, informe de migración incompatible, fallo de arranque,
  fallo de salud, interrupción después del ping, rollback y preservación
  de operaciones posteriores. [Pruebas](scripts/test-actualizacion.cjs)
- La prueba real de migración usó un duplicado aislado. La copia de
  rollback coincidió con la huella del respaldo original.

## Usabilidad y ensayo sobre respaldo del 29 de noviembre de 2026

Antes del cambio, un producto ya tenía un solo stock. Las presentaciones
indicaban cuánto tomar de ese stock y tenían códigos y precios propios.
En Nueva Venta se comparaban paquetes del carrito con unidades de
inventario. Quitar una fila podía quitar también otras presentaciones
del mismo producto. En Compras, cambiar la presentación dejaba el
costo anterior y la opción de comprar en unidades podía quedar oculta.

- Productos, compras, ventas e inventario usan los mismos términos y
  equivalencias. Una edición de ficha conserva el stock si el operador
  no lo cambió. Si lo cambió, verifica que el saldo contado siga vigente.
  Compras, ventas y reposición comprueban el contenido mostrado antes
  de convertir cantidades. Las ventas nuevas guardan el costo vigente
  por unidad de inventario. Si la ficha histórica carece de costo,
  pueden usar el costo conocido de la presentación convertido a unidad.
  Los detalles ya guardados conservan sus importes.
- Reposición desde Nueva Venta usa el permiso de administrador. Las
  compras nuevas siguen el contrato de Compras. La mercadería existente
  y el ajuste positivo quedan en `reposiciones_stock` con su movimiento,
  actor, motivo y cantidad de inventario, sin mover caja ni costo. El
  cálculo de cantidad, el movimiento y la protección de idempotencia
  comparten la transacción de escritura.
- Clientes cobra desde un diálogo móvil. Un cobro por cliente distribuye
  el monto desde la venta más antigua e identifica cada movimiento de
  caja. Se conserva el cobro por venta. Cuando hay saldo indeterminado
  se habilitan únicamente las ventas con evidencia suficiente.
- El ensayo usa el inicializador de esquema en una conexión explícita a
  la copia. Rechaza la ruta operativa, el directorio `server` y un origen
  con sidecars. Contrasta filas y saldos, repite el inicializador y valida
  un archivo de rollback separado. [Script](scripts/ensayar-migracion.js)

**Ensayo real sobre un duplicado del snapshot de la raíz.** Resultado
`compatible_con_condiciones`. 17 tablas previas, 22 posteriores, 23
diferencias esperadas, 0 inesperadas, integridad `ok` y 0 infracciones
de claves foráneas antes y después. La copia de rollback conserva la
misma huella del snapshot. El informe se guardó en
`%TEMP%/adai-ensayo-migracion-86M8lZ/informe.json`.

El respaldo contiene una caja abierta. Cerrá las cajas abiertas usando
la versión de origen, generá un respaldo nuevo y repetí el ensayo en
la ventana de mantenimiento. El diagnóstico conserva históricos con
costo desconocido y cajas sin vínculo. En la copia hay 337 renglones
de venta y 565 consumos sin costo, y 1.616 líneas empaquetadas sin
cantidad base registrada con movimiento único para reconstrucción.
Los reportes financieros reflejan estas limitaciones. A19 continúa
condicionado a verificar el régimen y el procedimiento fiscal aplicable.

### Actualización y rollback

1. Revisar el informe, cerrar cajas con la versión anterior, coordinar
   una ventana sin operaciones y generar una copia SQLite verificada
   con el procedimiento del local.
2. Repetir el ensayo con la copia del día. Comparar integridad y saldos
   de apertura. Conservar el snapshot previo y los archivos de la versión
   anterior por fuera del repositorio.
3. En la ventana aprobada, aplicar el procedimiento de actualización
   acordado. Validar el arranque, el build servido, existencias, deudas
   y caja antes de reabrir al público.
4. Si hay que volver, preservar el estado posterior, coordinar la
   exclusión de ADAI y respaldos, y verificar la copia previa usando el
   procedimiento de restauración. Restablecer la versión previa y
   cotejar los saldos. Si hubo operaciones posteriores, guardar y
   conciliar esos movimientos antes de reemplazar datos.

### Verificación de esta intervención

- `npm --prefix server test`: 22 pruebas y subpruebas. Incluye
  conversiones, anulaciones con contenido editado, reposiciones
  simultáneas, cobro agregado e idempotencia, autenticación, integridad
  SQLite y ensayo sintético con rollback.
- `npm --prefix client run lint` y `npm --prefix client run build`: correctos.
- `node --test server/test/ui.edge.cjs`: Edge con build de producción,
  carrito con dos presentaciones, reposición y descuento en escritorio,
  modal de fiado parcial y total con búsqueda y posición conservadas en móvil.
- Operación y snapshot de entrada intactos. Pruebas HTTP y navegador
  usaron bases sintéticas, puerto loopback y bloqueo de SMTP.

## Resolución de A16 a A23

La línea base de esta intervención fue main, HEAD a554cf5, con el trabajo
de la auditoría anterior en el árbol local y el índice vacío. Pasaron 13
pruebas iniciales, lint y build. Se preservó el historial de hallazgos
original debajo de esta sección.

| ID | Resultado y evidencia sintética | Pendiente o límite |
| --- | --- | --- |
| A16 | Dashboard, Caja, JSON, gráficas y Excel usan el mismo cálculo. El caso de Gs. 1.000.000 en ventas con 400.000 de costo, 50.000 de gastos y 20.000 de consumo produce 600.000, 550.000 y 530.000. | Los resultados son operativos y conservan IVA incluido. Un filtro por producto, cliente o modalidad no asigna gastos ni consumo del período a esas ventas. El saldo es el pendiente actual de las ventas incluidas. |
| A17 | Matriz del servidor por capacidad y alcance. APIs de catálogo filtran costos, ventas y caja verifican propietario, reportes y administración requieren admin. El historial de un cliente entrega al cajero los datos mínimos para cobrar. | Hay una caja abierta por local. Un cajero usa su sesión asignada. Un administrador puede operar en la caja activa del local, manteniendo su identidad en el movimiento. |
| A18 | Los pagos, cobros parciales y totales, gastos, ingresos, retiros, reintegros y devoluciones se registran por sesión y medio. El cierre conserva su foto inmutable. El caso cruza dos días, dos medios y devolución posterior. | El histórico anterior al registro no atribuye medios de cobro sin evidencia. La anulación de negocio y el movimiento de dinero son acciones independientes. |
| A19 | El registro comercial no consume correlativo. El modo preimpreso explícito conserva una versión fiscal y controla vigencia, numeración y rango autorizado. Pruebas sintéticas de límite y agotamiento. | La emisión fiscal del comercio requiere confirmar régimen, tipo, fecha de obligatoriedad SIFEN, numeración autorizada, descuento, redondeo y documentos de reversión. No activar el modo preimpreso sobre la instalación en uso con esta información incompleta. |
| A20 | La clave UUID vincula usuario, operación, huella canónica y respuesta en la misma transacción. Se aplicó a ventas, compras, cobros, gastos, ajustes y compensaciones. Se probó concurrencia, 409, replay tras reinicio y rol degradado. | El navegador reserva la clave en la pestaña y la conserva ante una respuesta ambigua. En HTTP sin contexto seguro, la reserva se aplica a la misma ruta por usuario. Confirmar la operación antes de cerrar la pestaña o iniciar otra solicitud si se perdió la respuesta. Restaurar una copia retrocede al contenido de su registro y claves. |
| A21 | Restauración en ubicación temporal, validación previa al cambio, respaldo verificado, preservación del original, diario de fases, control postinstalación y reversión automática de estados sin confirmación. Una restauración confirmada invalida JWT anteriores. | Se ensayaron interrupciones de proceso y exclusión de lectores. Quedan fuera cortes eléctricos, fallos físicos y proveedores externos. En Windows no se puede sincronizar el directorio mediante la implementación usada. |
| A22 | Reserva en un SQLite separado mediante BEGIN EXCLUSIVE. Cinco procesos compitieron antes de abrir la base operativa, uno pasó y otro pudo adquirir tras terminar abruptamente el ganador. | Si queda un lock de versiones anteriores con PID posiblemente reutilizado, comprobar el proceso en una ventana de mantenimiento antes de apartarlo. No mezclar binarios antiguos y nuevos. |
| A23 | Cantidad base histórica disponible o reconstruida con un movimiento inequívoco. Resultados indeterminados cuando falta evidencia. Se conserva último costo de compra con antecedente reversible y se respetan cambios manuales posteriores. | La conciliación sobre una copia autorizada del comercio queda pendiente. Una compra heredada sin antecedente no cambia el costo actual al anularse. |

### Verificación final de esta intervención

- Node 24.15.0 y npm 11.12.1 en Windows. Pasaron los dos npm ci, lint, build
  y npm audit de cliente y servidor. Ambos audit informaron cero vulnerabilidades.
  El instalador nativo conserva el aviso de deprecación de prebuild-install.
- npm --prefix server test pasó 19 pruebas y subpruebas. Se ensayaron tanto
  esquemas nuevos como columnas de un esquema heredado, recuperación de WAL,
  rollback de ventas y controles de claves foráneas. SQLite devolvió ok en
  integrity_check y cero filas en foreign_key_check para las copias comprobadas.
- En Edge headless, 1366 × 768 y 390 × 844, se verificaron login, navegación,
  límites por rol, una venta y su reintento tras perder la respuesta de una
  operación ya confirmada y recargar. El navegador reutilizó el UUID y
  SQLite conservó una sola venta. Dashboard y Reportes mostraron 600.000,
  550.000 y 530.000 guaraníes. La hoja Excel y las APIs se cotejaron en la suite.
- PowerShell pasó con rclone simulado y SMTP bloqueado. Se verificaron
  copia equivalente, remoto inaccesible y discrepancia. El corte de proceso
  en restauración se simuló antes y después de instalar la candidata.
- Se validó la propuesta de skill. Se revisaron el diff y las exclusiones
  de Git. HEAD y la referencia local origin/main siguen en a554cf5, en main,
  con el índice vacío y cambios sin preparar. El proceso nunca abrió los
  archivos SQLite operativos. Sin publicación o despliegue.

### Revisión independiente

Dos revisores inspeccionaron recuperación y finanzas. Sus hallazgos dieron
lugar a reautorizar el replay, fechar los cobros por su movimiento, recalcular
la deuda desde el saldo, bloquear el acceso externo durante el reemplazo,
validar el esquema antes de migrar la candidata y rotar la época de sesión.
También se corrigió el tratamiento de costos faltantes y del cierre legado
con reparto mixto inválido. La segunda lectura detectó sobrecobros posibles
en deuda heredada y pérdida de la clave al recargar. Se rechazó el reparto
indeterminado y se persistió el intento en la pestaña, con prueba en navegador.

### Plan de actualización y rollback aún por autorizar

1. Confirmar régimen con quien gestiona el RUC, documento y timbrado autorizado.
   Mantener el modo comercial si la autorización todavía no se confirmó. Revisar operaciones con IVA, descuentos y eventuales documentos de reversión.
2. Coordinar ventana operativa. Cerrar la caja con la versión anterior, detener
   la instancia y pausar la tarea de nube. Registrar el último cierre, el stock
   y la deuda de control. Conservar versión de código, Node y lockfiles.
3. Guardar un snapshot SQLite coherente y verificado en almacenamiento separado.
   Guardar el conjunto original de la base y sus laterales y la configuración
   en un lugar con acceso restringido. Ejecutar el diagnóstico solo sobre una
   copia autorizada. Revisar marcadores de recuperación antes de tocar la instalación.
4. Ensayar la instalación, migración, cierre, reapertura y restauración sobre
   esa copia en un entorno aislado. Ejecutar integrity_check y foreign_key_check.
   Aplicar binarios, dependencias y build en la ventana autorizada. Iniciar
   una sola instancia, confirmar reingreso, contrato de caja y permisos
   antes de la primera venta operativa.
5. Si falla antes de admitir operaciones nuevas, detener el proceso nuevo y
   volver a la versión anterior con la copia previa verificada. Preservar
   ambos conjuntos y el diario. Restaurar archivos laterales solo junto con
   su base original correspondiente. Verificar arranque, saldos y últimas operaciones.
6. Si se registraron operaciones nuevas, congelar la escritura y conciliar
   recibos, numeración, movimientos, credenciales, deuda y claves antes de
   decidir qué reponer. No reintentar automáticamente contra una copia antigua.
   Si queda recuperacion-activa, conservarla completa. Revisar las marcas
   aplicando, original-preservado, reponiendo y confirmada. Un arranque
   autorizado finaliza o revierte. Si falla, conservar el conjunto y usar
   la copia previa verificada como ruta manual de emergencia.

Fuentes fiscales consultadas. [Decreto 10797/2013](https://www.dnit.gov.py/documents/47797/47809/Decreto%2BN%C2%BA%2B10797_13.pdf/bf23a784-dcdb-e6cc-c892-2a0278f2bc2e?t=1681842356034) · [RG DNIT 21/2024](https://www.dnit.gov.py/documents/20123/394707/Res.%2BGeneral%2BDNIT%2BN%C2%B0%2B21_2024.pdf/ce60e169-e201-27e5-826a-9644eaa81cff?t=1736354628635) · [RG 32/2020 sobre RESIMPLE](https://www.dnit.gov.py/web/portal-institucional/w/resolucion-general-n-32-20)


## Línea base de la auditoría original

Auditoría del 28 de noviembre de 2026 sobre `main`, con base Git
`a554cf5` y sin cambios preparados al inicio. El trabajo local previo
incluía el cálculo de Dashboard y los documentos de Development Workflow.
Durante la auditoría hubo ediciones concurrentes. Se verificó la versión
integrada y se conservó la fórmula local del Dashboard.

Se corrigieron validaciones de ventas, compras, stock y fiado, persistencia
de costos históricos para nuevas ventas y consumos, autenticación y descargas,
migraciones SQLite, exportaciones Excel, respaldos y errores de carga en la SPA.
La migración 001 usa la inicialización común del esquema. La migración
externa conserva un snapshot WAL comprobado antes de escribir. El script
de nube crea el respaldo local primero y comprueba la copia remota antes
de aplicar retención.

## Verificación de la auditoría original

- Windows con Node.js 24.15.0, npm 11.12.1 y SQLite 3.53.0. Instalación limpia con ambos lockfiles, lint sin diagnósticos y build de producción satisfactorio. `npm audit` del cliente y `npm audit --omit=dev` del servidor informaron cero alertas. La auditoría completa del servidor reportó dos moderadas en desarrollo por nodemon y su minimatch transitivo.
- `npm --prefix server test` pasó 13 pruebas y subpruebas unitarias, HTTP y SQLite. Cubre aperturas simultáneas, compra y venta con pack, fiado, gastos anulados, stock, rollback, exportación leída como libro Excel, respaldos paralelos y migraciones repetidas. Se comprobó `integrity_check`, `foreign_key_check` y el índice de referencias de movimientos.
- Edge headless verificó redirección al login, credenciales inválidas y válidas, búsqueda con acentos, una venta con stock cotejado en SQLite y protección de una ruta administrativa. Se probaron 1366 × 768 y 390 × 844. La consola de esa ejecución no registró excepciones de JavaScript ni llamadas de error de la aplicación. También se comprobó por HTTP la restauración de una copia válida y la existencia del respaldo previo.
- El script PowerShell se ejecutó con rclone simulado. Salida 1 con remoto caído y respaldo local existente, salida 4 con copia distinta y salida 0 con copias que coincidían. Drive, SMTP real y la tarea programada del Local quedaron fuera de la ejecución.
- Los comandos de prueba usaron un directorio temporal, SQLite sintético, puerto loopback efímero y correo bloqueado o sin configuración. El build se generó en la carpeta ignorada del checkout de trabajo y se sirvió desde copias temporales.

## Pendientes registrados en la auditoría original (archivo)

1. **Resultado diario.** El Dashboard local y el resultado de gráficas usan ventas menos gastos y consumo. Caja muestra ganancia bruta con costo histórico y el reporte de ventas usa ventas menos costo. Con ventas por Gs. 1.000.000, costo por Gs. 400.000, gastos por Gs. 50.000 y consumo por Gs. 20.000, los indicadores pueden mostrar Gs. 930.000, Gs. 600.000 o Gs. 530.000 según la definición. Acordar nombres y fórmulas antes de unificarlos. [Dashboard](client/src/pages/dashboard/Dashboard.jsx), [reportes](server/controllers/reportes.controller.js), [caja](server/controllers/caja.controller.js)
2. **Permisos.** Menú y rutas de reportes y gastos siguen divergentes. Definir si el cajero necesita estadísticas del Dashboard, listados, exportación y alta o anulación de gastos por separado. [Rutas](server/routes), [menú](client/src/components/Layout.jsx)
3. **Cobro de fiado y cierre.** El cobro actual registra fecha y cancela la deuda. El cierre sigue sumando el efectivo de la venta original. El contrato de cobro no registra el medio ni la caja receptora. Decidir si el cobro se hace siempre en efectivo y si requiere caja abierta. Definir cómo representar anulaciones posteriores al cierre y cómo evitar contar el mismo segundo en dos cajas.
4. **Facturación.** El sistema guarda las fechas del timbrado. Definir qué ocurre con ventas sin configuración, con timbrado vencido y con reinicio del correlativo. El cálculo fiscal de descuentos y el redondeo de líneas fraccionarias requieren una regla acordada.
5. **Recuperación.** El procedimiento en el equipo del local requiere coordinación y autorización. La guía indica preservar WAL y SHM con la base original. La restauración por API pasó el caso válido aislado. Falta ensayar la estrategia ante un fallo de almacenamiento durante el reemplazo.
6. **Pendientes técnicos.** Verificar idempotencia de reintentos de creación de venta, colisiones históricas de códigos entre presentaciones y producto base, valoración de consumos anteriores a la captura del costo histórico y exactitud de históricos importados sin cantidades base. El guard rechazó un segundo arranque secuencial en la copia sintética. Su adquisición por PID usa una comprobación y una escritura separadas. Queda pendiente el escenario simultáneo.
7. **Integraciones del local.** Queda pendiente una verificación autorizada de Node, instalación, lanzador interactivo, tarea de Windows, Drive y SMTP del equipo operativo.

Siguiente acción. Acordar la definición del resultado diario y el contrato de cobro de fiado para caja. Después agregar escenarios de aceptación para esas reglas y preparar una actualización autorizada con respaldo previo. [Aprendizajes](LEARNING.md)


## Registro de cobertura

La línea base incluyó Git, manifiestos y lockfiles, npm test sin suite,
lint con 30 errores y 7 advertencias, build válido, arranque aislado, API
y SQLite en WAL. La migración 001 falló por columna duplicada. La segunda
pasada cruzó operaciones, contrastó reportes con importes calculados
a mano y revisó permisos, configuración y scripts. La tercera revisó el
diff integrado, ejecutó las regresiones y repitió arranque, lint, build,
integridad y respaldo.

| Módulo | Inspección y ejecución comprobada | Límite |
| --- | --- | --- |
| Usuarios, sesiones y rutas | Rutas, JWT, bcrypt, login, expiración, rol vigente, desactivación, 401 y 403 y entrada por URL | Matriz de gastos y reportes |
| Productos, categorías y presentaciones | CRUD, SKU, código duplicado, precio de pack, stock mínimo cero, entradas inválidas, búsqueda y unidades base | Conciliación heredada y carga con volumen real |
| Compras y proveedores | Alta con varias líneas, stock, costo base, historial y anulación con stock insuficiente | Costo vigente al anular compras con cambios posteriores |
| Ventas, factura y fiado | IVA 10 %, 5 % y exento, cantidades fraccionarias, vuelto, límite fiscal, rollback, deuda, cobro y reversión | Política de emisión e idempotencia HTTP |
| Caja, gastos y consumo | Aperturas simultáneas, cierre repetido, efectivo original, gastos anulados y costo congelado de consumo | Fiado en caja y anulaciones después del cierre |
| Dashboard, reportes y Excel | Indicadores, filtros, rangos de día y exportación leída como libro y contrastada con la API | Homologación de fórmulas y revisión visual de todas las pantallas |
| SQLite y migración | Inicialización nueva e histórica, idempotencia, WAL, integridad, claves foráneas y plan de movimientos | Datos reales y rendimiento a escala |
| Respaldos y Windows | Snapshots WAL, respaldos paralelos, fallo de destino, origen inválido, restauración sintética, PowerShell simulado y sonda de arranque | Lanzador interactivo, Task Scheduler, Drive y SMTP reales, y fallo durante reemplazo |
| SPA y compilación | Lint, build, ruta profunda, caché, venta en Edge y ruta administrativa en móvil | Matriz de navegadores, resoluciones y accesibilidad |

## Hallazgos

El conteo agrupa defectos de la misma causa. P0 0, P1 13, P2 11 y P3 1.
Estados finales de los 25 grupos. Verificado 17, pendiente de decisión 7 y confirmado con ejecución pendiente 1.

| ID | Severidad | Evidencia y reproducción | Causa, corrección y estado |
| --- | --- | --- | --- |
| A01 | P1 | Cambiar el rol, desactivar un usuario con sesión vigente o iniciar sin secreto privado. | Se usaban secreto por defecto y rol del JWT. Ahora se exige secreto y se valida al usuario activo. Las descargas usan el encabezado de sesión. **Verificado**. [Auth](server/middlewares/auth.middleware.js) |
| A02 | P1 | Superar stock con líneas repetidas y forzar fallo al insertar movimiento. | Validación por línea contra el mismo saldo. Descuento acumulado y atómico. Stock, detalle y correlativo intactos ante error. **Verificado**. [Ventas](server/controllers/ventas.controller.js), [stock](server/utils/stock.js) |
| A03 | P1 | Registrar una mixta sin cliente o con reparto diferente del total. | Faltaban invariantes de pago. Se validan cliente, reparto, precio de catálogo e identidad de sesión. **Verificado**. [Ventas](server/controllers/ventas.controller.js) |
| A04 | P1 | Cobrar una mixta y comparar deuda, monto pagado y listado de pendientes. | Cálculos divergentes. Cobro y listados comparten saldo y se actualiza el monto pagado. Cobro repetido rechazado. **Verificado**. [Fiado](server/utils/fiado.js) |
| A05 | P1 | Comprar y vender packs, editar el factor y anular. | Costo de pack en el campo base y reversión con el factor actual. Se convierte el costo, se conserva cantidad base nueva y se compensa con movimientos originales. **Verificado**. [Compras](server/controllers/compras.controller.js), [esquema](server/db.js) |
| A06 | P1 | Dejar una escritura pendiente de checkpoint en WAL y ejecutar migración externa. | Copiar el archivo principal omitía páginas confirmadas. El snapshot comprobado incluye la fila y la migración usa rollback SQL. **Verificado**. [Migración](scripts/migrar-produccion.js) |
| A07 | P2 | Pedir dos copias en paralelo, impedir crear el destino y elegir un archivo inválido. | Colisión de nombre y publicación directa del destino. Nombres únicos, archivo temporal y validación de origen. Restauración de copia válida comprobada. **Verificado**. [Respaldos](server/services/backup.service.js) |
| A08 | P2 | Ejecutar 001 sobre esquema nuevo y simulado anterior. | ALTER duplicado. Inicialización idempotente y transaccional. Se recuperaron columnas e índices. **Verificado**. [Migración](server/migrations/001_mejoras.js) |
| A09 | P2 | Leer Excel de inventario y aplicar filtro de producto a venta con costo y descuento conocidos. | Dimensión incorrecta en hoja de inventario y filtros divergentes. Libro y JSON coinciden en las comprobaciones. **Verificado**. [Reportes](server/controllers/reportes.controller.js) |
| A10 | P2 | Cambiar el precio de un producto después de consumirlo. | Se leía el costo vigente. Se conserva el costo al retirar y se consulta el día de Asunción. El gráfico mantuvo Gs. 125. **Verificado**. [Consumo](server/controllers/consumo.controller.js), [gráficas](server/controllers/reportes.controller.js) |
| A11 | P2 | Usar el código de un pack en otro producto o presentación, y consultar el pack. | Unicidad parcial y columnas homónimas. Validación transaccional y precio correcto en búsqueda. **Verificado**. [Catálogo](server/controllers/productos.controller.js) |
| A12 | P2 | Ejecutar lint y navegar la SPA compilada. | Estados derivados en efectos y peticiones obsoletas o sin feedback. Lint limpio y venta verificada desde Edge. **Verificado**. [Cliente](client/src) |
| A13 | P2 | Auditar dependencias y abrir las exportaciones con SheetJS actualizado. | Dependencias señaladas en lockfiles. Se actualizó SheetJS a 0.20.3 del proveedor y las dependencias alcanzadas. Cero alertas en cliente y producción de servidor. **Verificado**. [Lockfile](server/package-lock.json), [SheetJS](https://docs.sheetjs.com/docs/getting-started/installation/frameworks/) |
| A14 | P2 | Guardar fecha civil inexistente o emitir correlativo de ocho dígitos. | Faltaban controles de fechas y rango del correlativo. Se probó el rechazo y la factura límite de siete dígitos. **Verificado**. [Configuración](server/controllers/configuracion.controller.js) |
| A15 | P3 | Ejecutar npm test y contrastar README con scripts y dependencias. | Placeholder y requisito desactualizado. Suite real y guía corregida. **Verificado**. [README](README.md), [pruebas](server/test) |
| A16 | P1 | Comparar Gs. 1.000.000 de ventas, 400.000 de costo, 50.000 de gastos y 20.000 de consumo. | Distintas medidas entre Dashboard, gráfica y caja. Acordar nombre y fórmula para cada indicador. **Pendiente de decisión**. [Dashboard](client/src/pages/dashboard/Dashboard.jsx) |
| A17 | P1 | Comparar menú de cajero con GET de gastos y reportes. | El menú restringe y la API exige sesión. Decidir lectura, exportación, alta y anulación por separado. **Pendiente de decisión**. [Menú](client/src/components/Layout.jsx), [rutas](server/routes) |
| A18 | P1 | Cobrar una deuda y cotejar cierre, o anular después de cerrar. | El cobro carece de medio y sesión receptora. El detalle histórico se consulta por fecha. Decidir reglas de caja y ajustes posteriores. **Pendiente de decisión**. [Caja](server/controllers/caja.controller.js) |
| A19 | P1 | Comparar los campos del timbrado con las condiciones para emitir. | Se validan fechas formales. Renovación, vencimiento, emisión sin configuración y fiscalidad del descuento requieren aceptación del comercio. **Pendiente de decisión**. [Ventas](server/controllers/ventas.controller.js) |
| A20 | P1 | Revisar reintentos HTTP independientes tras aceptar una venta. | Protección de interfaz sin identificador idempotente de servidor. Definir clave, caducidad y respuesta. **Pendiente de decisión**. [Nueva Venta](client/src/pages/ventas/NuevaVenta.jsx) |
| A21 | P1 | Inspeccionar el reemplazo de la base después de validar origen y guardar copia previa. | Existe riesgo de fallo físico en el reemplazo. Guía conserva el conjunto original. El nuevo procedimiento operativo requiere autorización y prueba. **Pendiente de decisión**. [Servicio](server/services/backup.service.js), [guía](respaldos/nube/LEEME.md) |
| A22 | P1 | Inspeccionar la separación entre comprobar el lock y escribirlo. | Exclusión secuencial comprobada. Queda la adquisición simultánea y recuperación de lock abandonado. **Confirmado** por inspección. [Guard](server/utils/instancia.unica.js) |
| A23 | P2 | Revisar consumos anteriores y ventas importadas sin cantidad base o movimiento. | Datos insuficientes para reconstruir con certeza parte del historial. Acordar conciliación y costo vigente al anular compras. **Pendiente de decisión**. [Esquema](server/db.js) |
| A24 | P2 | Auditar dependencias de desarrollo del servidor. | Nodemon arrastraba minimatch vulnerable y la corrección automática proponía bajar de versión. Se usa el modo watch nativo de Node. El watcher reinició ante un cambio de un módulo importado y npm audit reportó cero vulnerabilidades. **Verificado**. [Lockfile](server/package-lock.json) |
| A25 | P2 | Simular remoto disponible, remoto inaccesible y una copia discrepante. | El flujo anterior comprobaba el remoto antes de generar snapshot y continuaba con verificación fallida. PowerShell devolvió 0, 1 y 4 y conservó las copias locales. **Verificado**. [PowerShell](respaldos/nube/respaldar-nube.ps1) |

El índice Git quedó vacío. Los cambios abarcan controladores, middleware,
utilidades, esquema, migraciones, respaldos, scripts de Windows, SPA,
suites Node y lockfiles. README, AGENTS, HANDOFF, LEARNING y la guía de
respaldos resumen los cambios operativos. Bases, archivos laterales,
configuración local, builds y archivos temporales siguen fuera de Git.

## Lector USB en Nueva Venta

- Con el foco en el buscador, los códigos exactos seguidos de Enter
  agregan una unidad o presentación por lectura. Se valida el stock
  compartido y Enter en el botón Confirmar no registra la venta.
- Desde Nueva Venta, un administrador puede asignar códigos faltantes
  o asociar un código desconocido a un producto o presentación existente.
  La asignación es transaccional, respeta los códigos existentes y
  conserva el carrito.
- Verificado con lint, build, API y Edge en bases sintéticas. En Edge se
  simularon lecturas por teclado, se comprobó el bloqueo de Enter y se
  confirmó explícitamente una venta que descontó el stock exacto.
  Queda pendiente probar el SAT LI102N Plus físico con sufijo Enter.
