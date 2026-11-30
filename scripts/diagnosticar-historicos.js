const fs = require('node:fs')
const path = require('node:path')
const Database = require('../server/node_modules/better-sqlite3')
const porcentaje = (cantidad, total) => total ? Math.round(cantidad * 10000 / total) / 100 : null

function detalles(db, tiene, tipo) {
  const tabla = 'detalle_' + tipo
  const referencia = tipo + '_id'
  const direccion = tipo === 'venta' ? 'salida' : 'entrada'
  const base = tiene(tabla, 'cantidad_base') ? 'd.cantidad_base' : 'NULL'
  const costo = tiene(tabla, 'precio_compra_unitario') ? 'd.precio_compra_unitario' : 'NULL'
  const presentacion = tiene(tabla, 'presentacion_id') ? 'd.presentacion_id' : 'NULL'
  return db.prepare(`
    WITH movimientos AS (
      SELECT referencia_id, producto_id, COUNT(*) AS lineas, MAX(cantidad) AS unidades
      FROM movimientos_stock WHERE referencia_tipo = ? AND tipo = ? GROUP BY referencia_id, producto_id
    ), detalle AS (
      SELECT *, COUNT(*) OVER (PARTITION BY ${referencia}, producto_id) AS lineas FROM ${tabla}
    )
    SELECT d.${referencia} AS operacion, d.producto_id, ${base} AS base, ${costo} AS costo,
      (${presentacion} IS NOT NULL) AS presentacion, CASE
        WHEN typeof(${base}) IN ('integer', 'real') AND ${base} > 0 THEN 'guardada'
        WHEN ${base} IS NOT NULL THEN 'indeterminada'
        WHEN ${presentacion} IS NULL AND typeof(d.cantidad) IN ('integer', 'real') AND d.cantidad > 0 THEN 'directa'
        WHEN d.lineas = 1 AND m.lineas = 1 AND typeof(m.unidades) IN ('integer', 'real') AND m.unidades > 0 THEN 'movimiento_unico'
        ELSE 'indeterminada'
      END AS fuente
    FROM detalle d LEFT JOIN movimientos m ON m.referencia_id=d.${referencia} AND m.producto_id=d.producto_id
  `).all(tipo, direccion)
}

function cantidades(lineas) {
  const faltantes = lineas.filter(l => l.base === null)
  return {
    lineas: lineas.length, sin_cantidad_base: faltantes.length,
    porcentaje_sin_cantidad_base: porcentaje(faltantes.length, lineas.length),
    recuperables_de_cantidad_directa: faltantes.filter(l => l.fuente === 'directa').length,
    recuperables_de_movimiento_unico: faltantes.filter(l => l.fuente === 'movimiento_unico').length,
    sin_cantidad_base_indeterminadas: faltantes.filter(l => l.fuente === 'indeterminada').length,
    cantidad_base_invalida: lineas.filter(l => l.base !== null && l.fuente === 'indeterminada').length
  }
}

function costos(filas) {
  const resultado = { conocido_positivo: 0, sin_dato: 0, cero_sin_evidencia: 0, invalido: 0 }
  for (const { costo } of filas) {
    if (costo === null) resultado.sin_dato++
    else if (!Number.isFinite(costo) || costo < 0) resultado.invalido++
    else if (costo === 0) resultado.cero_sin_evidencia++
    else resultado.conocido_positivo++
  }
  return resultado
}

const indeterminado = costo => !Number.isFinite(costo) || costo <= 0
const monto = ventas => ventas.reduce((suma, v) => suma + (v.total ?? 0), 0)

function agregarPorMes(filas, resumir) {
  const meses = new Map()
  for (const fila of filas) {
    const periodo = fila.periodo ?? 'sin_fecha_valida'
    if (!meses.has(periodo)) meses.set(periodo, [])
    meses.get(periodo).push(fila)
  }
  return [...meses].map(([periodo, filasMes]) => ({ periodo, ...resumir(filasMes) }))
}

