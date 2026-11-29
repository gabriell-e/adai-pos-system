const fs = require('node:fs')
const path = require('node:path')
const Database = require('../server/node_modules/better-sqlite3')

const [opcion, argumento] = process.argv.slice(2)
if (opcion !== '--copia' || !argumento || !path.isAbsolute(argumento)) {
  console.error('Uso: node scripts/diagnosticar-historicos.js --copia <ruta absoluta a un snapshot autorizado>')
  process.exit(1)
}

try {
  const copia = fs.realpathSync(argumento)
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
    const base = tiene('detalle_venta', 'cantidad_base') ? 'd.cantidad_base' : 'NULL'
    const costo = tiene('detalle_venta', 'precio_compra_unitario') ? 'd.precio_compra_unitario' : 'NULL'
    const presentacion = tiene('detalle_venta', 'presentacion_id') ? 'd.presentacion_id' : 'NULL'
    const consumos = tiene('consumo_propio', 'precio_compra_unitario') ? 'precio_compra_unitario IS NULL' : '1'
    const idsCajas = tiene('ventas', 'caja_id') ? 'caja_id IS NULL' : '1'
    const report = {
      integridad: db.pragma('integrity_check', { simple: true }),
      referencias_invalidas: db.pragma('foreign_key_check').length,
      ventas_sin_caja_vinculada: contar(`SELECT COUNT(*) FROM ventas WHERE ${idsCajas}`),
      detalle_venta_sin_costo: contar(`SELECT COUNT(*) FROM detalle_venta d WHERE COALESCE(${costo}, 0) <= 0`),
      packs_sin_cantidad_base: contar(`SELECT COUNT(*) FROM detalle_venta d WHERE ${presentacion} IS NOT NULL AND ${base} IS NULL`),
      packs_reconstruibles_por_movimiento_unico: contar(`
        SELECT COUNT(*) FROM detalle_venta d WHERE ${presentacion} IS NOT NULL AND ${base} IS NULL
          AND (SELECT COUNT(*) FROM detalle_venta x WHERE x.venta_id=d.venta_id AND x.producto_id=d.producto_id) = 1
          AND (SELECT COUNT(*) FROM movimientos_stock m WHERE m.referencia_tipo='venta' AND m.tipo='salida'
            AND m.referencia_id=d.venta_id AND m.producto_id=d.producto_id AND m.cantidad > 0) = 1
      `),
      ventas_sin_movimientos: contar(`
        SELECT COUNT(*) FROM ventas v WHERE NOT EXISTS
          (SELECT 1 FROM movimientos_stock m WHERE m.referencia_tipo='venta' AND m.referencia_id=v.id AND m.tipo='salida')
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
        : "SELECT COUNT(*) FROM compras WHERE estado='anulada'")
    }
    console.log(JSON.stringify(report, null, 2))
  } finally { db.close() }
} catch (err) {
  console.error('Diagnóstico detenido:', err.message)
  process.exitCode = 1
}
