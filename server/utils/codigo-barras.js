const { db } = require('../db')

const codigoOcupado = (codigo, productoId = 0, presentacionId = 0) => Boolean(codigo && db.prepare(`
  SELECT 1 FROM productos WHERE codigo_barras = ? AND id <> ?
  UNION ALL
  SELECT 1 FROM presentaciones_producto WHERE codigo_barras = ? AND id <> ?
  LIMIT 1
`).get(codigo, productoId, codigo, presentacionId))

module.exports = { codigoOcupado }
