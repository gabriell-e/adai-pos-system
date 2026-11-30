const { resumenFinanciero, costoHistorico, positivo } = require('../utils/finanzas')
const { db } = require('../db')
const { normalizarTexto } = require('../utils/texto')
const XLSX = require('xlsx')
const { ahora } = require('../utils/fecha')

// ─── REPORTE DE INVENTARIO ──────────────────────────────────────────────
const inventario = (req, res) => {
  try {
    const { categoria_id, busqueda, solo_stock_bajo } = req.query

    let sql = `
      SELECT
        p.id,
        p.nombre,
        p.codigo_barras,
        p.precio_compra,
        p.precio_venta,
        CASE WHEN p.precio_compra > 0
          THEN ROUND((p.precio_venta - p.precio_compra) * 100.0 / p.precio_compra, 1)
          ELSE 0
        END AS margen_porcentaje,
        p.stock,
        p.stock_minimo,
        p.unidad,
        p.tasa_iva,
        c.nombre AS categoria_nombre,
        p.activo,
        (p.stock * p.precio_compra) AS valor_compra,
        (p.stock * p.precio_venta) AS valor_venta
      FROM productos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      WHERE 1=1
    `
    const params = []

    if (categoria_id) {
      sql += ' AND p.categoria_id = ?'
      params.push(Number(categoria_id))
    }
    if (busqueda && busqueda.trim()) {
      // norm() quita acentos dentro de SQL. Sin esto el LIKE de SQLite solo
      // distingue mayúsculas, y "jabon" no encuentra "Jabón".
      const q = normalizarTexto(busqueda)
      sql += ' AND (norm(p.nombre) LIKE ? OR norm(p.codigo_barras) LIKE ?)'
      params.push(`%${q}%`, `%${q}%`)
    }
    if (solo_stock_bajo === '1') {
      sql += ' AND p.stock <= p.stock_minimo AND p.activo = 1'
    }

    sql += ' ORDER BY p.nombre'

    const productos = db.prepare(sql).all(...params)

    // Agregar presentaciones
    const presStmt = db.prepare('SELECT * FROM presentaciones_producto WHERE producto_id = ?')
    const result = productos.map(p => ({
      ...p,
      presentaciones: presStmt.all(p.id)
    }))

    // Resumen
    const activos = result.filter(p => p.activo)
    const resumen = {
      total_productos: activos.length,
      total_unidades: activos.reduce((a, p) => a + p.stock, 0),
      valor_compra_total: activos.reduce((a, p) => a + p.valor_compra, 0),
      valor_venta_total: activos.reduce((a, p) => a + p.valor_venta, 0),
      stock_bajo: activos.filter(p => p.stock <= p.stock_minimo).length,
      productos_inactivos: result.filter(p => !p.activo).length
    }

    res.json({ productos: result, resumen })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── EXPORTAR INVENTARIO A EXCEL ────────────────────────────────────────
const inventarioExcel = (req, res) => {
  try {
    const { categoria_id, busqueda, solo_stock_bajo } = req.query

    let sql = `
      SELECT
        p.nombre AS "Producto",
        p.codigo_barras AS "Código de Barras",
        COALESCE(c.nombre, 'Sin categoría') AS "Categoría",
        p.precio_compra AS "P. Compra",
        p.precio_venta AS "P. Venta",
        CASE WHEN p.precio_compra > 0
          THEN ROUND((p.precio_venta - p.precio_compra) * 100.0 / p.precio_compra, 1)
          ELSE 0
        END AS "Margen %",
        p.stock AS "Stock Actual",
        p.stock_minimo AS "Stock Mínimo",
        p.unidad AS "Unidad",
        p.tasa_iva AS "IVA %",
        CASE WHEN p.activo = 1 THEN 'Activo' ELSE 'Inactivo' END AS "Estado",
        (p.stock * p.precio_compra) AS "Valor Compra",
        (p.stock * p.precio_venta) AS "Valor Venta"
      FROM productos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      WHERE 1=1
    `
    const params = []

    if (categoria_id) {
      sql += ' AND p.categoria_id = ?'
      params.push(Number(categoria_id))
    }
    if (busqueda && busqueda.trim()) {
      // norm() quita acentos dentro de SQL. Sin esto el LIKE de SQLite solo
      // distingue mayúsculas, y "jabon" no encuentra "Jabón".
      const q = normalizarTexto(busqueda)
      sql += ' AND (norm(p.nombre) LIKE ? OR norm(p.codigo_barras) LIKE ?)'
      params.push(`%${q}%`, `%${q}%`)
    }
    if (solo_stock_bajo === '1') {
      sql += ' AND p.stock <= p.stock_minimo AND p.activo = 1'
    }

    sql += ' ORDER BY p.nombre'

    const productos = db.prepare(sql).all(...params)

    // Hoja de resumen
    const activos = productos.filter(p => p['Estado'] === 'Activo')
    const costoTotal = activos.reduce((a, p) => a + p['Valor Compra'], 0)
    const ventaTotal = activos.reduce((a, p) => a + p['Valor Venta'], 0)
    const resumen = [
      ['REPORTE DE INVENTARIO - STOCK VALORIZADO'],
      ['Fecha', new Date().toLocaleDateString('es-PY')],
      [''],
      ['Total productos', activos.length],
      ['Stock bajo', activos.filter(p => p['Stock Actual'] <= p['Stock Mínimo']).length],
      ['Costo total (inversión)', costoTotal],
      ['Valor de venta total', ventaTotal],
      ['Ganancia potencial', ventaTotal - costoTotal],
    ]

    const wb = XLSX.utils.book_new()

    // Hoja de productos
    const ws = XLSX.utils.json_to_sheet(productos)
    // Ajustar anchos de columna
    ws['!cols'] = [
      { wch: 30 }, { wch: 18 }, { wch: 20 },
      { wch: 12 }, { wch: 12 }, { wch: 10 },
      { wch: 12 }, { wch: 12 }, { wch: 10 },
      { wch: 8 }, { wch: 10 },
      { wch: 15 }, { wch: 15 }
    ]
    XLSX.utils.book_append_sheet(wb, ws, 'Inventario')

    // Hoja de resumen
    const wsRes = XLSX.utils.aoa_to_sheet(resumen)
    XLSX.utils.book_append_sheet(wb, wsRes, 'Resumen')

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })

    res.setHeader('Content-Disposition', 'attachment; filename=inventario.xlsx')
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.send(buf)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const filtrarVentas = ({ fecha_desde, fecha_hasta, cliente_id, tipo_pago, producto_id }) => {
  const where = ["v.estado = 'completada'"]
  const params = []
  if (fecha_desde) { where.push('v.creado_en >= ?'); params.push(fecha_desde) }
  if (fecha_hasta) { where.push("v.creado_en < date(?, '+1 day')"); params.push(fecha_hasta) }
  if (cliente_id) { where.push('v.cliente_id = ?'); params.push(Number(cliente_id)) }
  if (tipo_pago) { where.push('v.tipo_pago = ?'); params.push(tipo_pago) }
  if (producto_id) {
    where.push('EXISTS (SELECT 1 FROM detalle_venta f WHERE f.venta_id = v.id AND f.producto_id = ?)')
    params.push(Number(producto_id))
  }
  return { where: where.join(' AND '), params }
}

const finanzasReporte = (filtros, where, params, filtroMovimientos) => resumenFinanciero({
  desde: filtros.fecha_desde, hasta: filtros.fecha_hasta, where, params, filtroMovimientos,
  segmentado: Boolean(filtros.cliente_id || filtros.tipo_pago || filtros.producto_id)
})

// ─── REPORTE DE VENTAS ─────────────────────────────────────────────────
const ventas = (req, res) => {
  try {
    const { where, params, filtroMovimientos } = filtrarVentas(req.query)

    const sql = `
      SELECT
        v.id,
        COALESCE((SELECT cp.numero_factura FROM comprobantes_preimpresos cp WHERE cp.venta_id = v.id), v.numero_factura) AS numero_factura,
        v.creado_en,
        v.tipo_pago,
        v.condicion_venta,
        v.total,
        v.descuento,
        v.estado,
        v.fiado_pagada,
        c.nombre AS cliente_nombre,
        c.ruc_ci AS cliente_ruc_ci,
        u.nombre AS cajero_nombre
      FROM ventas v
      LEFT JOIN clientes c ON v.cliente_id = c.id
      LEFT JOIN usuarios u ON v.usuario_id = u.id
      WHERE ${where}
      ORDER BY v.creado_en DESC, v.id DESC
    `

    const ventasLista = db.prepare(sql).all(...params)

    // Detalles
    const detSql = `
      SELECT
        dv.venta_id,
        dv.producto_id,
        dv.presentacion_id,
        p.nombre AS producto_nombre,
        pp.nombre AS presentacion_nombre,
        pp.unidades_por_paquete,
        dv.cantidad,
        dv.cantidad_base,
        dv.precio_unitario,
        dv.precio_compra_unitario,
        dv.subtotal,
        dv.tasa_iva, ${costoHistorico} AS costo_linea
      FROM detalle_venta dv
      JOIN ventas v ON v.id = dv.venta_id
      JOIN productos p ON dv.producto_id = p.id
      LEFT JOIN presentaciones_producto pp ON dv.presentacion_id = pp.id
      WHERE ${where}
      ORDER BY dv.id
    `
    const detalles = db.prepare(detSql).all(...params)

    // Mapa de detalles por venta
    const detMap = {}
    for (const d of detalles) {
      if (!detMap[d.venta_id]) detMap[d.venta_id] = []
      detMap[d.venta_id].push(d)
    }

    const ventasConDetalle = ventasLista.map(v => ({
      ...v,
      detalle: detMap[v.id] || [],
      costo_total: detMap[v.id]?.length && detMap[v.id].every(d => d.costo_linea != null)
        ? detMap[v.id].reduce((a, d) => a + d.costo_linea, 0) : null
    }))

    // Resumen
    const indicadores = finanzasReporte(req.query, where, params, filtroMovimientos)
    const resumen = {
      ...indicadores,
      total_ventas: indicadores.cantidad_ventas,
      monto_total: indicadores.ventas_netas,
      costo_total: indicadores.costo_mercaderia,
      por_tipo_pago: {}
    }

    for (const v of ventasConDetalle) {
      if (!resumen.por_tipo_pago[v.tipo_pago]) {
        resumen.por_tipo_pago[v.tipo_pago] = { cantidad: 0, total: 0 }
      }
      resumen.por_tipo_pago[v.tipo_pago].cantidad++
      resumen.por_tipo_pago[v.tipo_pago].total += v.total
    }

    res.json({ ventas: ventasConDetalle, resumen })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── EXPORTAR VENTAS A EXCEL ───────────────────────────────────────────
const ventasExcel = (req, res) => {
  try {
    const { fecha_desde, fecha_hasta } = req.query
    const { where, params, filtroMovimientos } = filtrarVentas(req.query)

    const sql = `
      SELECT
        COALESCE((SELECT cp.numero_factura FROM comprobantes_preimpresos cp WHERE cp.venta_id = v.id), v.numero_factura) AS "N° Factura",
        v.creado_en AS "Fecha",
        COALESCE(c.nombre, 'Consumidor final') AS "Cliente",
        c.ruc_ci AS "RUC/CI",
        u.nombre AS "Cajero",
        v.tipo_pago AS "Tipo Pago",
        v.condicion_venta AS "Condición",
        v.total AS "Total",
        v.descuento AS "Descuento",
        v.estado AS "Estado"
      FROM ventas v
      LEFT JOIN clientes c ON v.cliente_id = c.id
      LEFT JOIN usuarios u ON v.usuario_id = u.id
      WHERE ${where}
      ORDER BY v.creado_en DESC, v.id DESC
    `

    const ventasLista = db.prepare(sql).all(...params)

    // Detalles de productos vendidos
    const detSql = `
      SELECT
        COALESCE((SELECT cp.numero_factura FROM comprobantes_preimpresos cp WHERE cp.venta_id = v.id), v.numero_factura) AS "N° Factura",
        v.creado_en AS "Fecha Venta",
        COALESCE(c.nombre, 'Consumidor final') AS "Cliente",
        p.nombre AS "Producto",
        COALESCE(pp.nombre, 'Unidad') AS "Presentación",
        dv.cantidad AS "Cantidad",
        dv.precio_unitario AS "P. Unitario",
        dv.subtotal AS "Subtotal",
        ${costoHistorico} / NULLIF(dv.cantidad, 0) AS "Costo Unit.",
        ${costoHistorico} AS "Costo de la línea"
      FROM detalle_venta dv
      JOIN ventas v ON dv.venta_id = v.id
      JOIN productos p ON dv.producto_id = p.id
      LEFT JOIN presentaciones_producto pp ON dv.presentacion_id = pp.id
      LEFT JOIN clientes c ON v.cliente_id = c.id
      WHERE ${where}
      ORDER BY v.creado_en DESC, v.id DESC, dv.id
    `
    const detalles = db.prepare(detSql).all(...params)

    const wb = XLSX.utils.book_new()

    // Hoja resumen de ventas
    const wsVentas = XLSX.utils.json_to_sheet(ventasLista)
    wsVentas['!cols'] = [
      { wch: 18 }, { wch: 20 }, { wch: 25 }, { wch: 15 },
      { wch: 15 }, { wch: 14 }, { wch: 12 }, { wch: 14 },
      { wch: 12 }, { wch: 12 }
    ]
    XLSX.utils.book_append_sheet(wb, wsVentas, 'Ventas')

    // Hoja detalle de productos
    const wsDet = XLSX.utils.json_to_sheet(detalles)
    wsDet['!cols'] = [
      { wch: 18 }, { wch: 20 }, { wch: 25 }, { wch: 25 },
      { wch: 15 }, { wch: 10 }, { wch: 12 }, { wch: 14 },
      { wch: 12 }, { wch: 14 }
    ]
    XLSX.utils.book_append_sheet(wb, wsDet, 'Detalle Productos')

    // Hoja resumen
    const f = finanzasReporte(req.query, where, params, filtroMovimientos)
    const resumenData = [
      ['REPORTE DE VENTAS'],
      ['Fecha desde', fecha_desde || 'Todas'],
      ['Fecha hasta', fecha_hasta || 'Todas'],
      [''],
      ['Total ventas', f.cantidad_ventas],
      ['Ventas netas', f.ventas_netas],
      ['Ganancia bruta simplificada', f.ganancia_bruta_simplificada ?? 'Indeterminada'],
      ['Costo histórico vendido', f.costo_mercaderia ?? 'Indeterminado'],
      ['Gastos operativos', f.gastos_operativos ?? 'Fuera del alcance'],
      ['Resultado operativo simplificado', f.resultado_operativo_simplificado ?? 'Indeterminado'],
      ['Costo del consumo propio', f.costo_consumo_propio ?? 'Indeterminado'],
      ['Resultado después del consumo', f.resultado_despues_consumo ?? 'Indeterminado'],
      ['Deuda pendiente de las ventas incluidas', f.deuda_pendiente],
      ['Líneas con costo indeterminado', f.lineas_costo_indeterminado],
      ['Importes con IVA incluido. Lectura operativa.'],
      ...Object.entries(f.cobros_por_medio).map(([medio, monto]) => ['Cobros ' + medio, monto])
    ]
    const wsRes = XLSX.utils.aoa_to_sheet(resumenData)
    XLSX.utils.book_append_sheet(wb, wsRes, 'Resumen')

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })

    res.setHeader('Content-Disposition', 'attachment; filename=ventas.xlsx')
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.send(buf)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── GRÁFICAS (dashboard) ──────────────────────────────────────────────────
const PERIODOS = {
  hoy:       { dias: 0,  etiqueta: 'Hoy' },
  '7dias':   { dias: 6,  etiqueta: 'Últimos 7 días' },
  '30dias':  { dias: 29, etiqueta: 'Últimos 30 días' },
  mes:       { dias: null, etiqueta: 'Mes actual' }
}

const graficas = (req, res) => {
  try {
    const { periodo = '7dias' } = req.query
    const clave = Object.hasOwn(PERIODOS, periodo) ? periodo : '7dias'
    const conf = PERIODOS[clave]
    const hoy = ahora().slice(0, 10)
    const inicio = new Date(hoy + 'T00:00:00Z')
    inicio.setUTCDate(inicio.getUTCDate() - (conf.dias ?? 0))
    const desde = clave === 'mes' ? hoy.slice(0, 8) + '01' : inicio.toISOString().slice(0, 10)

    // ── Ventas por día
    const porDia = db.prepare(`
      SELECT date(creado_en) AS dia, COUNT(*) AS ventas, SUM(total) AS monto
      FROM ventas
      WHERE estado = 'completada' AND creado_en >= ? AND creado_en < date(?, '+1 day')
      GROUP BY dia ORDER BY dia
    `).all(desde, hoy)

    // ── Medios de pago
    const porPago = db.prepare(`
      SELECT tipo_pago AS tipo, COUNT(*) AS ventas, SUM(total) AS monto
      FROM ventas
      WHERE estado = 'completada' AND creado_en >= ? AND creado_en < date(?, '+1 day')
      GROUP BY tipo_pago ORDER BY monto DESC
    `).all(desde, hoy)

    // ── Top productos
    const topProductos = db.prepare(`
      SELECT p.nombre, SUM(dv.cantidad) AS unidades, SUM(dv.subtotal) AS monto
      FROM detalle_venta dv
      JOIN ventas v ON dv.venta_id = v.id
      JOIN productos p ON dv.producto_id = p.id
      WHERE v.estado = 'completada' AND v.creado_en >= ? AND v.creado_en < date(?, '+1 day')
      GROUP BY p.id ORDER BY monto DESC
      LIMIT 8
    `).all(desde, hoy)

    // ── Ventas por hora
    const porHora = db.prepare(`
      SELECT strftime('%H', creado_en) AS hora, COUNT(*) AS ventas, SUM(total) AS monto
      FROM ventas
      WHERE estado = 'completada' AND creado_en >= ? AND creado_en < date(?, '+1 day')
      GROUP BY hora ORDER BY hora
    `).all(desde, hoy)

    // ── Gastos por día (para contrastar con las ventas)
    const gastosPorDia = db.prepare(`
      SELECT date(creado_en) AS dia, SUM(monto) AS monto
      FROM gastos
      WHERE estado = 'registrado' AND creado_en >= ? AND creado_en < date(?, '+1 day')
      GROUP BY dia
    `).all(desde, hoy)

    // ── Consumo propio por día
    //
    // Se valora a precio de compra, no a precio de venta: el consumo no genera
    // ninguna venta, así que la pérdida real es lo que costó comprar esos
    // productos. Anular un consumo lo borra de la tabla, así que acá no hay
    // que filtrar por estado.
    const costoValido = positivo('c.precio_compra_unitario')
    const cantidadValida = positivo('c.cantidad')
    const costoVisual = `CASE WHEN ${costoValido} THEN c.precio_compra_unitario
      WHEN ${positivo('p.precio_compra')} THEN p.precio_compra END`
    const consumoPorDia = db.prepare(`
      SELECT
        date(c.creado_en) AS dia,
        SUM(c.cantidad) AS unidades,
        CASE WHEN COUNT(*) FILTER (WHERE NOT (${costoValido} AND ${cantidadValida})) = 0
          THEN SUM(c.cantidad * c.precio_compra_unitario) END AS monto,
        CASE WHEN COUNT(*) FILTER (WHERE NOT (${costoValido} AND ${cantidadValida})) > 0
          AND COUNT(*) FILTER (WHERE NOT (${cantidadValida}) OR (${costoVisual}) IS NULL) = 0
          THEN SUM(c.cantidad * (${costoVisual})) END AS estimacion_visual
      FROM consumo_propio c
      LEFT JOIN productos p ON c.producto_id = p.id
      WHERE c.creado_en >= ? AND c.creado_en < date(?, '+1 day')
      GROUP BY dia
    `).all(desde, hoy)

    const f = resumenFinanciero({ desde, hasta: hoy })
    res.json({
      periodo: conf.etiqueta,
      desde,
      resumen: {
        ...f,
        monto_ventas: f.ventas_netas,
        ticket_promedio: f.cantidad_ventas ? Math.round(f.ventas_netas / f.cantidad_ventas) : 0,
        total_gastos: f.gastos_operativos,
        total_consumo: f.costo_consumo_propio,
        unidades_consumo: consumoPorDia.reduce((a, d) => a + d.unidades, 0)
      },
      por_dia: porDia.map(d => ({ dia: d.dia, monto: d.monto, ventas: d.ventas })),
      por_pago: porPago.map(p => ({ tipo: p.tipo, monto: p.monto, ventas: p.ventas })),
      top_productos: topProductos,
      por_hora: porHora.map(h => ({ hora: h.hora, monto: h.monto, ventas: h.ventas })),
      gastos_por_dia: gastosPorDia,
      consumo_por_dia: consumoPorDia
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

module.exports = { inventario, inventarioExcel, ventas, ventasExcel, graficas }
