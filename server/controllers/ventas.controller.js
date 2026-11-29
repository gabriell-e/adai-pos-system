const { cobrarDeudas } = require('../utils/cobros')
const { db } = require('../db')
const { ahora } = require('../utils/fecha')
const { descontarStock, movimientosOriginales } = require('../utils/stock')
const { costoHistorico } = require('../utils/finanzas')
const { saldoFiado, saldoPendiente, actualizarDeuda } = require('../utils/fiado')
const { ejecutarOperacion, errorOperacion } = require('../utils/operaciones')
const { MEDIOS, exigirCaja, registrar, compensar } = require('../utils/monetario')
const { esAdmin, puedeVerPropio } = require('../utils/permisos')
const MEDIOS_PAGO = [...MEDIOS, 'fiado']
const { normalizarTexto } = require('../utils/texto')

// Extrae IVA incluido en el precio (Paraguay)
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

const generarNumeroFactura = (config) => {
  if (!config) return null
  if (!Number.isSafeInteger(config.factura_desde) || config.factura_desde < 1 || config.factura_desde > 9999999)
    throw new Error('El correlativo de factura está fuera de rango')
  const nro = String(config.factura_desde).padStart(7, '0')
  return `${config.establecimiento}-${config.punto_expedicion}-${nro}`
}

