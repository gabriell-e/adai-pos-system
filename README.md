# Adai POS System

Sistema de punto de venta (POS) diseñado para despensas y comercios pequeños en Paraguay. Desarrollado como proyecto real en producción y como proyecto de portfolio, cubre el ciclo completo de un negocio minorista: desde la compra a proveedores hasta el registro de la venta al cliente, con control de stock, caja diaria y captura opcional de comprobantes preimpresos.

![Stack](https://img.shields.io/badge/React-19-61DAFB?logo=react)
![Stack](https://img.shields.io/badge/Node.js-Express-339933?logo=node.js)
![Stack](https://img.shields.io/badge/SQLite-better--sqlite3-003B57?logo=sqlite)
![Stack](https://img.shields.io/badge/Auth-JWT-000000?logo=jsonwebtokens)

---

## Características principales

- **Punto de venta completo** — Carrito con búsqueda en tiempo real por nombre o código de barras, soporte para productos por unidad y por peso (kg/litro/gramo), descuentos, múltiples tipos de pago y cálculo de vuelto automático
- **Documentación de ventas** — Registro comercial, desglose operativo de IVA y captura opcional de comprobantes preimpresos con rango y timbrado autorizados
- **Control de stock transaccional** — Cada venta, compra, consumo propio o anulación actualiza el stock dentro de una transacción atómica. Si algo falla, nada se guarda
- **Gestión de caja** — Apertura con monto inicial, cierre con resumen del día: total vendido, efectivo esperado vs contado, costo de lo vendido y ganancia bruta real
- **Consumo propio** — Registro de productos retirados para uso personal con reversión de stock y auditoría
- **Valor de inventario** — Vista del stock valorizado a precio de compra y precio de venta, con margen por categoría
- **Auditoría de movimientos** — Cada entrada y salida de stock queda registrada con referencia al origen (venta, compra, consumo, ajuste manual)
- **Roles y acceso** — Panel, ventas, caja y clientes están disponibles para cajeros. Las rutas administrativas aplican controles por rol. Los permisos efectivos se definen en `server/routes/`.
- **Alertas de stock mínimo** — Dashboard muestra productos por debajo del mínimo configurado

---

## Stack tecnológico

| Capa | Tecnología | Decisión |
|------|-----------|----------|
| Frontend | React 19 + Vite | Componentes modernos, build rápido |
| Routing | React Router 7 | SPA con rutas protegidas por rol |
| Estilos | Tailwind CSS 4 | Utility-first, sin dependencias extra |
| HTTP client | Axios | Interceptores para JWT automático |
| Backend | Node.js + Express 5 | Liviano, suficiente para escala single-location |
| Base de datos | SQLite + better-sqlite3 | Síncrono, sin servidor, ideal para un local |
| Auth | JWT + bcryptjs | Tokens con expiración de 12h, passwords hasheados |
| Zona horaria | `America/Asuncion` vía Node.js | Timestamps correctos sin depender del SO |

---

## Estructura del proyecto

```
adai-pos-system/
├── client/                        # Frontend React + Vite
│   └── src/
│       ├── api/
│       │   └── axios.js           # Cliente con interceptor JWT y manejo 401/403
│       ├── components/
│       │   ├── Layout.jsx         # Sidebar colapsable, navegación por rol
│       │   └── PrivateRoute.jsx   # Protección de rutas (rol + autenticación)
│       ├── context/
│       │   └── AuthContext.jsx    # Login, logout, estado de sesión
│       ├── pages/
│       │   ├── dashboard/         # Stats del día, stock bajo, inventario por categoría
│       │   ├── ventas/            # Nueva venta (carrito), detalle, listado
│       │   ├── compras/           # Registro de compras a proveedores
│       │   ├── productos/         # CRUD con unidades de venta y control de estado
│       │   ├── clientes/          # CRUD con historial de compras y deuda fiada
│       │   ├── proveedores/       # CRUD con historial de compras
│       │   ├── consumo/           # Registro de consumo propio con reversión
│       │   ├── caja/              # Apertura, cierre y resumen diario
│       │   └── configuracion/     # Datos del negocio y timbrado SET
│       └── utils/
│           ├── validar.js         # Validadores por tipo de campo (texto, RUC, teléfono, email)
│           └── useFormValidacion.js # Hook reutilizable de validación con errores inline
│
├── server/                        # Backend Express
│   ├── controllers/               # Lógica de negocio separada por módulo
│   ├── routes/                    # Definición de endpoints REST
│   ├── middlewares/
│   │   └── auth.middleware.js     # verificarToken + soloAdmin
│   ├── migrations/                # ALTER TABLE para BD existentes
│   ├── seeders/
│   │   └── seed.js                # Seed idempotente con datos de ejemplo
│   ├── utils/
│   │   └── fecha.js               # ahora() — timestamp en hora de Asunción
│   ├── db.js                      # Inicialización de SQLite y schema completo
│   └── index.js                   # Entry point, registro de rutas
└── README.md
```

---

## Modelo de base de datos

```
configuracion
      │
      ▼
  ventas ──────────── detalle_venta ──── productos ──── categorias
      │                    │                 │
  clientes            precio_compra    movimientos_stock
  usuarios            (histórico)
  caja

  compras ─────────── detalle_compra ─── productos
      │
  proveedores

  consumo_propio ───── productos
```

Tablas principales: `configuracion`, `usuarios`, `categorias`, `productos`, `clientes`, `proveedores`, `ventas`, `detalle_venta`, `compras`, `detalle_compra`, `movimientos_stock`, `caja`, `consumo_propio`.

---

## API Reference

### Autenticación
| Método | Ruta | Auth | Descripción |
|--------|------|------|-------------|
| POST | `/api/usuarios/login` | — | Login, devuelve JWT |
| POST | `/api/usuarios` | Admin | Crear usuario |
| GET | `/api/usuarios` | Admin | Listar usuarios |
| PATCH | `/api/usuarios/:id/password` | Titular o admin | Cambiar contraseña con la contraseña actual |

### Productos
| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/productos` | Listar todos |
| GET | `/api/productos/low-stock` | Productos bajo mínimo |
| GET | `/api/productos/inventario/valor` | Valor de stock (compra/venta/margen) |
| GET | `/api/productos/barcode/:codigo` | Buscar por código de barras |
| POST | `/api/productos` | Crear producto |
| PUT | `/api/productos/:id` | Actualizar (incluye stock) |
| DELETE | `/api/productos/:id` | Soft delete (desactivar) |
| PATCH | `/api/productos/:id/activar` | Reactivar |
| POST | `/api/productos/:id/reposiciones` | Sumar mercadería existente o ajustar stock. Admin, con motivo y clave de idempotencia. |

### Ventas
| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/ventas` | Listar ventas |
| GET | `/api/ventas/:id` | Detalle con items y datos fiscales |
| POST | `/api/ventas` | Registrar venta comercial (transaccional) |
| POST | `/api/ventas/:id/comprobante` | Asociar un comprobante preimpreso ya completado. Admin con clave de idempotencia. |
| PATCH | `/api/ventas/:id/anular` | Anular y revertir stock |

### Compras
| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/compras` | Listar compras |
| GET | `/api/compras/:id` | Detalle con items |
| POST | `/api/compras` | Registrar compra (actualiza stock y precio_compra) |
| PATCH | `/api/compras/:id/anular` | Anular y revertir stock |

### Caja
| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/caja` | Historial de cajas |
| GET | `/api/caja/activa` | Caja actualmente abierta |
| GET | `/api/caja/:id` | Detalle con ventas y resumen por tipo de pago |
| POST | `/api/caja/abrir` | Abrir caja con monto inicial |
| PATCH | `/api/caja/:id/cerrar` | Cerrar con resumen: ventas, ganancia bruta, diferencia |

### Otros
| Método | Ruta | Descripción |
|--------|------|-------------|
| GET/POST | `/api/clientes` | Listar / Crear |
| GET | `/api/clientes/:id/historial` | Ventas con saldo fiado verificable |
| POST | `/api/clientes/:id/fiado/cobrar` | Cobro total o parcial de los saldos verificados, de la venta más antigua a la más nueva |
| POST | `/api/clientes/:id/fiado/:ventaId/cobrar` | Cobro aplicado a una venta concreta del cliente |
| GET/POST | `/api/proveedores` | Listar / Crear |
| GET | `/api/proveedores/:id/historial` | Historial de compras al proveedor |
| GET/POST | `/api/consumo` | Historial / Registrar consumo propio |
| DELETE | `/api/consumo/:id/anular` | Anular consumo y revertir stock |
| GET/POST | `/api/configuracion` | Ver / Guardar datos del negocio y timbrado |

---

## Instalación y uso

### Requisitos
- Node.js 24 LTS. Se verificó con Node.js 24.15.0 y npm 11.12.1 en Windows.
- npm para instalar desde los lockfiles. `better-sqlite3` requiere un binario nativo compatible con Node y la plataforma.

### Instalación

```bash
git clone https://github.com/gabriell-e/adai-pos-system.git
cd adai-pos-system

# Backend
cd server
npm ci

# Frontend
cd ../client
npm ci
```

### Variables de entorno

Creá `server/.env` basándote en `server/.env.example`:

```env
TZ=America/Asuncion
JWT_SECRET=<valor_privado_aleatorio>
PORT=3001
```

### Base de datos

El backend inicializa el esquema SQLite al arrancar. Usá una copia del
código en otro directorio para datos de ejemplo. Los comandos de
inicialización escriben en `server/adai.db` de esa copia.

- `npm run seed` crea cuentas de administrador y cajero de demostración y carga datos de ejemplo.
- `npm run seed:prod` inicializa una instalación. Para crear el primer
  administrador requiere `ADAI_ADMIN_PASSWORD` en el entorno local de
  `server/`. Guardá el valor fuera de Git.

### Desarrollo

```bash
# Terminal 1 — Backend (puerto 3001)
cd server && npm run dev

# Terminal 2 — Frontend (puerto 5173)
cd client && npm run dev
```

El proxy de Vite redirige `/api/*` al backend automáticamente, sin problemas de CORS en desarrollo.

---

## Verificación y modo producción

Ejecutá estos comandos desde la raíz después de instalar ambos lockfiles.

```bash
npm --prefix client run lint
npm --prefix client run build
npm --prefix server test
node --test server/test/ui.edge.cjs
```

Las pruebas ejecutan Express en un puerto local efímero, con SQLite
sintético en un directorio temporal y SMTP bloqueado. El build permite
ejecutar también la prueba de archivos estáticos. La prueba de navegador
usa Edge en Windows. Si está instalado en otra ruta, indicá el ejecutable
con `ADAI_EDGE`. En operación, Express
sirve `client/dist` y la API desde `PORT`. La configuración del proxy
de Vite apunta a `localhost:3001` en desarrollo.

Consultá la [guía de respaldos](respaldos/nube/LEEME.md) para validar
copias aisladas y los [pendientes operativos](HANDOFF.md) antes de migrar
o intervenir en producción.

---

## Cómo vender por unidad, paquete o caja

La ficha del producto guarda **una sola existencia**. Al crear el
producto, ingresá el precio individual y elegí cómo se cuenta el stock.
Usá **Crear y configurar presentaciones** para agregar paquetes o cajas
con su contenido, precio y código de barras.

Por ejemplo, una caja de 12 y un paquete de 6 pueden compartir el mismo
producto. Una compra de 3 cajas suma 36 unidades al depósito. Si pagaste
Gs. 24.000 por caja, el costo registrado es Gs. 2.000 por unidad. Una
venta de 1 paquete y 2 unidades deja 28 unidades. Las equivalencias que
muestra Inventario describen esos mismos 28 artículos.

En Compras elegí cómo llegó la mercadería e ingresá el costo de esa
presentación. La venta conserva el costo por unidad vigente del stock
compartido en ese momento. En Nueva Venta escaneá su código o elegí la presentación.
Actualizar un contenido se aplica a operaciones futuras. Una anulación
usa la cantidad histórica registrada o la evidencia existente.

Ante un faltante, el administrador puede usar **Reponer** desde la venta
y seguir con su carrito. **Compra nueva** registra una compra con el costo
real. **Mercadería existente sin registrar** incorpora un ingreso.
**Ajuste de inventario** suma la diferencia de un recuento. Estas dos
últimas opciones registran el motivo y el movimiento de stock y mantienen
el costo vigente. El cajero puede pedir una reposición y usar
**Actualizar stock** cuando el administrador la registre.

## Operación de caja y fiado

- El cajero registra ventas propias, administra clientes y cobra fiado
  desde Ventas o Clientes usando su caja asignada. El catálogo muestra
  stock y precios de venta. Costos y reportes financieros requieren admin.
- En Clientes, tocá **Cobrar** junto a la deuda para ver las ventas
  pendientes. Podés elegir una venta, aplicar un pago a las más antiguas
  primero o usar **Cobrar la totalidad**. El modal muestra el saldo
  previsto y permite elegir el medio de pago. Un saldo histórico
  indeterminado requiere conciliación.
- Registrar una devolución o reintegro después de confirmar el movimiento
  real de dinero. Los cierres persistidos mantienen la foto original.
- Las escrituras de ventas, compras, cobros, gastos, ajustes y
  compensaciones requieren el encabezado Idempotency-Key con UUID v4.
  Repetir la clave y el mismo cuerpo devuelve la respuesta previa cuando
  el actor sigue autorizado. Con otro cuerpo responde 409.
- Los indicadores son simplificados e incluyen IVA. Los costos sin
  evidencia histórica se muestran como indeterminados.

Para diagnosticar una copia autorizada y aislada, ejecutar desde la raíz
node scripts/diagnosticar-historicos.js --copia seguido de su ruta
absoluta. El comando devuelve conteos sin modificar los datos.
Consultá el [plan de actualización y recuperación](HANDOFF.md) antes
de intervenir en el comercio.

## Facturas físicas preimpresas

Registrá la venta normalmente. En **Ventas → Detalle → Asociar factura
física**, elegí el talonario, ingresá el número que usaste y la fecha
del papel. Compará el número, la fecha, la condición y los importes del
comprobante original antes de confirmar. La asociación conserva el
número interno de venta y guarda la versión fiscal utilizada. Si anulás
la venta, el número asociado sigue registrado. Consultá el procedimiento
fiscal de anulación o corrección con el contador.

El administrador habilita el registro con
`ADAI_REGIMEN_DOCUMENTAL=preimpreso` después de confirmar que corresponde
al comercio. En **Configuración**, guardá RUC, razón social, timbrado,
vigencia, establecimiento, punto de expedición y los extremos impresos de
cada talonario. Registrá de nuevo el rango anterior si la instalación ya
usaba el contador automático. Los rangos se identifican por su versión,
y su disponibilidad refleja solamente los comprobantes conocidos por ADAI.
Verificá el papel y llevá el control de los utilizados fuera del sistema.

La ficha muestra importes con IVA incluido separados por tasa y calcula
la liquidación de referencia por tasa. Un descuento dentro de una sola
tasa se aplica a ese grupo. Los descuentos con tasas distintas y los
importes fraccionarios ambiguos requieren conciliación con el papel.
Una venta interna conserva las obligaciones fiscales que le correspondan.
El comprobante físico se completa y conserva por el procedimiento del
comercio. ADAI registra la referencia del papel.

Confirmá con el contador la situación del RUC, la obligación y la fecha de
inicio de emisión electrónica, las notificaciones de Marandu, la validez
del talonario y el tratamiento de correcciones, descuentos y redondeos.
[RG DNIT 21/24](https://www.dnit.gov.py/web/portal-institucional/w/resolucion-general-dnit-n-21/24)
[RG DNIT 52/26 y anexos](https://www.dnit.gov.py/web/e-kuatia/w/resoluci%C3%B3n-general-dnit-n%C2%B0-52/26-anexos-grupo-19-al-24-)
[Consulta de timbrado de la DNIT](https://www.dnit.gov.py/web/portal-institucional/servicios-online-sin-clave-de-acceso)

## Ensayo de actualización sobre una copia

Generá o conseguí un snapshot autónomo y autorizado mediante la API de
backup de SQLite. Guardalo fuera de `server/` y comprobá que esté libre
de archivos laterales. Desde la raíz, indicá su ruta absoluta:

```powershell
node scripts/ensayar-migracion.js --copia "C:/ruta/privada/respaldo.db"
```

El script duplica el snapshot en un directorio temporal fuera del
repositorio. Comprueba integridad, referencias, esquema, cantidad y
huella de filas, históricos y saldos agregados. Inicializa dos veces
la candidata para verificar que la segunda ejecución sea idempotente.
Deja `informe.json`, el original, la candidata y una copia de rollback
validada. El informe y las copias son privados. Revisá las diferencias
y los bloqueos operativos antes de programar una actualización.
Consultá el [plan de actualización y rollback](HANDOFF.md).

## Actualizaciones controladas en Windows

El actualizador recibe el hash completo de un commit disponible localmente.
Prepará la candidata y revisá el resultado en una copia autorizada. Cerrá
la caja desde la versión anterior y detenela normalmente antes del cambio.
La instalación de origen debe incorporar la barrera del actualizador.

```powershell
.\scripts\actualizar-produccion.ps1 -Check -Candidato $candidato
.\scripts\actualizar-produccion.ps1 -DryRun -Candidato $candidato -Copia $snapshotAbsoluto
.\scripts\actualizar-produccion.ps1 -Apply -Candidato $candidato -Confirmar $candidato
```

**Check** comprueba la versión, configuración, requisitos y estado del
puerto. Con `-Copia $snapshotAbsoluto` consulta la integridad y las cajas
abiertas de ese respaldo. **DryRun** instala las dependencias de la candidata desde lockfiles,
ejecuta lint, build y pruebas y ensaya SQLite en copias aisladas. **Apply**
toma un respaldo final consistente bajo exclusión, vuelve a migrar y
conciliar e instala la versión exacta. La API mantiene las escrituras
bloqueadas mientras el actualizador comprueba la salud y el build.

El informe local indica rutas de respaldo, fases y resultado. Conservá
sus datos en una ubicación privada. Si queda un diario activo por un fallo
antes de reabrir operaciones, consultá la guía y ejecutá:

```powershell
.\scripts\actualizar-produccion.ps1 -Recover -Confirmar $versionAnterior
```

Después de admitir operaciones con la candidata, cualquier vuelta a la
versión anterior requiere preservar y conciliar los movimientos nuevos.
[Guía de operación y rollback](docs/actualizacion-produccion.md)

## Decisiones técnicas destacadas

**SQLite sobre PostgreSQL** — Para un comercio de un solo local con baja concurrencia, SQLite es más que suficiente. Elimina la necesidad de configurar un servidor de base de datos y simplifica el deploy. El acceso usa sentencias SQL preparadas de better-sqlite3.

**Transacciones atómicas en ventas y compras** — Toda operación que toca stock, caja y registros contables ocurre dentro de una transacción de `better-sqlite3`. Si falla cualquier paso, nada se persiste. Esto garantiza consistencia sin lógica de rollback manual.

**IVA incluido en precio** — En Paraguay el precio de venta ya incluye IVA. La extracción es `IVA = total / 11` para tasa 10% y `total / 21` para tasa 5%, aplicada con `Math.round()` para trabajar en guaraníes enteros.

**Timestamps desde Node.js** — `CURRENT_TIMESTAMP` de SQLite usa UTC sin importar el timezone del sistema operativo. La función `ahora()` genera el timestamp directamente en Node.js con `America/Asuncion`, garantizando horario correcto independientemente del entorno.

**Soft delete en productos** — Los productos nunca se eliminan físicamente porque están referenciados en el historial de ventas. Se desactivan con `activo = 0` y se pueden reactivar en cualquier momento.

**precio_compra_unitario en detalle_venta** — El precio de compra se copia al momento de registrar la venta. Esto permite calcular la ganancia bruta real al cerrar caja, incluso si el precio de compra del producto cambia después.

---

## Roadmap

- [ ] Impresión de tickets y facturas en PDF
- [ ] Escáner de código de barras por cámara
- [x] Reportes de ventas por período
- [ ] Bot de WhatsApp para consulta de stock y notificación de deuda (Baileys)
- [x] Dashboard con gráficos de tendencia
- [x] Cobro de fiado parcial y total por medio de pago
- [ ] Multi-usuario simultáneo con sincronización
- [x] Exportación a Excel de ventas e inventario
- [ ] Exportación a Excel de movimientos de stock

---

## Autor

Desarrollado por **Gabriel** — Estudiante de Informática (4° año), Paraguay.

Proyecto construido como sistema real en producción para una despensa familiar y como primer proyecto de portfolio en GitHub, aplicando arquitectura REST, transacciones de base de datos, autenticación con JWT y buenas prácticas de desarrollo fullstack.
