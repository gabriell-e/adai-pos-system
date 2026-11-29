const { db } = require('../db')
const { ahora } = require('./fecha')
const { errorOperacion } = require('./operaciones')

const MEDIOS = ['efectivo', 'transferencia', 'qr', 'debito']

const cajaActiva = usuario => db.prepare(`
  SELECT * FROM caja WHERE estado = 'abierta' AND (? = 'admin' OR usuario_id = ?) ORDER BY id LIMIT 1
`).get(usuario.rol, usuario.id)

const exigirCaja = usuario => {
  const caja = cajaActiva(usuario)
  if (!caja) throw errorOperacion(409, 'No hay una caja abierta autorizada')
  if (!caja.registro_monetario) throw errorOperacion(409, 'Cerrá la caja anterior a la actualización y abrí una nueva')
  return caja
}

const registrar = ({ caja, usuario, venta = null, gasto = null, cliente = null,
  tipo, medio, monto, compensa = null, motivo = null, fecha = ahora() }) => {
  if (!Number.isSafeInteger(monto) || monto <= 0 || !MEDIOS.includes(medio))
    throw errorOperacion(400, 'Medio o importe inválido')
  return db.prepare(`
    INSERT INTO movimientos_caja (caja_id, usuario_id, venta_id, gasto_id, cliente_id,
      tipo, medio, monto, creado_en, compensa_id, motivo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(caja.id, usuario.id, venta, gasto, cliente, tipo, medio, monto, fecha, compensa, motivo).lastInsertRowid
}

const compensar = (usuario, originales, tipo, motivo) => {
  if (!originales.length) return
  const caja = exigirCaja(usuario)
  for (const m of originales) registrar({
    caja, usuario, tipo, medio: m.medio, monto: m.monto, venta: m.venta_id,
    gasto: m.gasto_id, cliente: m.cliente_id, compensa: m.id, motivo
  })
}

module.exports = { MEDIOS, cajaActiva, exigirCaja, registrar, compensar }
