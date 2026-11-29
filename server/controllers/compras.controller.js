const { db } = require('../db')
const { registrarCosto, revertirCostos } = require('../utils/costos-compra')
const { ejecutarOperacion, errorOperacion } = require('../utils/operaciones')
const { ahora } = require('../utils/fecha')
const { descontarStock, movimientosOriginales } = require('../utils/stock')

const calcularIVA = (subtotal, tasa) => {
  if (tasa === 10) {
    const iva = Math.round(subtotal / 11)
    return { gravado: subtotal - iva, iva, exento: 0 }
  }
  if (tasa === 5) {
    const iva = Math.round(subtotal / 21)
    return { gravado: subtotal - iva, iva, exento: 0 }
  }
  return { gravado: 0, iva: 0, exento: subtotal }
}

// ─── GET ALL ─────────────────────────────────────────────────────────────────
const getAll = (req, res) => {
  try {
    const compras = db.prepare(`
      SELECT
        c.*,
        p.nombre  AS proveedor_nombre,
        u.nombre  AS usuario_nombre
      FROM compras c
      LEFT JOIN proveedores p ON c.proveedor_id = p.id
      LEFT JOIN usuarios    u ON c.usuario_id   = u.id
      ORDER BY c.creado_en DESC
    `).all()
    res.json(compras)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── GET BY ID ───────────────────────────────────────────────────────────────
const getById = (req, res) => {
  try {
    const compra = db.prepare(`
      SELECT
        c.*,
        p.nombre   AS proveedor_nombre,
        p.ruc      AS proveedor_ruc,
        u.nombre   AS usuario_nombre
      FROM compras c
      LEFT JOIN proveedores p ON c.proveedor_id = p.id
      LEFT JOIN usuarios    u ON c.usuario_id   = u.id
      WHERE c.id = ?
    `).get(req.params.id)

    if (!compra) return res.status(404).json({ error: 'Compra no encontrada' })

    const detalle = db.prepare(`
      SELECT
        dc.*,
        p.nombre        AS producto_nombre,
        p.codigo_barras,
        pp.nombre       AS presentacion_nombre,
        pp.unidades_por_paquete
      FROM detalle_compra dc
      JOIN productos p ON dc.producto_id = p.id
      LEFT JOIN presentaciones_producto pp ON dc.presentacion_id = pp.id
      WHERE dc.compra_id = ?
    `).all(req.params.id)

    res.json({ ...compra, detalle })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── CREAR COMPRA ─────────────────────────────────────────────────────────────
const crear = (req, res) => {
  const {
    proveedor_id,
    numero_factura_proveedor, items, motivo_reposicion
  } = req.body ?? {}
  const usuario_id = req.usuario.id

  try {
    const resultado = ejecutarOperacion(req, 'compras.crear', () => {
      if (!Array.isArray(items) || items.length === 0)
        throw errorOperacion(400, 'La compra debe tener al menos un producto')

      if (motivo_reposicion != null && (typeof motivo_reposicion !== 'string' ||
          !motivo_reposicion.trim() || motivo_reposicion.length > 180))
        throw errorOperacion(400, 'Escribí un motivo de hasta 180 caracteres')
      const motivoMovimiento = motivo_reposicion ? 'Compra desde reposición · ' + motivo_reposicion.trim() : 'Compra registrada'

      // 1. Calcular totales
      let subtotal_gravado_10 = 0
      let subtotal_gravado_5  = 0
      let subtotal_exento     = 0
      let iva_10 = 0
      let iva_5  = 0
      let total  = 0

      const itemsCalculados = items.map(item => {
        if ((!item?.producto_id && !item?.presentation_id) || !Number.isFinite(item.cantidad) || item.cantidad <= 0
            || !Number.isFinite(item.precio_unitario) || item.precio_unitario <= 0)
          throw new Error('Cada item requiere producto_id o presentation_id, cantidad y precio_unitario')

        let productoId = item.producto_id
        let presentacionId = item.presentation_id || null
        let unidadesPorPaquete = 1

        // Si se especificó presentation_id, resolver desde la presentación
        if (presentacionId) {
          const pres = db.prepare(`
            SELECT pp.*, p.tasa_iva, p.nombre
            FROM presentaciones_producto pp
            JOIN productos p ON p.id = pp.producto_id
            WHERE pp.id = ?
          `).get(presentacionId)
          if (!pres)
            throw new Error(`Presentación ID ${presentacionId} no encontrada`)
          if (item.producto_id != null && Number(item.producto_id) !== pres.producto_id)
            throw errorOperacion(400, 'La presentación no pertenece al producto')
          productoId = pres.producto_id
          unidadesPorPaquete = pres.unidades_por_paquete
          item.producto_id = productoId
          item.tasa_iva = pres.tasa_iva
        }

        const producto = db.prepare('SELECT * FROM productos WHERE id = ? AND activo = 1')
          .get(productoId)
        if (!producto)
          throw new Error(`Producto ID ${productoId} no encontrado o inactivo`)

        // Si no se especificó presentación, usar la de compra por defecto
        if (!presentacionId && item.unidad_inventario !== true) {
          const presDefecto = db.prepare(`
            SELECT id, unidades_por_paquete FROM presentaciones_producto
            WHERE producto_id = ? AND es_compra_defecto = 1 LIMIT 1
          `).get(producto.id)
          if (presDefecto) {
            presentacionId = presDefecto.id
            unidadesPorPaquete = presDefecto.unidades_por_paquete
          }
        }

        if (item.contenido_esperado != null && item.contenido_esperado !== unidadesPorPaquete)
          throw errorOperacion(409, 'Cambió el contenido de la presentación. Volvé a cargar el producto antes de comprar.')
        if (motivo_reposicion && (producto.unidad === 'unidad' || unidadesPorPaquete !== 1) && !Number.isInteger(item.cantidad))
          throw errorOperacion(400, 'La presentación se repone en cantidades enteras')

        const subtotal = item.precio_unitario * item.cantidad
        const cantidadBase = item.cantidad * unidadesPorPaquete
        const costoBase = item.precio_unitario / unidadesPorPaquete
        if (!Number.isFinite(cantidadBase) || cantidadBase <= 0 || !Number.isFinite(costoBase)
            || costoBase <= 0 || !Number.isSafeInteger(Math.round(total + subtotal)))
          throw new Error('La cantidad o el importe de la compra es inválido')
        const { gravado, iva, exento } = calcularIVA(subtotal, producto.tasa_iva)

        if (producto.tasa_iva === 10) {
          subtotal_gravado_10 += gravado
          iva_10 += iva
        } else if (producto.tasa_iva === 5) {
          subtotal_gravado_5 += gravado
          iva_5 += iva
        } else {
          subtotal_exento += exento
        }

        total += subtotal

        return {
          producto_id:          productoId,
          presentacion_id:      presentacionId,
          cantidad:             item.cantidad,
          unidades_por_paquete: unidadesPorPaquete,
          precio_unitario:      item.precio_unitario,
          tasa_iva:             producto.tasa_iva,
          monto_iva:            iva,
          subtotal
        }
      })

      // 2. Insertar cabecera
      const compraResult = db.prepare(`
        INSERT INTO compras (
          numero_factura_proveedor, proveedor_id, usuario_id,
          subtotal_gravado_10, subtotal_gravado_5, subtotal_exento,
          iva_10, iva_5, total, creado_en
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        numero_factura_proveedor || null,
        proveedor_id || null,
        usuario_id,
        subtotal_gravado_10,
        subtotal_gravado_5,
        subtotal_exento,
        iva_10,
        iva_5,
        total,
        ahora()
      )

      const compra_id = compraResult.lastInsertRowid

      // 3. Insertar detalle + actualizar stock + movimientos
      const stmtDetalle    = db.prepare(`
        INSERT INTO detalle_compra
          (compra_id, producto_id, presentacion_id, cantidad, precio_unitario, tasa_iva, monto_iva, subtotal, cantidad_base)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const stmtStock      = db.prepare(`
        UPDATE productos SET stock = stock + ? WHERE id = ?
      `)
      const stmtMovimiento = db.prepare(`
        INSERT INTO movimientos_stock
          (producto_id, usuario_id, tipo, cantidad, referencia_tipo, referencia_id, motivo, creado_en)
        VALUES (?, ?, 'entrada', ?, 'compra', ?, ?, ?)
      `)

      for (const item of itemsCalculados) {
        const unidadesBase = item.cantidad * item.unidades_por_paquete
        stmtDetalle.run(
          compra_id, item.producto_id, item.presentacion_id, item.cantidad,
          item.precio_unitario, item.tasa_iva, item.monto_iva, item.subtotal, unidadesBase
        )
        // Actualiza stock en unidades base Y precio de compra con el último precio pagado
        stmtStock.run(unidadesBase, item.producto_id)
        registrarCosto(compra_id, 'productos', item.producto_id, item.precio_unitario / item.unidades_por_paquete)
        if (item.presentacion_id)
          registrarCosto(compra_id, 'presentaciones_producto', item.presentacion_id, item.precio_unitario)
        stmtMovimiento.run(item.producto_id, usuario_id, unidadesBase, compra_id, motivoMovimiento, ahora())
      }

      return { compra_id, total, iva_10, iva_5 }
    })

    res.status(201).json({ mensaje: 'Compra registrada exitosamente', ...resultado })

  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message })
  }
}

// ─── ANULAR COMPRA ───────────────────────────────────────────────────────────
const anular = (req, res) => {
  try {
    const anularCompra = db.transaction(() => {
      const compra = db.prepare('SELECT * FROM compras WHERE id = ?').get(req.params.id)
      if (!compra) throw new Error('Compra no encontrada')
      if (compra.estado === 'anulada') throw new Error('La compra ya está anulada')

      const detalle = movimientosOriginales('compra', 'entrada', compra.id)

      // Verificar que haya stock suficiente para revertir
      const stmtMovimiento = db.prepare(`
        INSERT INTO movimientos_stock
          (producto_id, usuario_id, tipo, cantidad, referencia_tipo, referencia_id, motivo, creado_en)
        VALUES (?, ?, 'salida', ?, 'compra', ?, 'Anulación de compra', ?)
      `)

      for (const item of detalle) {
        const unidadesBase = item.cantidad
        descontarStock(item.producto_id, unidadesBase)
        stmtMovimiento.run(item.producto_id, req.usuario.id, unidadesBase, compra.id, ahora())
      }

      revertirCostos(compra.id)
      db.prepare('UPDATE compras SET estado = ? WHERE id = ?').run('anulada', req.params.id)
    })

    anularCompra.immediate()
    res.json({ mensaje: 'Compra anulada correctamente' })

  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message })
  }
}

module.exports = { getAll, getById, crear, anular }