function alcanceCostos(db, tiene, lineasVenta) {
  const costosDetalle = costos(lineasVenta)
  const ventasSinCosto = new Set(lineasVenta.filter(l => indeterminado(l.costo)).map(l => l.operacion))
  const ventasSinCantidad = new Set(lineasVenta.filter(l => l.fuente === 'indeterminada').map(l => l.operacion))
  const conDetalle = new Set(lineasVenta.map(l => l.operacion))
  const ventas = db.prepare("SELECT id, estado, total, strftime('%Y-%m', creado_en) AS periodo FROM ventas ORDER BY periodo, id")
    .all().map(v => ({ ...v, afectada: ventasSinCosto.has(v.id) || ventasSinCantidad.has(v.id) || !conDetalle.has(v.id) }))
  const completadas = ventas.filter(v => v.estado === 'completada')
  const afectadas = ventas.filter(v => v.afectada)
  const completadasAfectadas = completadas.filter(v => v.afectada)
  const costoConsumo = tiene('consumo_propio', 'precio_compra_unitario') ? 'precio_compra_unitario' : 'NULL'
  const consumos = db.prepare(`SELECT producto_id, ${costoConsumo} AS costo, strftime('%Y-%m', creado_en) AS periodo FROM consumo_propio ORDER BY periodo`).all()
  const costosConsumo = costos(consumos)
  const consumosAfectados = consumos.filter(c => indeterminado(c.costo))
  const porProducto = new Map()
  const sumar = (productoId, campo) => {
    if (!porProducto.has(productoId)) porProducto.set(productoId, {
      producto_id: productoId, detalles_venta_sin_costo: 0, detalles_venta_sin_cantidad: 0, consumos_sin_costo: 0
    })
    porProducto.get(productoId)[campo]++
  }
  for (const linea of lineasVenta) {
    if (indeterminado(linea.costo)) sumar(linea.producto_id, 'detalles_venta_sin_costo')
    else if (linea.fuente === 'indeterminada') sumar(linea.producto_id, 'detalles_venta_sin_cantidad')
  }
  for (const consumo of consumosAfectados) sumar(consumo.producto_id, 'consumos_sin_costo')
  const nombreProducto = db.prepare('SELECT nombre FROM productos WHERE id = ?').pluck()
  return {
    ventas: {
      total: ventas.length, afectadas: afectadas.length, porcentaje_afectadas: porcentaje(afectadas.length, ventas.length),
      completadas: completadas.length, completadas_afectadas: completadasAfectadas.length,
      porcentaje_completadas_afectadas: porcentaje(completadasAfectadas.length, completadas.length),
      monto_total_completadas: monto(completadas), monto_completadas_afectadas: monto(completadasAfectadas),
      porcentaje_monto_completadas_afectadas: porcentaje(monto(completadasAfectadas), monto(completadas)),
      otros_estados_afectadas: afectadas.length - completadasAfectadas.length,
      sin_detalle: ventas.filter(v => !conDetalle.has(v.id)).length,
      por_periodo: agregarPorMes(afectadas, filas => {
        const vigentes = filas.filter(v => v.estado === 'completada')
        return {
          ventas_completadas_afectadas: vigentes.length,
          monto_ventas_completadas_afectadas: monto(vigentes),
          ventas_otros_estados_afectadas: filas.length - vigentes.length
        }
      })
    },
    detalles_venta: {
      total: lineasVenta.length, ...costosDetalle,
      porcentaje_costo_indeterminado: porcentaje(lineasVenta.length - costosDetalle.conocido_positivo, lineasVenta.length),
      con_costo_conocido_y_cantidad_indeterminada: lineasVenta.filter(l => l.costo > 0 && l.fuente === 'indeterminada').length
    },
    consumo_propio: {
      total: consumos.length, ...costosConsumo, porcentaje_indeterminado: porcentaje(consumosAfectados.length, consumos.length),
      por_periodo: agregarPorMes(consumosAfectados, filas => ({ indeterminados: filas.length }))
    },
    por_producto: [...porProducto.values()].sort((a, b) => a.producto_id - b.producto_id)
      .map(p => ({ ...p, nombre: nombreProducto.get(p.producto_id) ?? null })),
    evidencia: {
      cero: 'Un cero legado puede ser un costo real o un valor de relleno. El esquema carece de procedencia para distinguirlos.',
      costos_reconstruidos: 0,
      motivo: 'Compras, presentaciones y catálogo actual no demuestran el costo vigente de una operación antigua.',
      importacion: 'El esquema carece de procedencia de importación. Una venta sin caja vinculada no prueba que fue importada.'
    }
  }
}

const [opcion, argumento] = process.argv.slice(2)
if (opcion !== '--copia' || !argumento || !path.isAbsolute(argumento)) {
  console.error('Uso: node scripts/diagnosticar-historicos.js --copia <ruta absoluta a un snapshot autorizado>')
  process.exit(1)
}

