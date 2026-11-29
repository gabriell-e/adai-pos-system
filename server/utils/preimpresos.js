const { db } = require('../db')
const { errorOperacion } = require('./operaciones')

const fechaValida = fecha => {
  if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false
  const utc = new Date(fecha + 'T00:00:00Z')
  return Number.isFinite(utc.getTime()) && utc.toISOString().slice(0, 10) === fecha
}

const numerosRegistrados = ({ ruc, timbrado, establecimiento, punto_expedicion, factura_desde, factura_hasta }) => {
  const serie = establecimiento + '-' + punto_expedicion + '-'
  const formatear = n => serie + String(n).padStart(7, '0')
  const desde = formatear(factura_desde)
  const hasta = formatear(factura_hasta)
  return new Set(db.prepare(`
    SELECT numero_factura FROM comprobantes_preimpresos
    WHERE ruc = ? AND timbrado = ? AND numero_factura BETWEEN ? AND ?
    UNION
    SELECT v.numero_factura FROM ventas v LEFT JOIN configuracion c ON v.timbrado_id = c.id
    WHERE v.numero_factura BETWEEN ? AND ? AND length(v.numero_factura) = 15
      AND substr(v.numero_factura, 9) NOT GLOB '*[^0-9]*'
      AND (c.timbrado IS NULL OR c.timbrado = ?) AND (c.ruc IS NULL OR c.ruc = ?)
  `).pluck().all(ruc, timbrado, desde, hasta, desde, hasta, timbrado, ruc))
}

const importes = (venta, lineas) => {
  const bases = new Map()
  for (const { tasa_iva, subtotal } of lineas) {
    if (![0, 5, 10].includes(tasa_iva) || !Number.isFinite(subtotal) || subtotal < 0)
      throw errorOperacion(409, 'Hay importes o tasas históricas que requieren conciliación')
    if (subtotal > 0) bases.set(tasa_iva, (bases.get(tasa_iva) ?? 0) + subtotal)
  }
  if (!lineas.length || !Number.isSafeInteger(venta.total) || venta.total <= 0)
    throw errorOperacion(409, 'La venta no tiene un detalle fiscal verificable')
  const grupos = [...bases]
  if (grupos.length === 1) bases.set(grupos[0][0], venta.total)
  else {
    if (venta.descuento > 0)
      throw errorOperacion(409, 'El descuento con tasas distintas requiere conciliar la distribución con el original')
    for (const [tasa, subtotal] of grupos) {
      const redondeado = Math.round(subtotal)
      if (Math.abs(redondeado - subtotal) > Math.max(1, subtotal) * Number.EPSILON * 4)
        throw errorOperacion(409, 'Los importes fraccionarios por tasa requieren conciliación con el original')
      bases.set(tasa, redondeado)
    }
  }
  const gravado10 = bases.get(10) ?? 0
  const gravado5 = bases.get(5) ?? 0
  const exento = bases.get(0) ?? 0
  const bruto = grupos.reduce((suma, [, base]) => suma + base, 0)
  if (Math.round(bruto - (venta.descuento ?? 0)) !== venta.total || gravado10 + gravado5 + exento !== venta.total)
    throw errorOperacion(409, 'Los subtotales no coinciden con el total de la venta')
  return { total: venta.total, subtotal_gravado_10: gravado10, subtotal_gravado_5: gravado5,
    subtotal_exento: exento, iva_10: Math.round(gravado10 / 11), iva_5: Math.round(gravado5 / 21) }
}

module.exports = { fechaValida, numerosRegistrados, importes }
