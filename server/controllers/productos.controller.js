const { db } = require('../db')
const { paraUsuario } = require('../utils/catalogo-publico')
const { codigoOcupado } = require('../utils/codigo-barras')
const { ejecutarOperacion, errorOperacion } = require('../utils/operaciones')
const { ahora } = require('../utils/fecha')

const getAll = (req, res) => {
  try {
    const productos = db.prepare(`
      SELECT p.*, c.nombre AS categoria_nombre
      FROM productos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      ORDER BY p.nombre
    `).all()

    const productosConPres = productos.map(p => {
      const presentaciones = db.prepare(`
        SELECT * FROM presentaciones_producto WHERE producto_id = ?
      `).all(p.id)
      return { ...p, presentaciones }
    })

    res.json(paraUsuario(req.usuario, productosConPres))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const getById = (req, res) => {
  try {
    const producto = db.prepare(`
      SELECT p.*, c.nombre AS categoria_nombre
      FROM productos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      WHERE p.id = ?
    `).get(req.params.id)
    if (!producto) return res.status(404).json({ error: 'Producto no encontrado' })

    const presentaciones = db.prepare(`
      SELECT * FROM presentaciones_producto WHERE producto_id = ?
    `).all(req.params.id)

    res.json(paraUsuario(req.usuario, { ...producto, presentaciones }))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const getByCodigoBarras = (req, res) => {
  try {
    // Buscar primero en presentaciones (incluye código de paquetes)
    const presentacion = db.prepare(`
      SELECT pp.*, p.id AS producto_id, p.nombre AS producto_nombre,
             p.stock, p.stock_minimo, p.unidad_base, p.tasa_iva,
             p.categoria_id, p.activo, p.precio_compra AS producto_precio_compra,
             p.precio_venta AS producto_precio_venta, c.nombre AS categoria_nombre
      FROM presentaciones_producto pp
      JOIN productos p ON p.id = pp.producto_id
      LEFT JOIN categorias c ON p.categoria_id = c.id
      WHERE pp.codigo_barras = ? AND p.activo = 1
    `).get(req.params.codigo)

    if (presentacion) {
      const presentaciones = db.prepare(`
        SELECT * FROM presentaciones_producto WHERE producto_id = ?
      `).all(presentacion.producto_id)
      return res.json(paraUsuario(req.usuario, { ...presentacion, presentaciones, es_presentacion: true }))
    }

    // Si no, buscar en productos (código de la unidad base)
    const producto = db.prepare(`
      SELECT p.*, c.nombre AS categoria_nombre
      FROM productos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      WHERE p.codigo_barras = ? AND p.activo = 1
    `).get(req.params.codigo)

    if (!producto) return res.status(404).json({ error: 'Producto no encontrado' })

    const presentaciones = db.prepare(`
      SELECT * FROM presentaciones_producto WHERE producto_id = ?
    `).all(producto.id)

    res.json(paraUsuario(req.usuario, { ...producto, presentaciones, es_presentacion: false }))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const getLowStock = (req, res) => {
  try {
    const productos = db.prepare(`
      SELECT p.*, c.nombre AS categoria_nombre
      FROM productos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      WHERE p.stock <= p.stock_minimo AND p.activo = 1
      ORDER BY p.stock ASC
    `).all()

    const productosConPres = productos.map(p => {
      const presentaciones = db.prepare(`
        SELECT * FROM presentaciones_producto WHERE producto_id = ?
      `).all(p.id)
      return { ...p, presentaciones }
    })

    res.json(paraUsuario(req.usuario, productosConPres))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const asignarCodigo = (req, res) => {
  const { codigo_barras, presentacion_id = null } = req.body ?? {}
  const codigo = typeof codigo_barras === 'string' ? codigo_barras.trim() : ''
  if (!codigo || /[\x00-\x1f\x7f]/.test(codigo) ||
      (presentacion_id !== null && (!Number.isSafeInteger(presentacion_id) || presentacion_id <= 0)))
    return res.status(400).json({ error: 'Ingresá un código y una presentación válidos' })

  try {
    db.transaction(() => {
      const producto = db.prepare('SELECT id, codigo_barras FROM productos WHERE id = ? AND activo = 1')
        .get(req.params.id)
      if (!producto) throw errorOperacion(404, 'Producto activo no encontrado')

      const presentacion = presentacion_id === null
        ? db.prepare(`
            SELECT id, codigo_barras FROM presentaciones_producto
            WHERE producto_id = ? AND unidades_por_paquete = 1 AND nombre = 'Unidad'
              AND codigo_barras IS ?
            ORDER BY id LIMIT 1
          `).get(producto.id, producto.codigo_barras)
        : db.prepare('SELECT id, codigo_barras FROM presentaciones_producto WHERE id = ? AND producto_id = ?')
          .get(presentacion_id, producto.id)
      if (presentacion_id !== null && !presentacion)
        throw errorOperacion(404, 'Presentación no encontrada')

      const destino = presentacion_id === null ? producto : presentacion
      if (destino.codigo_barras && destino.codigo_barras !== codigo)
        throw errorOperacion(409, 'El destino ya tiene un código de barras')
      if (codigoOcupado(codigo, presentacion_id === null ? producto.id : 0, presentacion?.id))
        throw errorOperacion(409, 'El código de barras ya existe')

      if (presentacion_id === null)
        db.prepare('UPDATE productos SET codigo_barras = ? WHERE id = ?')
          .run(codigo, producto.id)
      if (presentacion)
        db.prepare('UPDATE presentaciones_producto SET codigo_barras = ? WHERE id = ?')
          .run(codigo, presentacion.id)
    }).immediate()

    return getById(req, res)
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message })
  }
}

const registrarAjuste = (productoId, usuarioId, cantidad, motivo) => {
  if (cantidad === 0) return
  db.prepare(`
    INSERT INTO movimientos_stock (producto_id, usuario_id, tipo, cantidad, referencia_tipo, motivo, creado_en)
    VALUES (?, ?, 'ajuste', ?, 'manual', ?, ?)
  `).run(productoId, usuarioId, cantidad, motivo, ahora())
}

const create = (req, res) => {
  const {
    nombre, codigo_barras, precio_compra, precio_venta, costo_cero_confirmado,
    stock, stock_minimo, categoria_id, tasa_iva, unidad
  } = req.body ?? {}

  if (typeof nombre !== 'string' || !nombre.trim())
    return res.status(400).json({ error: 'El nombre es obligatorio' })
  if (codigo_barras != null && typeof codigo_barras !== 'string')
    return res.status(400).json({ error: 'El código de barras debe ser texto' })
  if (!Number.isFinite(precio_venta) || precio_venta <= 0)
    return res.status(400).json({ error: 'El precio de venta debe ser mayor a cero' })
  if ([precio_compra, stock, stock_minimo].some(n => n != null && (!Number.isFinite(n) || n < 0)))
    return res.status(400).json({ error: 'El stock y el costo deben ser números no negativos' })

  try {
    const crearProducto = db.transaction(() => {
      if (codigoOcupado(codigo_barras)) return null
      const result = db.prepare(`
        INSERT INTO productos
          (nombre, codigo_barras, precio_compra, precio_venta,
           stock, stock_minimo, categoria_id, tasa_iva, unidad, unidad_base, costo_cero_confirmado)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        nombre.trim(),
        codigo_barras  || null,
        precio_compra  || 0,
        precio_venta,
        stock          || 0,
        stock_minimo   ?? 5,
        categoria_id   || null,
        tasa_iva       ?? 10,
        unidad         || 'unidad',
        unidad         || 'unidad',
        Number(costo_cero_confirmado === true && !precio_compra)
      )

      const productoId = result.lastInsertRowid

      // Auto-crear presentación por defecto
      db.prepare(`
        INSERT INTO presentaciones_producto
          (producto_id, nombre, unidades_por_paquete, precio_venta, precio_compra,
           codigo_barras, es_venta_defecto, es_compra_defecto, costo_cero_confirmado)
        VALUES (?, ?, 1, ?, ?, ?, 1, 1, ?)
      `).run(productoId, 'Unidad', precio_venta, precio_compra || 0, codigo_barras || null, Number(costo_cero_confirmado === true && !precio_compra))

      registrarAjuste(productoId, req.usuario.id, stock ?? 0, 'Stock inicial')
      return productoId
    })

    const id = crearProducto.immediate()
    if (id === null) return res.status(409).json({ error: 'El código de barras ya existe' })
    res.status(201).json({ id, ...req.body })
  } catch (err) {
    if (err.message.includes('UNIQUE'))
      return res.status(409).json({ error: 'Ya existe un producto con ese código de barras' })
    res.status(500).json({ error: err.message })
  }
}

const update = (req, res) => {
  const {
    nombre, codigo_barras, precio_compra, precio_venta, costo_cero_confirmado,
    stock, stock_minimo, categoria_id, tasa_iva, unidad, stock_esperado
  } = req.body ?? {}

  if (typeof nombre !== 'string' || !nombre.trim())
    return res.status(400).json({ error: 'El nombre es obligatorio' })
  if (codigo_barras != null && typeof codigo_barras !== 'string')
    return res.status(400).json({ error: 'El código de barras debe ser texto' })
  if (!Number.isFinite(precio_venta) || precio_venta <= 0)
    return res.status(400).json({ error: 'El precio de venta debe ser mayor a cero' })
  if ([precio_compra, stock, stock_minimo].some(n => n != null && (!Number.isFinite(n) || n < 0)))
    return res.status(400).json({ error: 'El stock y el costo deben ser números no negativos' })

  try {
    const actualizar = db.transaction(() => {
      const anterior = db.prepare('SELECT stock, unidad, unidad_base, codigo_barras FROM productos WHERE id = ?').get(req.params.id)
      if (!anterior) return false
      if (stock_esperado != null && stock_esperado !== anterior.stock)
        throw errorOperacion(409, 'El stock cambió desde que abriste la ficha. Volvé a abrirla antes de ajustarlo.')
      if (unidad && unidad !== anterior.unidad && (anterior.stock !== 0 ||
          db.prepare('SELECT 1 FROM movimientos_stock WHERE producto_id = ? LIMIT 1').get(req.params.id)))
        throw errorOperacion(409, 'La unidad de inventario tiene movimientos o existencias')
      const presDefecto = db.prepare(`
        SELECT id FROM presentaciones_producto
        WHERE producto_id = ? AND unidades_por_paquete = 1 AND codigo_barras IS ?
          AND (codigo_barras IS NOT NULL OR nombre = 'Unidad')
        ORDER BY (nombre = 'Unidad') DESC, id
        LIMIT 1
      `).get(req.params.id, anterior.codigo_barras)

      if (codigoOcupado(codigo_barras, req.params.id, presDefecto?.id)) return null
      db.prepare(`
        UPDATE productos SET
          nombre = ?, codigo_barras = ?,
          costo_origen_compra = CASE WHEN ? IS NULL OR precio_compra IS ? THEN costo_origen_compra END,
          costo_cero_confirmado = CASE
            WHEN COALESCE(?, precio_compra) = 0 AND ? IS NOT NULL THEN ?
            WHEN ? IS NULL OR precio_compra IS ? THEN costo_cero_confirmado ELSE 0 END,
          precio_compra = COALESCE(?, precio_compra),
          precio_venta = ?, stock = ?, stock_minimo = ?,
          categoria_id = ?, tasa_iva = ?, unidad = ?, unidad_base = ?
        WHERE id = ?
      `).run(
        nombre.trim(),
        codigo_barras || null,
        precio_compra ?? null,
        precio_compra ?? null,
        precio_compra ?? null, costo_cero_confirmado == null ? null : Number(costo_cero_confirmado === true), Number(costo_cero_confirmado === true),
        precio_compra ?? null, precio_compra ?? null, precio_compra ?? null,
        precio_venta,
        stock         ?? anterior.stock,
        stock_minimo  ?? 5,
        categoria_id  || null,
        tasa_iva      ?? 10,
        unidad        || anterior.unidad || 'unidad',
        unidad && unidad !== anterior.unidad ? unidad : (anterior.unidad_base ?? anterior.unidad ?? 'unidad'),
        req.params.id
      )

      // Sincronizar la presentación individual vinculada al código del producto.
      if (presDefecto) {
        db.prepare(`
          UPDATE presentaciones_producto SET
            precio_venta = ?,
            costo_origen_compra = CASE WHEN ? IS NULL OR precio_compra IS ? THEN costo_origen_compra END,
            costo_cero_confirmado = CASE
            WHEN COALESCE(?, precio_compra) = 0 AND ? IS NOT NULL THEN ?
            WHEN ? IS NULL OR precio_compra IS ? THEN costo_cero_confirmado ELSE 0 END,
          precio_compra = COALESCE(?, precio_compra), codigo_barras = ?
          WHERE id = ?
        `).run(precio_venta, precio_compra ?? null, precio_compra ?? null,
          precio_compra ?? null, costo_cero_confirmado == null ? null : Number(costo_cero_confirmado === true), Number(costo_cero_confirmado === true),
          precio_compra ?? null, precio_compra ?? null, precio_compra ?? null,
          codigo_barras || null, presDefecto.id)
      }

      registrarAjuste(req.params.id, req.usuario.id, (stock ?? anterior.stock) - anterior.stock, 'Ajuste manual')
      return true
    })
    const resultado = actualizar.immediate()
    if (resultado === null) return res.status(409).json({ error: 'El código de barras ya existe' })
    if (!resultado) return res.status(404).json({ error: 'Producto no encontrado' })

    res.json({ id: Number(req.params.id), ...req.body })
  } catch (err) {
    if (err.message.includes('UNIQUE'))
      return res.status(409).json({ error: 'Ya existe un producto con ese código de barras' })
    res.status(err.status ?? 500).json({ error: err.message })
  }
}

const getValorInventario = (req, res) => {
  try {
    const resumen = db.prepare(`
      SELECT
        COUNT(*)                               AS total_productos,
        COALESCE(SUM(stock), 0)                AS total_unidades,
        ROUND(COALESCE(SUM(stock * precio_compra), 0), 0)   AS valor_compra,
        ROUND(COALESCE(SUM(stock * precio_venta), 0), 0)   AS valor_venta,
        ROUND(COALESCE(SUM(stock * (precio_venta - precio_compra)), 0), 0)   AS ganancia_potencial
      FROM productos
      WHERE activo = 1
    `).get()

    const porCategoria = db.prepare(`
      SELECT
        COALESCE(c.nombre, 'Sin categoría') AS categoria,
        COUNT(p.id)                          AS productos,
        ROUND(SUM(p.stock * p.precio_compra), 0) AS valor_compra,
        ROUND(SUM(p.stock * p.precio_venta),  0) AS valor_venta
      FROM productos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      WHERE p.activo = 1
      GROUP BY c.id
      ORDER BY valor_venta DESC
    `).all()

    res.json({ resumen, por_categoria: porCategoria })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// Soft delete — nunca borramos productos reales, afectan historial
const remove = (req, res) => {
  try {
    const result = db.prepare('UPDATE productos SET activo = 0 WHERE id = ?').run(req.params.id)
    if (result.changes === 0) return res.status(404).json({ error: 'Producto no encontrado' })
    res.json({ mensaje: 'Producto desactivado' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const activar = (req, res) => {
  try {
    const result = db.prepare('UPDATE productos SET activo = 1 WHERE id = ?').run(req.params.id)
    if (result.changes === 0) return res.status(404).json({ error: 'Producto no encontrado' })
    res.json({ mensaje: 'Producto activado' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const reponer = (req, res) => {
  const { presentation_id, cantidad, origen, motivo = '', contenido_esperado } = req.body ?? {}
  try {
    const resultado = ejecutarOperacion(req, 'stock.reponer', () => {
      if (!['existente', 'ajuste'].includes(origen) || typeof motivo !== 'string' || motivo.length > 180 ||
          (origen === 'ajuste' && !motivo.trim()))
        throw errorOperacion(400, 'Elegí un origen e ingresá una observación de hasta 180 caracteres en Otro')
      const observacion = motivo.trim()
      const producto = db.prepare('SELECT id, stock, unidad FROM productos WHERE id = ? AND activo = 1').get(req.params.id)
      if (!producto) throw errorOperacion(404, 'Producto activo no encontrado')
      const presentacion = presentation_id == null ? null : db.prepare(`
        SELECT nombre, unidades_por_paquete FROM presentaciones_producto WHERE id = ? AND producto_id = ?
      `).get(presentation_id, producto.id)
      if (presentation_id != null && !presentacion)
        throw errorOperacion(400, 'La presentación no pertenece al producto')
      const contenido = presentacion?.unidades_por_paquete ?? 1
      if (contenido_esperado != null && contenido_esperado !== contenido)
        throw errorOperacion(409, 'Cambió el contenido de la presentación. Actualizá el stock y revisá la cantidad.')
      if ((producto.unidad === 'unidad' || contenido !== 1) && !Number.isInteger(cantidad))
        throw errorOperacion(400, 'La presentación se repone en cantidades enteras')
      const cantidadBase = cantidad * contenido
      const stock = producto.stock + cantidadBase
      if (!Number.isFinite(cantidad) || cantidad <= 0 || !Number.isFinite(cantidadBase) ||
          cantidadBase <= 0 || !Number.isFinite(stock) || stock <= producto.stock || stock > Number.MAX_SAFE_INTEGER)
        throw errorOperacion(400, 'La cantidad de reposición no es válida')
      const fecha = ahora()
      const { lastInsertRowid: id } = db.prepare(`
        INSERT INTO reposiciones_stock (producto_id, usuario_id, presentacion_nombre, cantidad, cantidad_base,
          origen, motivo, creado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(producto.id, req.usuario.id, presentacion?.nombre ?? producto.unidad ?? 'unidad', cantidad, cantidadBase,
        origen, observacion, fecha)
      db.prepare('UPDATE productos SET stock = ? WHERE id = ?').run(stock, producto.id)
      db.prepare(`
        INSERT INTO movimientos_stock (producto_id, usuario_id, tipo, cantidad, referencia_tipo, referencia_id, motivo, creado_en)
        VALUES (?, ?, ?, ?, 'manual', ?, ?, ?)
      `).run(producto.id, req.usuario.id, origen === 'ajuste' ? 'ajuste' : 'entrada', cantidadBase, id,
        (origen === 'ajuste' ? 'Ajuste de inventario' : 'Mercadería existente') +
          (observacion ? ' · ' + observacion : ''), fecha)
      return { id, producto_id: producto.id, cantidad_base: cantidadBase, stock }
    })
    res.status(201).json(resultado)
  } catch (err) {
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'No se pudo registrar la reposición' })
  }
}

module.exports = { getAll, getById, getByCodigoBarras, getLowStock, getValorInventario, create, update, remove, activar, reponer, asignarCodigo }
