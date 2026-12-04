const { db } = require('../db')
const { paraUsuario } = require('../utils/catalogo-publico')
const { codigoOcupado } = require('../utils/codigo-barras')

const getAllByProduct = (req, res) => {
  try {
    const presentaciones = db.prepare(`
      SELECT * FROM presentaciones_producto
      WHERE producto_id = ?
      ORDER BY unidades_por_paquete ASC
    `).all(req.params.productoId)
    res.json(paraUsuario(req.usuario, presentaciones))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const create = (req, res) => {
  const {
    nombre, unidades_por_paquete, precio_venta, precio_compra, costo_cero_confirmado,
    codigo_barras, es_venta_defecto, es_compra_defecto
  } = req.body ?? {}

  if (typeof nombre !== 'string' || !nombre.trim())
    return res.status(400).json({ error: 'El nombre es obligatorio' })
  if (codigo_barras != null && typeof codigo_barras !== 'string')
    return res.status(400).json({ error: 'El código de barras debe ser texto' })
  if ([precio_venta, precio_compra].some(n => n != null && (!Number.isFinite(n) || n < 0)))
    return res.status(400).json({ error: 'Los precios deben ser números no negativos' })
  if (!Number.isFinite(unidades_por_paquete) || unidades_por_paquete <= 0)
    return res.status(400).json({ error: 'unidades_por_paquete debe ser mayor a 0' })

  try {
    const producto = db.prepare('SELECT id FROM productos WHERE id = ?').get(req.params.productoId)
    if (!producto) return res.status(404).json({ error: 'Producto no encontrado' })

    const insertar = db.transaction(() => {
      if (codigoOcupado(codigo_barras)) return null
      if (es_venta_defecto) {
        db.prepare('UPDATE presentaciones_producto SET es_venta_defecto = 0 WHERE producto_id = ?')
          .run(req.params.productoId)
      }
      if (es_compra_defecto) {
        db.prepare('UPDATE presentaciones_producto SET es_compra_defecto = 0 WHERE producto_id = ?')
          .run(req.params.productoId)
      }

      const result = db.prepare(`
        INSERT INTO presentaciones_producto
          (producto_id, nombre, unidades_por_paquete, precio_venta, precio_compra,
           codigo_barras, es_venta_defecto, es_compra_defecto, costo_cero_confirmado)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        req.params.productoId, nombre.trim(),
        unidades_por_paquete, precio_venta || 0, precio_compra || 0,
        codigo_barras || null,
        es_venta_defecto ? 1 : 0,
        es_compra_defecto ? 1 : 0,
        Number(costo_cero_confirmado === true && !precio_compra)
      )

      return result.lastInsertRowid
    })

    const id = insertar.immediate()
    if (id === null) return res.status(409).json({ error: 'El código de barras ya existe' })
    res.status(201).json({ id, mensaje: 'Presentación creada' })
  } catch (err) {
    if (err.message.includes('UNIQUE'))
      return res.status(409).json({ error: 'Ya existe una presentación con ese código de barras' })
    res.status(500).json({ error: err.message })
  }
}

const update = (req, res) => {
  const {
    nombre, unidades_por_paquete, precio_venta, precio_compra, costo_cero_confirmado,
    codigo_barras, es_venta_defecto, es_compra_defecto
  } = req.body ?? {}

  if (typeof nombre !== 'string' || !nombre.trim())
    return res.status(400).json({ error: 'El nombre es obligatorio' })
  if (codigo_barras != null && typeof codigo_barras !== 'string')
    return res.status(400).json({ error: 'El código de barras debe ser texto' })
  if ([precio_venta, precio_compra].some(n => n != null && (!Number.isFinite(n) || n < 0)))
    return res.status(400).json({ error: 'Los precios deben ser números no negativos' })

  if (unidades_por_paquete != null && (!Number.isFinite(unidades_por_paquete) || unidades_por_paquete <= 0))
    return res.status(400).json({ error: 'unidades_por_paquete debe ser mayor a 0' })

  try {
    const presentacion = db.prepare(`
      SELECT * FROM presentaciones_producto WHERE id = ? AND producto_id = ?
    `).get(req.params.id, req.params.productoId)
    if (!presentacion) return res.status(404).json({ error: 'Presentación no encontrada' })

    const actualizar = db.transaction(() => {
      if (codigo_barras !== undefined && codigo_barras !== presentacion.codigo_barras &&
          codigoOcupado(codigo_barras, 0, presentacion.id)) return false
      if (presentacion.codigo_barras && unidades_por_paquete != null && unidades_por_paquete !== 1 &&
          presentacion.unidades_por_paquete === 1 &&
          (codigo_barras === undefined || codigo_barras === presentacion.codigo_barras) &&
          db.prepare('SELECT 1 FROM productos WHERE id = ? AND codigo_barras = ?')
            .get(req.params.productoId, presentacion.codigo_barras)) return false
      if (es_venta_defecto) {
        db.prepare('UPDATE presentaciones_producto SET es_venta_defecto = 0 WHERE producto_id = ?')
          .run(req.params.productoId)
      }
      if (es_compra_defecto) {
        db.prepare('UPDATE presentaciones_producto SET es_compra_defecto = 0 WHERE producto_id = ?')
          .run(req.params.productoId)
      }

      db.prepare(`
        UPDATE presentaciones_producto SET
          nombre = ?, costo_origen_compra = CASE WHEN unidades_por_paquete IS ? AND precio_compra IS ? THEN costo_origen_compra END,
          unidades_por_paquete = ?, precio_venta = ?,
          precio_compra = ?, costo_cero_confirmado = ?, codigo_barras = ?,
          es_venta_defecto = ?, es_compra_defecto = ?
        WHERE id = ? AND producto_id = ?
      `).run(
        nombre.trim(),
        unidades_por_paquete ?? presentacion.unidades_por_paquete,
        precio_compra ?? presentacion.precio_compra,
        unidades_por_paquete ?? presentacion.unidades_por_paquete,
        precio_venta ?? presentacion.precio_venta,
        precio_compra ?? presentacion.precio_compra,
        (precio_compra ?? presentacion.precio_compra) === 0 && costo_cero_confirmado != null
          ? Number(costo_cero_confirmado === true)
          : (precio_compra == null || precio_compra === presentacion.precio_compra ? presentacion.costo_cero_confirmado : 0),
        codigo_barras === undefined ? presentacion.codigo_barras : codigo_barras || null,
        es_venta_defecto == null ? presentacion.es_venta_defecto : Number(Boolean(es_venta_defecto)),
        es_compra_defecto == null ? presentacion.es_compra_defecto : Number(Boolean(es_compra_defecto)),
        req.params.id,
        req.params.productoId
      )
      return true
    })
    if (!actualizar.immediate()) return res.status(409).json({ error: 'El código de barras ya existe' })

    res.json({ mensaje: 'Presentación actualizada' })
  } catch (err) {
    if (err.message.includes('UNIQUE'))
      return res.status(409).json({ error: 'Ya existe una presentación con ese código de barras' })
    res.status(500).json({ error: err.message })
  }
}

const remove = (req, res) => {
  try {
    const presentacion = db.prepare(`
      SELECT * FROM presentaciones_producto WHERE id = ? AND producto_id = ?
    `).get(req.params.id, req.params.productoId)
    if (!presentacion) return res.status(404).json({ error: 'Presentación no encontrada' })

    const totalPres = db.prepare(
      'SELECT COUNT(*) AS total FROM presentaciones_producto WHERE producto_id = ?'
    ).get(req.params.productoId)

    if (totalPres.total <= 1)
      return res.status(400).json({ error: 'No se puede eliminar: el producto debe tener al menos una presentación' })

    const eliminar = db.transaction(() => {
      db.prepare('DELETE FROM presentaciones_producto WHERE id = ?').run(req.params.id)

      if (presentacion.es_venta_defecto) {
        const otra = db.prepare(
          'SELECT id FROM presentaciones_producto WHERE producto_id = ? LIMIT 1'
        ).get(req.params.productoId)
        if (otra) {
          db.prepare('UPDATE presentaciones_producto SET es_venta_defecto = 1 WHERE id = ?').run(otra.id)
        }
      }

      if (presentacion.es_compra_defecto) {
        const otra = db.prepare(
          'SELECT id FROM presentaciones_producto WHERE producto_id = ? LIMIT 1'
        ).get(req.params.productoId)
        if (otra) {
          db.prepare('UPDATE presentaciones_producto SET es_compra_defecto = 1 WHERE id = ?').run(otra.id)
        }
      }
    })()

    res.json({ mensaje: 'Presentación eliminada' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

module.exports = { getAllByProduct, create, update, remove }