// ─── GET ALL (paginado + filtros en SQL) ──────────────────────────────────
const getAll = (req, res) => {
  try {
    const {
      pagina = '1', por_pagina = '100',
      busqueda = '', tipo_pago = 'todos', estado = 'todos', fiado = 'todos'
    } = req.query

    // Acotado entre 1 y 500: un límite negativo o cero en SQLite
    // devolvería la tabla entera y rompe la paginación.
    const limite = Math.min(Math.max(Math.trunc(Number(por_pagina)) || 100, 1), 500)
    const numeroPagina = Number.isSafeInteger(Number(pagina)) ? Math.max(1, Number(pagina)) : 1
    const offset = Math.min((numeroPagina - 1) * limite, Number.MAX_SAFE_INTEGER)

    const where = []
    const params = []
    if (!esAdmin(req.usuario)) { where.push('v.usuario_id = ?'); params.push(req.usuario.id) }

    // Con búsqueda, el orden deja de ser solo por fecha: primero sale lo que el
    // local escribió exacto, después lo que empieza con eso, y al final lo que
    // lo tiene en el medio. La factura gana al cliente porque se busca por
    // número la mayoría de las veces.
    let ordenSql = 'ORDER BY v.creado_en DESC, v.id DESC'
    let ordenParams = []

    if (typeof busqueda === 'string' && busqueda.trim()) {
      const q = normalizarTexto(busqueda)

      // norm() en las dos columnas y en el patrón: sin las tres partes, "jose"
      // no encuentra "José".
      where.push('(norm(v.numero_factura) LIKE ? OR norm(c.nombre) LIKE ?)')
      params.push(`%${q}%`, `%${q}%`)

      ordenSql = `
        ORDER BY
          CASE
            WHEN norm(v.numero_factura) = ? THEN 0
            WHEN norm(c.nombre)        = ? THEN 1
            WHEN norm(c.nombre) LIKE ?      THEN 2
            WHEN norm(v.numero_factura) LIKE ? THEN 3
            ELSE 4
          END,
          v.creado_en DESC, v.id DESC
      `
      ordenParams = [q, q, `${q}%`, `${q}%`]
    }
    if (tipo_pago && tipo_pago !== 'todos') {
      where.push('v.tipo_pago = ?'); params.push(tipo_pago)
    }
    if (estado && estado !== 'todos') {
      where.push('v.estado = ?'); params.push(estado)
    }
    if (fiado && fiado !== 'todos') {
      if (fiado === 'pendiente')      where.push(`v.estado = 'completada' AND (${saldoPendiente}) > 0`)
      else if (fiado === 'pagada')    where.push(`v.estado = 'completada' AND v.fiado_pagada = 1 AND (${saldoFiado}) > 0`)
      else if (fiado === 'nofiado')   where.push(`(${saldoFiado}) <= 0`)
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''

    const ventas = db.prepare(`
      SELECT
        v.id, v.numero_factura, v.cliente_id,
        v.usuario_id, v.tipo_pago, v.condicion_venta, v.descuento,
        v.total, v.estado, v.fiado_pagada, v.creado_en,
        ${saldoFiado} AS monto_fiado,
        ${saldoPendiente} AS saldo_pendiente,
        c.nombre AS cliente_nombre,
        c.ruc_ci AS cliente_ruc_ci,
        u.nombre AS cajero_nombre
      FROM ventas v
      LEFT JOIN clientes c ON v.cliente_id = c.id
      LEFT JOIN usuarios u ON v.usuario_id = u.id
      ${whereSql}
      ${ordenSql}
      LIMIT ? OFFSET ?
    `).all(...params, ...ordenParams, limite, offset)

    const conteo = db.prepare(`
      SELECT COUNT(*) AS total,
             COALESCE(SUM(CASE WHEN v.estado = 'completada' THEN v.total ELSE 0 END), 0) AS monto_total,
             COALESCE(SUM(CASE WHEN v.estado = 'completada' AND (${saldoPendiente}) > 0 THEN 1 ELSE 0 END), 0) AS fiados_pendientes
      FROM ventas v
      LEFT JOIN clientes c ON v.cliente_id = c.id
      ${whereSql}
    `).get(...params)

    res.json({
      ventas,
      total:        conteo.total,
      monto_total:  conteo.monto_total,
      fiados_pendientes: conteo.fiados_pendientes,
      pagina:       numeroPagina,
      por_pagina:   limite,
      hay_mas:      offset + ventas.length < conteo.total
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── RESUMEN HOY (dashboard) ──────────────────────────────────────────────
const getResumenHoy = (req, res) => {
  try {
    const hoy = ahora().slice(0, 10)
    const ventas = db.prepare(`
      SELECT v.*, c.nombre AS cliente_nombre, u.nombre AS cajero_nombre,
        (
          SELECT CASE WHEN COUNT(*) > 0 AND COUNT(*) FILTER (WHERE ${costoHistorico} IS NULL) = 0
            THEN SUM(${costoHistorico}) END
          FROM detalle_venta dv WHERE dv.venta_id = v.id
        ) AS costo_total,
        ${saldoFiado} AS monto_fiado, ${saldoPendiente} AS saldo_pendiente
      FROM ventas v
      LEFT JOIN clientes c ON v.cliente_id = c.id
      LEFT JOIN usuarios u ON v.usuario_id = u.id
      WHERE (? OR v.usuario_id = ?) AND v.creado_en >= ? AND v.creado_en < date(?, '+1 day') AND v.estado = 'completada'
      ORDER BY v.creado_en DESC
    `).all(Number(esAdmin(req.usuario)), req.usuario.id, hoy, hoy)

    res.json(esAdmin(req.usuario) ? ventas : ventas.map(({ costo_total, ...venta }) => venta))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── GET BY ID ───────────────────────────────────────────────────────────────
const getById = (req, res) => {
  try {
    const venta = db.prepare(`
      SELECT
        v.*, ${saldoPendiente} AS saldo_pendiente,
        c.nombre  AS cliente_nombre,
        c.ruc_ci  AS cliente_ruc_ci,
        u.nombre  AS cajero_nombre,
        cfg.razon_social, cfg.ruc AS empresa_ruc,
        cfg.direccion, cfg.timbrado, cfg.timbrado_inicio
      FROM ventas v
      LEFT JOIN clientes      c   ON v.cliente_id  = c.id
      LEFT JOIN usuarios      u   ON v.usuario_id  = u.id
      LEFT JOIN configuracion cfg ON v.timbrado_id = cfg.id
      WHERE v.id = ?
    `).get(req.params.id)

    if (!venta || !puedeVerPropio(req.usuario, venta)) return res.status(404).json({ error: 'Venta no encontrada' })

    const detalle = db.prepare(`
      SELECT
        dv.*,
        p.nombre AS producto_nombre,
        p.codigo_barras,
        pp.nombre AS presentacion_nombre,
        pp.unidades_por_paquete
      FROM detalle_venta dv
      JOIN productos p ON dv.producto_id = p.id
      LEFT JOIN presentaciones_producto pp ON dv.presentacion_id = pp.id
      WHERE dv.venta_id = ?
    `).all(req.params.id)

    const documento = venta.documento_fiscal ? JSON.parse(venta.documento_fiscal) : null
    const lineas = esAdmin(req.usuario) ? detalle : detalle.map(({ precio_compra_unitario, ...item }) => item)
    const cobros = esAdmin(req.usuario) ? db.prepare(`
      SELECT m.id, m.monto, m.medio, m.creado_en, r.id AS compensado
      FROM movimientos_caja m LEFT JOIN movimientos_caja r ON r.compensa_id = m.id
      WHERE m.venta_id = ? AND m.tipo = 'fiado' ORDER BY m.id
    `).all(venta.id) : undefined
    res.json({ ...venta, ...documento, detalle: lineas, cobros,
      reembolso_pendiente: esAdmin(req.usuario) && venta.estado === 'anulada' ? pagosSinCompensar(venta.id).length > 0 : undefined })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── CREAR VENTA ─────────────────────────────────────────────────────────────
const crear = (req, res) => {
  const {
    cliente_id, condicion_venta,
    tipo_pago, descuento, monto_pagado, orden_nro, items, pago_detalle
  } = req.body ?? {}
  const usuario_id = req.usuario.id

  // Validar que haya caja abierta
  try {
    const resultado = ejecutarOperacion(req, 'ventas.crear', () => {
      if (!Array.isArray(items) || items.length === 0)
        throw errorOperacion(400, 'La venta debe tener al menos un producto')
      if (tipo_pago !== 'mixto' && !MEDIOS_PAGO.includes(tipo_pago))
        throw errorOperacion(400, 'Tipo de pago inválido')
      if (descuento != null && (!Number.isSafeInteger(descuento) || descuento < 0))
        throw errorOperacion(400, 'Descuento inválido')
      if (monto_pagado != null && (!Number.isSafeInteger(monto_pagado) || monto_pagado < 0))
        throw errorOperacion(400, 'Monto pagado inválido')
      if (tipo_pago === 'fiado' && !cliente_id)
        throw errorOperacion(400, 'Venta fiada requiere un cliente')
      const cajaAbierta = exigirCaja(req.usuario)
      // 1. Config y número de factura
      const modo = req.body?.comprobante
      if (modo != null && !['comercial', 'preimpreso'].includes(modo))
        throw errorOperacion(400, 'Tipo de registro documental inválido')
      const habilitado = process.env.ADAI_REGIMEN_DOCUMENTAL === 'preimpreso'
      if (modo === 'preimpreso' && !habilitado) throw errorOperacion(409, 'El registro preimpreso no está habilitado')
      const preimpreso = habilitado && modo === 'preimpreso'
      const config = preimpreso ? db.prepare('SELECT * FROM configuracion ORDER BY id DESC LIMIT 1').get() : null
      const fechaVenta = ahora()
      const diaVenta = fechaVenta.slice(0, 10)
      if (preimpreso && (!config || !/^\d{8}$/.test(config.timbrado) || !/^\d{3}$/.test(config.establecimiento)
          || !/^\d{3}$/.test(config.punto_expedicion) || !config.timbrado_vencimiento
          || diaVenta < config.timbrado_inicio || diaVenta > config.timbrado_vencimiento))
        throw errorOperacion(409, 'El comprobante preimpreso requiere un timbrado configurado y vigente')
      if (preimpreso && (!Number.isSafeInteger(config.factura_hasta) || config.factura_desde > config.factura_hasta))
        throw errorOperacion(409, 'El rango de comprobantes está agotado o incompleto')
      if (preimpreso && (descuento ?? 0) > 0)
        throw errorOperacion(409, 'Registrá la venta como operación comercial. La regla fiscal de descuentos requiere confirmación.')
      const documento = config && JSON.stringify({
        razon_social: config.razon_social, empresa_ruc: config.ruc, direccion: config.direccion,
        timbrado: config.timbrado, timbrado_inicio: config.timbrado_inicio,
        timbrado_vencimiento: config.timbrado_vencimiento, establecimiento: config.establecimiento,
        punto_expedicion: config.punto_expedicion, regimen: 'preimpreso'
      })
      const numero_factura = generarNumeroFactura(config)
      if (config) {
        db.prepare('UPDATE configuracion SET factura_desde = factura_desde + 1 WHERE id = ?')
          .run(config.id)
      }

      // 2. Validar productos y calcular totales
      let subtotal_gravado_10 = 0
      let subtotal_gravado_5  = 0
      let subtotal_exento     = 0
      let iva_10 = 0
      let iva_5  = 0
      let totalBruto = 0

      const itemsCalculados = items.map(item => {
        if ((!item?.producto_id && !item?.presentation_id) || !Number.isFinite(item.cantidad) || item.cantidad <= 0
            || !Number.isFinite(item.precio_unitario) || item.precio_unitario <= 0)
          throw new Error('Cada item requiere producto_id o presentation_id, cantidad y precio_unitario')

        let productoId = item.producto_id
        let presentacionId = item.presentation_id || null
        let unidadesPorPaquete = 1
        let costoPresentacion = 0
        let precioPresentacion

        // Si se especificó presentation_id, resolver desde la presentación
        if (presentacionId) {
          const pres = db.prepare(`
            SELECT pp.*, p.tasa_iva, p.stock, p.nombre, p.unidad_base
            FROM presentaciones_producto pp
            JOIN productos p ON p.id = pp.producto_id
            WHERE pp.id = ? AND p.activo = 1
          `).get(presentacionId)
          if (!pres)
            throw new Error(`Presentación ID ${presentacionId} no encontrada`)
          if (item.producto_id != null && Number(item.producto_id) !== pres.producto_id)
            throw new Error('La presentación no pertenece al producto indicado')
          productoId = pres.producto_id
          precioPresentacion = pres.precio_venta
          unidadesPorPaquete = pres.unidades_por_paquete
          costoPresentacion = pres.precio_compra / pres.unidades_por_paquete

        }

        // Fallback: buscar producto directamente (backward compatible)
        let producto
        if (!presentacionId) {
          producto = db.prepare('SELECT * FROM productos WHERE id = ? AND activo = 1')
            .get(item.producto_id)
          if (!producto)
            throw new Error(`Producto ID ${item.producto_id} no encontrado o inactivo`)

          const presDefecto = db.prepare(`
            SELECT id, unidades_por_paquete, precio_compra, precio_venta FROM presentaciones_producto
            WHERE producto_id = ? AND es_venta_defecto = 1 LIMIT 1
          `).get(producto.id)
          if (presDefecto) {
            presentacionId = presDefecto.id
            precioPresentacion = presDefecto.precio_venta
            unidadesPorPaquete = presDefecto.unidades_por_paquete
            costoPresentacion = presDefecto.precio_compra / presDefecto.unidades_por_paquete
          }


        }

        // Volver a obtener producto si solo tenemos presentacion
        if (!producto) {
          producto = db.prepare('SELECT * FROM productos WHERE id = ?').get(productoId)
        }

        if (!Number.isFinite(unidadesPorPaquete) || unidadesPorPaquete <= 0)
          throw new Error('La presentación tiene un factor de conversión inválido')

        // Una sola existencia valorada al último costo por unidad de inventario.
        const costoUnitarioBase = producto.precio_compra > 0 ? producto.precio_compra : costoPresentacion
        const precioUnitario = precioPresentacion || producto.precio_venta
        if (item.precio_unitario !== precioUnitario)
          throw new Error(`El precio de "${producto.nombre}" cambió. Actualizá el carrito.`)
        if (item.contenido_esperado != null && item.contenido_esperado !== unidadesPorPaquete)
          throw errorOperacion(409, 'Cambió el contenido de la presentación. Quitá la línea y volvé a agregarla.')
        const subtotal = precioUnitario * item.cantidad
        if (preimpreso && Math.abs(subtotal - Math.round(subtotal)) > Math.max(1, subtotal) * Number.EPSILON * 4)
          throw errorOperacion(409, 'El importe fraccionario requiere una regla fiscal confirmada')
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

        totalBruto += subtotal

        return {
          producto_id:              productoId,
          presentacion_id:          presentacionId,
          cantidad:                 item.cantidad,
          unidades_por_paquete:     unidadesPorPaquete,
          precio_unitario:          precioUnitario,
          precio_compra_unitario:   costoUnitarioBase > 0 ? costoUnitarioBase : null,
          tasa_iva:                 producto.tasa_iva,
          monto_iva:                iva,
          subtotal
        }
      })

      // Calcular reparto mixto (para saber cuánto quedó fiado/pagado)
      let pagadoTotalMixto = 0
      let fiadoTotalMixto  = 0
      if (tipo_pago === 'mixto') {
        if (!Array.isArray(pago_detalle))
          throw new Error('La venta mixta requiere un detalle de pagos')
        for (const p of pago_detalle) {
          if (!MEDIOS_PAGO.includes(p?.tipo) || !Number.isSafeInteger(p.monto) || p.monto <= 0)
            throw new Error('Detalle de pagos inválido')
          if (p.tipo === 'fiado') fiadoTotalMixto += p.monto
          else pagadoTotalMixto += p.monto
        }
        if (fiadoTotalMixto > 0 && !cliente_id)
          throw new Error('Venta mixta con fiado requiere un cliente')
      }

      // 3. Total final
      const descuentoAplicado = descuento ?? 0
      const total = Math.round(totalBruto - descuentoAplicado)
      if (descuentoAplicado > totalBruto || !Number.isSafeInteger(total))
        throw new Error('El total o el descuento de la venta es inválido')
      if (tipo_pago === 'mixto' && pagadoTotalMixto + fiadoTotalMixto !== total)
        throw new Error('El detalle de pagos debe coincidir con el total')
      const recibido = monto_pagado ?? total
      if (tipo_pago === 'efectivo' && recibido < total)
        throw new Error('El monto recibido es menor al total')
      const vuelto = tipo_pago === 'efectivo' ? recibido - total : 0
      const cobrado = tipo_pago === 'mixto' ? pagadoTotalMixto : tipo_pago === 'fiado' ? 0 : tipo_pago === 'efectivo' ? recibido : total

      // 4. Insertar cabecera de venta
      const ventaResult = db.prepare(`
        INSERT INTO ventas (
          numero_factura, timbrado_id, cliente_id, usuario_id,
          condicion_venta, tipo_pago,
          subtotal_gravado_10, subtotal_gravado_5, subtotal_exento,
          iva_10, iva_5, descuento, total, monto_pagado, vuelto, orden_nro, pago_detalle, creado_en, caja_id, documento_fiscal
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        numero_factura,
        config?.id  || null,
        cliente_id  || null,
        usuario_id,
        condicion_venta || 'contado',
        tipo_pago,
        subtotal_gravado_10,
        subtotal_gravado_5,
        subtotal_exento,
        iva_10,
        iva_5,
        descuentoAplicado,
        total,
        cobrado,
        vuelto,
        orden_nro || null,
        tipo_pago === 'mixto' ? JSON.stringify(pago_detalle) : null,
        fechaVenta, cajaAbierta.id, documento
      )

      const venta_id = ventaResult.lastInsertRowid
      const pagos = tipo_pago === 'mixto' ? pago_detalle : [{ tipo: tipo_pago, monto: total }]
      for (const pago of pagos) {
        if (pago.tipo === 'fiado' || pago.monto === 0) continue
        registrar({ caja: cajaAbierta, usuario: req.usuario, venta: venta_id, cliente: cliente_id || null,
          tipo: 'venta', medio: pago.tipo, monto: pago.monto, fecha: fechaVenta })
      }

      // 5. Insertar detalle + actualizar stock + movimientos
      const stmtDetalle = db.prepare(`
        INSERT INTO detalle_venta
          (venta_id, producto_id, presentacion_id, cantidad, precio_unitario,
          tasa_iva, monto_iva, subtotal, precio_compra_unitario, cantidad_base)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const stmtMovimiento = db.prepare(`
        INSERT INTO movimientos_stock
          (producto_id, usuario_id, tipo, cantidad, referencia_tipo, referencia_id, motivo, creado_en)
        VALUES (?, ?, 'salida', ?, 'venta', ?, 'Venta registrada', ?)
      `)

      for (const item of itemsCalculados) {
        const unidadesBase = item.cantidad * item.unidades_por_paquete
        stmtDetalle.run(
          venta_id, item.producto_id, item.presentacion_id, item.cantidad,
          item.precio_unitario, item.tasa_iva, item.monto_iva, item.subtotal, item.precio_compra_unitario, unidadesBase
        )
        descontarStock(item.producto_id, unidadesBase)
        stmtMovimiento.run(item.producto_id, usuario_id, unidadesBase, venta_id, ahora())
      }

      // 6. Si queda saldo fiado, actualizar deuda del cliente
      actualizarDeuda(db, cliente_id)

      return { venta_id, numero_factura, total, vuelto, iva_10, iva_5 }
    })

    res.status(201).json({ mensaje: 'Venta registrada exitosamente', ...resultado })

  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message, producto_id: err.producto_id })
  }
}

// ─── COBRAR FIADO ────────────────────────────────────────────────────────────
const cobrar = (req, res) => {
  const { monto, medio } = req.body ?? {}
  try {
    let venta
    const autorizar = () => {
      venta = db.prepare(`
        SELECT v.*, ${saldoPendiente} AS saldo FROM ventas v WHERE v.id = ?
      `).get(req.params.ventaId ?? req.params.id)
      const clienteRuta = req.params.ventaId ? Number(req.params.id) : null
      if (!venta || (clienteRuta != null ? venta.cliente_id !== clienteRuta : !puedeVerPropio(req.usuario, venta)))
        throw errorOperacion(404, 'Deuda no encontrada')
    }
    const resultado = ejecutarOperacion(req, 'fiado.cobrar', () => {
      if (!venta.cliente_id || venta.estado !== 'completada')
        throw errorOperacion(409, 'La venta no tiene una deuda cobrable')
      return cobrarDeudas(req.usuario, venta.cliente_id, [venta], monto, medio)
    }, autorizar)
    res.json(resultado)
  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message })
  }
}

const revertirCobro = (req, res) => {
  try {
    const resultado = ejecutarOperacion(req, 'fiado.revertir', () => {
      if (req.body?.confirmado !== true) throw errorOperacion(400, 'Confirmá la devolución efectiva del cobro')
      const original = db.prepare(`
        SELECT m.* FROM movimientos_caja m JOIN ventas v ON v.id = m.venta_id
        WHERE m.venta_id = ? AND m.id = ? AND m.tipo = 'fiado' AND v.estado = 'completada'
          AND NOT EXISTS (SELECT 1 FROM movimientos_caja r WHERE r.compensa_id = m.id)
      `).get(req.params.id, req.params.cobroId)
      if (!original) throw errorOperacion(409, 'El cobro no es reversible')
      compensar(req.usuario, [original], 'reembolso', 'Devolución efectiva del cobro de fiado')
      db.prepare('UPDATE ventas SET fiado_pagada = 0, cobrado_en = NULL, monto_pagado = monto_pagado - ? WHERE id = ?')
        .run(original.monto, original.venta_id)
      actualizarDeuda(db, original.cliente_id)
      return { mensaje: 'Cobro revertido' }
    })
    res.json(resultado)
  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message })
  }
}

const pagosSinCompensar = venta => db.prepare(`
  SELECT m.* FROM movimientos_caja m
  WHERE m.venta_id = ? AND m.tipo IN ('venta', 'fiado')
    AND NOT EXISTS (SELECT 1 FROM movimientos_caja c WHERE c.compensa_id = m.id)
`).all(venta)

const reembolsar = (req, res) => {
  try {
    const resultado = ejecutarOperacion(req, 'ventas.reembolsar', () => {
      if (req.body?.confirmado !== true) throw errorOperacion(400, 'Confirmá la devolución efectiva')
      const venta = db.prepare('SELECT estado FROM ventas WHERE id = ?').get(req.params.id)
      if (!venta) throw errorOperacion(404, 'Venta no encontrada')
      if (venta.estado !== 'anulada') throw errorOperacion(409, 'La venta debe estar anulada')
      const pagos = pagosSinCompensar(req.params.id)
      if (!pagos.length) throw errorOperacion(409, 'No hay pagos comprobables pendientes de reembolso')
      compensar(req.usuario, pagos, 'reembolso', 'Devolución efectiva de venta anulada')
      return { mensaje: 'Devolución registrada' }
    })
    res.json(resultado)
  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message })
  }
}

// ─── ANULAR VENTA ────────────────────────────────────────────────────────────
const anular = (req, res) => {
  try {
    const anularVenta = db.transaction(() => {
      const venta = db.prepare(`SELECT v.*, ${saldoPendiente} AS saldo_fiado FROM ventas v WHERE id = ?`).get(req.params.id)
      if (!venta) throw new Error('Venta no encontrada')
      if (venta.estado === 'anulada') throw new Error('La venta ya está anulada')

      // Revertir stock (en unidades base)
      const detalle = movimientosOriginales('venta', 'salida', venta.id)

      const stmtStock      = db.prepare('UPDATE productos SET stock = stock + ? WHERE id = ?')
      const stmtMovimiento = db.prepare(`
        INSERT INTO movimientos_stock
          (producto_id, usuario_id, tipo, cantidad, referencia_tipo, referencia_id, motivo, creado_en)
        VALUES (?, ?, 'entrada', ?, 'venta', ?, 'Anulación de venta', ?)
      `)

      for (const item of detalle) {
        const unidadesBase = item.cantidad
        stmtStock.run(unidadesBase, item.producto_id)
        stmtMovimiento.run(item.producto_id, req.usuario.id, unidadesBase, venta.id, ahora())
      }

      // Si había saldo fiado pendiente, revertir deuda
      if (req.body?.reembolso === true) {
        const pagos = pagosSinCompensar(venta.id)
        if (!pagos.length) throw errorOperacion(409, 'No hay pagos comprobables para reembolsar')
        compensar(req.usuario, pagos, 'reembolso', 'Devolución efectiva al anular')
      }
      db.prepare("UPDATE ventas SET estado = 'anulada', anulada_en = ?, anulada_por = ? WHERE id = ?")
        .run(ahora(), req.usuario.id, venta.id)
      actualizarDeuda(db, venta.cliente_id)
    })

    anularVenta.immediate()
    res.json({ mensaje: 'Venta anulada correctamente' })

  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message })
  }
}

module.exports = { getAll, getById, getResumenHoy, crear, cobrar, anular, reembolsar, revertirCobro }