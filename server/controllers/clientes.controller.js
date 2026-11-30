const { cobrarDeudas } = require('../utils/cobros')
const { ejecutarOperacion, errorOperacion } = require('../utils/operaciones')
const { db } = require('../db')
const { ahora } = require('../utils/fecha')
const { saldoPendiente } = require('../utils/fiado')

// Deuda pendiente de un cliente.
//
// Son dos cosas distintas y hay que sumarlas:
//   1. Ventas totalmente fiadas (tipo_pago = 'fiado'): debe todo el total.
//   2. Ventas mixtas con una parte fiada: solo lo que quedo en el reparto como
//      'fiado'. El resto del pago_detalle ya se cobro y no es deuda.
//
// La consulta anterior solo miraba condicion_venta = 'credito', asi que las
// ventas mixtas no contaban y la deuda de esos clientes aparecia en 0. Ademas
// contaba las ventas anuladas, que ya no son deuda de nadie.
//
// El fiado de las mixtas sale de pago_detalle, que es texto JSON. Se usa
// json_extract sobre el valor de cada elemento: el CAST a REAL de j.value
// daria 0 porque ahi va el objeto entero serializado, no el numero.
const DEUDA_INDETERMINADA = `EXISTS (
  SELECT 1 FROM ventas v WHERE v.cliente_id = c.id AND (${saldoPendiente}) IS NULL
)`

const DEUDA_CLIENTE = `
  COALESCE((
    SELECT SUM(${saldoPendiente}) FROM ventas v
    WHERE v.cliente_id = c.id AND v.fiado_pagada = 0 AND v.estado = 'completada'
  ), 0)
`

const getAll = (req, res) => {
  try {
    const clientes = db.prepare(`
      SELECT c.*,
        ${DEUDA_CLIENTE} AS deuda_total, ${DEUDA_INDETERMINADA} AS deuda_indeterminada
      FROM clientes c
      ORDER BY c.nombre
    `).all()
    res.json(clientes)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const getById = (req, res) => {
  try {
    const cliente = db.prepare(`
      SELECT c.*, ${DEUDA_CLIENTE} AS deuda_total, ${DEUDA_INDETERMINADA} AS deuda_indeterminada
      FROM clientes c
      WHERE c.id = ?
    `).get(req.params.id)
    if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' })
    res.json(cliente)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const getHistorial = (req, res) => {
  try {
    // Incluye las ventas mixtas que quedaron con saldo fiado, que antes no
    // aparecian porque solo se buscaban las de condicion_venta = 'credito'.
    const ventas = db.prepare(`
      SELECT v.id, v.numero_factura, v.total, v.tipo_pago, v.usuario_id,
             v.condicion_venta, v.estado, v.fiado_pagada, v.creado_en,
             v.pago_detalle,
             CASE
               WHEN v.fiado_pagada = 0 AND v.estado = 'completada' THEN ${saldoPendiente}
               ELSE 0
             END AS monto_fiado
      FROM ventas v
      WHERE v.cliente_id = ?
        AND v.fiado_pagada = 0 AND (${saldoPendiente}) > 0
      ORDER BY v.creado_en DESC
    `).all(req.params.id)
    res.json(req.usuario.rol === 'admin' ? ventas : ventas.map(v => ({
      id: v.id, monto_fiado: v.monto_fiado, creado_en: v.creado_en,
      estado: v.estado, propia: v.usuario_id === req.usuario.id
    })))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const create = (req, res) => {
  const { nombre, ruc_ci, telefono, email } = req.body ?? {}
    if (!nombre?.trim())       return res.status(400).json({ error: 'El nombre es obligatorio' })
    if (nombre.length > 100)   return res.status(400).json({ error: 'Nombre demasiado largo' })
    if (telefono?.length > 20) return res.status(400).json({ error: 'Teléfono inválido' })
    if (ruc_ci?.length > 20)   return res.status(400).json({ error: 'RUC/CI inválido' })
  try {
    const result = db.prepare(`
      INSERT INTO clientes (nombre, ruc_ci, telefono, email, creado_en)
      VALUES (?, ?, ?, ?, ?)
    `).run(nombre.trim(), ruc_ci || null, telefono || null, email || null, ahora())
    res.status(201).json({ id: result.lastInsertRowid, ...req.body })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const update = (req, res) => {
  const { nombre, ruc_ci, telefono, email } = req.body ?? {}
  if (typeof nombre !== 'string' || !nombre.trim()) return res.status(400).json({ error: 'El nombre es obligatorio' })

  try {
    const result = db.prepare(`
      UPDATE clientes SET nombre = ?, ruc_ci = ?, telefono = ?, email = ?
      WHERE id = ?
    `).run(nombre.trim(), ruc_ci || null, telefono || null, email || null, req.params.id)
    if (result.changes === 0) return res.status(404).json({ error: 'Cliente no encontrado' })
    res.json({ id: Number(req.params.id), ...req.body })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const remove = (req, res) => {
  try {
    const ventas = db.prepare('SELECT COUNT(*) as total FROM ventas WHERE cliente_id = ?').get(req.params.id)
    if (ventas.total > 0) {
      return res.status(409).json({ error: 'No se puede eliminar, tiene ventas asociadas' })
    }
    const result = db.prepare('DELETE FROM clientes WHERE id = ?').run(req.params.id)
    if (result.changes === 0) return res.status(404).json({ error: 'Cliente no encontrado' })
    res.json({ mensaje: 'Cliente eliminado' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const cobrarSaldo = (req, res) => {
  const cliente = Number(req.params.id)
  try {
    const resultado = ejecutarOperacion(req, 'fiado.cobrar_cliente', () => {
      const deudas = db.prepare(`
        SELECT v.id, v.total, ${saldoPendiente} AS saldo FROM ventas v
        WHERE v.cliente_id = ? AND v.estado = 'completada' AND v.fiado_pagada = 0
          AND v.tipo_pago IN ('fiado','mixto')
        ORDER BY v.creado_en, v.id
      `).all(cliente)
      return cobrarDeudas(req.usuario, cliente, deudas, req.body?.monto, req.body?.medio)
    }, () => {
      if (!db.prepare('SELECT 1 FROM clientes WHERE id = ?').get(cliente))
        throw errorOperacion(404, 'Cliente no encontrado')
    })
    res.json(resultado)
  } catch (err) {
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'No se pudo registrar el cobro' })
  }
}

const getDetalleFiado = (req, res) => {
  const venta = db.prepare(`SELECT v.id FROM ventas v
    WHERE v.id = ? AND v.cliente_id = ? AND v.estado = 'completada'
      AND v.fiado_pagada = 0 AND (${saldoPendiente}) > 0`).get(req.params.ventaId, req.params.id)
  if (!venta) return res.status(404).json({ error: 'Venta pendiente no encontrada' })
  return res.json(db.prepare(`
    SELECT dv.id, COALESCE(p.nombre, 'Producto sin ficha') AS producto, pp.nombre AS presentacion,
      dv.cantidad, dv.subtotal
    FROM detalle_venta dv
    LEFT JOIN productos p ON p.id = dv.producto_id
    LEFT JOIN presentaciones_producto pp ON pp.id = dv.presentacion_id
    WHERE dv.venta_id = ? ORDER BY dv.id
  `).all(venta.id))
}

module.exports = { getAll, getById, getHistorial, getDetalleFiado, cobrarSaldo, create, update, remove }
