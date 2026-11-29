const { db } = require('../db')

const descontarStock = (productoId, cantidad) => {
  const producto = db.prepare('SELECT stock, nombre FROM productos WHERE id = ?').get(productoId)
  const restante = producto.stock - cantidad
  const tolerancia = Math.max(Math.abs(producto.stock), cantidad) * Number.EPSILON * 4
  if (!Number.isFinite(cantidad) || cantidad <= 0 || !Number.isFinite(restante) || restante < -tolerancia)
    throw Object.assign(new Error(`Stock insuficiente o inválido para "${producto.nombre}". Disponible: ${producto.stock}`), { producto_id: productoId })
  db.prepare('UPDATE productos SET stock = ? WHERE id = ?').run(Math.max(0, restante), productoId)
}

const movimientosOriginales = (tipo, direccion, id) => {
  const esVenta = tipo === 'venta'
  const tabla = esVenta ? 'detalle_venta' : 'detalle_compra'
  const referencia = esVenta ? 'venta_id' : 'compra_id'
  const detalle = db.prepare(`
    SELECT d.producto_id, COUNT(*) AS lineas,
      SUM(COALESCE(d.cantidad_base, CASE WHEN d.presentacion_id IS NULL THEN d.cantidad END)) AS cantidad,
      COUNT(*) FILTER (WHERE d.cantidad_base IS NULL AND d.presentacion_id IS NOT NULL) AS faltantes
    FROM ${tabla} d WHERE d.${referencia} = ? GROUP BY d.producto_id
  `).all(id)
  const movimientos = db.prepare(`
    SELECT producto_id, SUM(cantidad) AS cantidad, COUNT(*) AS lineas,
      COUNT(*) FILTER (WHERE cantidad <= 0) AS invalidos
    FROM movimientos_stock WHERE referencia_tipo = ? AND referencia_id = ? AND tipo = ?
    GROUP BY producto_id
  `).all(tipo, id, direccion)
  const porProducto = new Map(movimientos.map(m => [m.producto_id, m]))
  if (!detalle.length || movimientos.some(m => !detalle.some(d => d.producto_id === m.producto_id)))
    throw new Error('El historial de stock requiere conciliación')
  return detalle.map(d => {
    const movimiento = porProducto.get(d.producto_id)
    const discrepancia = movimiento && !d.faltantes && Math.abs(d.cantidad - movimiento.cantidad) >
      Math.max(d.cantidad, movimiento.cantidad) * Number.EPSILON * 8
    if (movimiento?.invalidos || discrepancia || (d.faltantes && movimiento?.lineas !== d.lineas))
      throw new Error('La cantidad histórica requiere conciliación para el producto ' + d.producto_id)
    const cantidad = movimiento?.cantidad ?? d.cantidad
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw new Error('Cantidad histórica inválida')
    return { producto_id: d.producto_id, cantidad }
  })
}

module.exports = { descontarStock, movimientosOriginales }
