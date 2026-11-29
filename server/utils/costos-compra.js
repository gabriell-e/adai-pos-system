const { db } = require('../db')

const registrarCosto = (compraId, tabla, id, costo) => {
  const anterior = db.prepare(`SELECT precio_compra, costo_origen_compra FROM ${tabla} WHERE id = ?`).get(id)
  db.prepare('INSERT OR IGNORE INTO costos_compra VALUES (?, ?, ?, ?, ?)')
    .run(compraId, tabla, id, anterior.precio_compra, anterior.costo_origen_compra)
  db.prepare(`UPDATE ${tabla} SET precio_compra = ?, costo_origen_compra = ? WHERE id = ?`).run(costo, compraId, id)
}

const revertirCostos = compraId => {
  const registros = db.prepare('SELECT * FROM costos_compra WHERE compra_id = ?').all(compraId)
  for (const inicio of registros) {
    let previo = inicio
    while (previo.compra_anterior != null) {
      const compra = db.prepare('SELECT estado FROM compras WHERE id = ?').get(previo.compra_anterior)
      if (compra.estado !== 'anulada') break
      previo = db.prepare('SELECT * FROM costos_compra WHERE compra_id = ? AND tabla = ? AND entidad_id = ?')
        .get(previo.compra_anterior, inicio.tabla, inicio.entidad_id)
      if (!previo) throw new Error('Falta evidencia para restaurar el costo anterior')
    }
    db.prepare(`UPDATE ${inicio.tabla} SET precio_compra = ?, costo_origen_compra = ?
      WHERE id = ? AND costo_origen_compra = ?`).run(previo.costo_anterior, previo.compra_anterior, inicio.entidad_id, compraId)
  }
}

module.exports = { registrarCosto, revertirCostos }
