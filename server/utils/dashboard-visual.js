const { db } = require('../db')
const { rango, positivo, costoValido, cantidadHistorica } = require('./finanzas')

const costoVisual = alias => `CASE
  WHEN ${costoValido(alias + '.precio_compra_unitario', alias + '.costo_cero_confirmado')}
    THEN ${alias}.precio_compra_unitario
  WHEN ${positivo('p.precio_compra')} THEN p.precio_compra END`

function consumoVisualPorDia(desde, hasta) {
  const periodo = rango('c', desde, hasta)
  const valido = `${costoValido('c.precio_compra_unitario', 'c.costo_cero_confirmado')} AND ${positivo('c.cantidad')}`
  const costo = costoVisual('c')
  return db.prepare(`
    SELECT date(c.creado_en) AS dia, SUM(c.cantidad) AS unidades,
      CASE WHEN COUNT(*) FILTER (WHERE NOT (${valido})) = 0
        THEN SUM(c.cantidad * c.precio_compra_unitario) END AS monto,
      CASE WHEN COUNT(*) FILTER (WHERE NOT (${valido})) > 0
        AND COUNT(*) FILTER (WHERE NOT ${positivo('c.cantidad')} OR (${costo}) IS NULL) = 0
        THEN SUM(c.cantidad * (${costo})) END AS estimacion_visual
    FROM consumo_propio c LEFT JOIN productos p ON c.producto_id = p.id
    WHERE ${periodo.sql} GROUP BY dia ORDER BY dia
  `).all(...periodo.args)
}

function totalesVisuales(resumen, desde, hasta, consumos) {
  const consumo = resumen.costo_consumo_propio ?? (consumos.length &&
    consumos.every(d => d.monto != null || d.estimacion_visual != null)
    ? consumos.reduce((total, d) => total + (d.monto ?? d.estimacion_visual), 0) : null)
  let costo = resumen.costo_mercaderia
  if (costo == null) {
    const periodo = rango('v', desde, hasta)
    const unitario = costoVisual('dv')
    costo = db.prepare(`
      SELECT CASE WHEN COUNT(*) FILTER (WHERE NOT ${positivo(cantidadHistorica)} OR (${unitario}) IS NULL) = 0
        THEN SUM((${cantidadHistorica}) * (${unitario})) END
      FROM ventas v LEFT JOIN detalle_venta dv ON dv.venta_id = v.id
      LEFT JOIN productos p ON p.id = dv.producto_id
      WHERE v.estado = 'completada' AND ${periodo.sql}
    `).pluck().get(...periodo.args)
  }
  const resultado = costo == null || consumo == null || resumen.gastos_operativos == null
    ? null : resumen.ventas_netas - costo - resumen.gastos_operativos - consumo
  return { costo_mercaderia: costo, costo_consumo_propio: consumo,
    resultado_despues_consumo: resumen.resultado_despues_consumo ?? resultado }
}

module.exports = { consumoVisualPorDia, totalesVisuales }
