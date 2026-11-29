const { db } = require('../db')
const { ahora } = require('./fecha')
const { errorOperacion } = require('./operaciones')
const { MEDIOS, exigirCaja, registrar } = require('./monetario')
const { actualizarDeuda } = require('./fiado')

const cobrarDeudas = (usuario, cliente, deudas, monto, medio) => {
  if (deudas.some(venta => !Number.isSafeInteger(venta.saldo) || venta.saldo < 0 || venta.saldo > venta.total))
    throw errorOperacion(409, 'La deuda histórica tiene importes indeterminados y requiere conciliación')
  const total = deudas.reduce((suma, venta) => suma + venta.saldo, 0)
  if (!Number.isSafeInteger(total)) throw errorOperacion(409, 'El saldo requiere conciliación')
  if (total === 0) throw errorOperacion(409, 'No hay deuda cobrable')
  if (!Number.isSafeInteger(monto) || monto <= 0 || monto > total || !MEDIOS.includes(medio))
    throw errorOperacion(400, 'Elegí el medio y un importe positivo que no supere el saldo')
  const caja = exigirCaja(usuario)
  const fecha = ahora()
  const actualizar = db.prepare('UPDATE ventas SET fiado_pagada = ?, cobrado_en = ?, monto_pagado = ? WHERE id = ?')
  const cobros = []
  let restante = monto
  for (const venta of deudas) {
    const parcial = Math.min(restante, venta.saldo)
    if (!parcial) continue
    const id = registrar({ caja, usuario, venta: venta.id, cliente, tipo: 'fiado', monto: parcial, medio, fecha })
    const saldo = venta.saldo - parcial
    actualizar.run(saldo === 0 ? 1 : 0, saldo === 0 ? fecha : null, venta.total - saldo, venta.id)
    cobros.push(id)
    restante -= parcial
    if (!restante) break
  }
  actualizarDeuda(db, cliente)
  return { cobro_id: cobros[0], cobros, saldo: total - monto, mensaje: 'Cobro registrado' }
}

module.exports = { cobrarDeudas }
