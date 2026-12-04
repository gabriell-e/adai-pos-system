const { db } = require('../db')
const { saldoPendiente } = require('./fiado')

const cantidadHistorica = `COALESCE(dv.cantidad_base, CASE
  WHEN dv.presentacion_id IS NULL THEN dv.cantidad
  WHEN (SELECT COUNT(*) FROM detalle_venta d WHERE d.venta_id = dv.venta_id AND d.producto_id = dv.producto_id) = 1
  THEN (SELECT CASE WHEN COUNT(*) = 1 THEN MAX(m.cantidad) END FROM movimientos_stock m
    WHERE m.referencia_tipo = 'venta' AND m.referencia_id = dv.venta_id
      AND m.tipo = 'salida' AND m.producto_id = dv.producto_id)
END)`
const positivo = campo => `(typeof(${campo}) IN ('integer', 'real') AND ${campo} > 0 AND ${campo} < 1e999)`
const costoValido = (campo, confirmado) => `(${positivo(campo)} OR (${confirmado} = 1 AND ${campo} IS 0))`
const costoHistorico = `(CASE WHEN ${costoValido('dv.precio_compra_unitario', 'dv.costo_cero_confirmado')} AND ${positivo(cantidadHistorica)}
  THEN dv.precio_compra_unitario * (${cantidadHistorica}) END)`

const rango = (alias, desde, hasta) => ({
  sql: [
    desde ? `${alias}.creado_en >= ?` : null,
    hasta ? `${alias}.creado_en < date(?, '+1 day')` : null
  ].filter(Boolean).join(' AND ') || '1',
  args: [desde, hasta].filter(Boolean)
})

const resumenFinanciero = ({ desde, hasta, cajaId, where, params, segmentado = false, filtroMovimientos, usuarioId } = {}) => {
  const periodoVentas = rango('v', desde, hasta)
  const ventasWhere = where ?? [
    "v.estado = 'completada'", periodoVentas.sql,
    cajaId != null ? 'v.caja_id = ?' : '1',
    usuarioId != null ? 'v.usuario_id = ?' : '1'
  ].join(' AND ')
  const ventasArgs = params ?? [...periodoVentas.args, ...[cajaId, usuarioId].filter(x => x != null)]
  const ventas = db.prepare(`
    SELECT COUNT(*) AS cantidad_ventas, COALESCE(SUM(v.total), 0) AS ventas_netas,
      COALESCE(SUM(${saldoPendiente}), 0) AS deuda_pendiente,
      COUNT(*) FILTER (WHERE (${saldoPendiente}) IS NULL) AS deudas_indeterminadas
    FROM ventas v WHERE ${ventasWhere}
  `).get(...ventasArgs)
  const costos = db.prepare(`
    SELECT COALESCE(SUM(${costoHistorico}), 0) AS conocido,
      COUNT(*) FILTER (WHERE ${costoHistorico} IS NULL OR dv.id IS NULL) AS faltantes
    FROM ventas v LEFT JOIN detalle_venta dv ON dv.venta_id = v.id
    WHERE ${ventasWhere}
  `).get(...ventasArgs)
  const periodoGastos = rango('g', desde, hasta)
  const periodoConsumo = rango('c', desde, hasta)
  const gastos = segmentado ? null : db.prepare(`
    SELECT COALESCE(SUM(g.monto),0) AS total, COUNT(*) AS cantidad FROM gastos g
    WHERE g.estado = 'registrado' AND ${periodoGastos.sql} ${cajaId == null ? '' : 'AND g.caja_id = ?'}
  `).get(...periodoGastos.args, ...[cajaId].filter(x => x != null))
  const consumoValido = `${costoValido('c.precio_compra_unitario', 'c.costo_cero_confirmado')} AND ${positivo('c.cantidad')}`
  const consumo = segmentado ? null : db.prepare(`
    SELECT COALESCE(SUM(c.precio_compra_unitario * c.cantidad) FILTER (WHERE ${consumoValido}),0) AS conocido,
      COUNT(*) FILTER (WHERE NOT (${consumoValido})) AS faltantes
    FROM consumo_propio c WHERE ${periodoConsumo.sql} ${cajaId == null ? '' : 'AND c.caja_id = ?'}
  `).get(...periodoConsumo.args, ...[cajaId].filter(x => x != null))
  const costo = costos.faltantes ? null : costos.conocido
  const bruto = costo == null ? null : ventas.ventas_netas - costo
  const operativo = bruto == null || !gastos ? null : bruto - gastos.total
  const costoConsumo = consumo && !consumo.faltantes ? consumo.conocido : null
  const periodoCaja = rango('m', desde, hasta)
  const movimientoArgs = [...periodoCaja.args, ...[cajaId, usuarioId].filter(x => x != null)]
  const filtroMov = filtroMovimientos?.sql
    ? `AND EXISTS (SELECT 1 FROM ventas v WHERE v.id = m.venta_id AND ${filtroMovimientos.sql})` : ''
  if (filtroMov) movimientoArgs.push(...filtroMovimientos.args)
  const movimientos = db.prepare(`
    SELECT m.tipo, m.medio, SUM(m.monto) AS monto FROM movimientos_caja m
    WHERE ${periodoCaja.sql} ${cajaId == null ? '' : 'AND m.caja_id = ?'}
      ${usuarioId == null ? '' : 'AND m.usuario_id = ?'} ${filtroMov}
    GROUP BY m.tipo, m.medio
  `).all(...movimientoArgs)
  // Los cobros históricos sin medio confirmado quedan fuera del registro monetario.
  const cobros = movimientos.filter(m => m.tipo === 'venta' || m.tipo === 'fiado')
  const cobrosPorMedio = {}
  for (const m of cobros) cobrosPorMedio[m.medio] = (cobrosPorMedio[m.medio] ?? 0) + m.monto
  const cobrosIncompletos = cajaId == null && db.prepare(`
    SELECT EXISTS(SELECT 1 FROM ventas v WHERE ${periodoVentas.sql}
      AND v.caja_id IS NULL AND v.estado = 'completada' AND v.total > 0
      ${usuarioId == null ? '' : 'AND v.usuario_id = ?'}
    ) AS incompleto
  `).get(...periodoVentas.args, ...[usuarioId].filter(x => x != null)).incompleto
  return { ...ventas,
    costo_mercaderia: costo, costo_mercaderia_conocido: costos.conocido, lineas_costo_indeterminado: costos.faltantes,
    ganancia_bruta_simplificada: bruto, gastos_operativos: gastos?.total ?? null, cantidad_gastos: gastos?.cantidad ?? null,
    resultado_operativo_simplificado: operativo, costo_consumo_propio: costoConsumo,
    consumos_costo_indeterminado: consumo?.faltantes ?? null,
    resultado_despues_consumo: operativo == null || costoConsumo == null ? null : operativo - costoConsumo,
    cobros_por_medio: cobrosPorMedio, total_cobrado: cobros.reduce((total, m) => total + m.monto, 0),
    cobros_incompletos: Boolean(cobrosIncompletos), movimientos_por_medio: movimientos, periodo_segmentado: segmentado
  }
}

const efectivoEsperado = (inicial, movimientos) => inicial + movimientos.reduce((total, m) => {
  if (m.medio !== 'efectivo') return total
  return total + (['gasto', 'reembolso', 'retiro'].includes(m.tipo) ? -m.monto : m.monto)
}, 0)

module.exports = { rango, positivo, costoValido, costoHistorico, cantidadHistorica, resumenFinanciero, efectivoEsperado }