try {
  const copia = fs.realpathSync(argumento)
  if (!fs.statSync(copia).isFile())
    throw new Error('El diagnóstico requiere un archivo SQLite')
  if (['-wal', '-shm', '-journal'].some(sufijo => fs.existsSync(copia + sufijo)))
    throw new Error('El diagnóstico requiere un snapshot autónomo sin archivos laterales')
  const servidor = fs.realpathSync(path.join(__dirname, '..', 'server'))
  const relativa = path.relative(servidor, copia)
  if (!path.isAbsolute(relativa) && !relativa.startsWith('..' + path.sep))
    throw new Error('El diagnóstico requiere una copia fuera del directorio del servidor')
  const operativa = path.join(servidor, 'adai.db')
  if (fs.existsSync(operativa)) {
    const a = fs.statSync(copia, { bigint: true })
    const b = fs.statSync(operativa, { bigint: true })
    if (a.ino !== 0n && a.dev === b.dev && a.ino === b.ino) throw new Error('La ruta corresponde al archivo operativo')
  }
  const db = new Database(copia, { readonly: true, fileMustExist: true })
  try {
    db.pragma('query_only = ON')
    const tiene = (tabla, columna) => db.pragma(`table_info(${tabla})`).some(c => c.name === columna)
    const contar = sql => db.prepare(sql).pluck().get()
    const venta = detalles(db, tiene, 'venta')
    const compra = detalles(db, tiene, 'compra')
    const costosHistoricos = alcanceCostos(db, tiene, venta)
    const consumos = tiene('consumo_propio', 'precio_compra_unitario') ? 'precio_compra_unitario IS NULL' : '1'
    const idsCajas = tiene('ventas', 'caja_id') ? 'caja_id IS NULL' : '1'
    const report = {
      integridad: db.pragma('integrity_check', { simple: true }),
      referencias_invalidas: db.pragma('foreign_key_check').length,
      ventas_sin_caja_vinculada: contar(`SELECT COUNT(*) FROM ventas WHERE ${idsCajas}`),
      detalle_venta_sin_costo: venta.length - costosHistoricos.detalles_venta.conocido_positivo,
      packs_sin_cantidad_base: venta.filter(l => l.presentacion && l.base === null).length,
      packs_reconstruibles_por_movimiento_unico: venta.filter(l => l.presentacion && l.fuente === 'movimiento_unico').length,
      ventas_sin_movimientos: contar(`
        SELECT COUNT(*) FROM ventas v WHERE NOT EXISTS
          (SELECT 1 FROM (SELECT DISTINCT referencia_id FROM movimientos_stock WHERE referencia_tipo='venta' AND tipo='salida') m
            WHERE m.referencia_id=v.id)
      `),
      movimientos_sin_operacion: contar(`
        SELECT COUNT(*) FROM movimientos_stock m WHERE
          (m.referencia_tipo='venta' AND NOT EXISTS (SELECT 1 FROM ventas v WHERE v.id=m.referencia_id)) OR
          (m.referencia_tipo='compra' AND NOT EXISTS (SELECT 1 FROM compras c WHERE c.id=m.referencia_id))
      `),
      movimientos_no_positivos_de_venta_o_compra: contar(`
        SELECT COUNT(*) FROM movimientos_stock
        WHERE referencia_tipo IN ('venta','compra') AND cantidad <= 0
      `),
      consumos_sin_costo: contar(`SELECT COUNT(*) FROM consumo_propio WHERE ${consumos}`),
      codigos_ambiguos: contar(`
        SELECT COUNT(*) FROM (
          SELECT codigo FROM (
            SELECT codigo_barras AS codigo, id AS producto, NULL AS presentacion FROM productos
            UNION ALL SELECT codigo_barras, producto_id, id FROM presentaciones_producto
          ) WHERE codigo IS NOT NULL AND codigo <> '' GROUP BY codigo
          HAVING COUNT(DISTINCT producto) > 1 OR COUNT(DISTINCT presentacion) > 1
        )
      `),
      compras_anuladas_sin_historial_de_costo: contar(tiene('costos_compra', 'compra_id')
        ? "SELECT COUNT(*) FROM compras c WHERE c.estado='anulada' AND NOT EXISTS (SELECT 1 FROM costos_compra cc WHERE cc.compra_id=c.id)"
        : "SELECT COUNT(*) FROM compras WHERE estado='anulada'"),
      costos_historicos: costosHistoricos,
      catalogo_actual: db.prepare(`
        SELECT COUNT(*) AS productos_activos,
          COUNT(*) FILTER (WHERE precio_compra IS NULL OR precio_compra <= 0
            OR typeof(precio_compra) NOT IN ('integer', 'real')) AS activos_sin_costo_base_positivo
        FROM productos WHERE activo = 1
      `).get(),
      cantidades_base: { ventas: cantidades(venta), compras: cantidades(compra) }
    }
    console.log(JSON.stringify(report, null, 2))
  } finally { db.close() }
} catch (err) {
  console.error('Diagnóstico detenido:', err.message)
  process.exitCode = 1
}
