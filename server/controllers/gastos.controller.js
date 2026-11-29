const { db } = require('../db')
const { esAdmin } = require('../utils/permisos')
const { exigirCaja, registrar, compensar } = require('../utils/monetario')
const { ejecutarOperacion, errorOperacion } = require('../utils/operaciones')
const { ahora } = require('../utils/fecha')

const CATEGORIAS = [
  'Alquiler', 'Comida', 'Transporte', 'Servicios',
  'Salud', 'Educación', 'Personal', 'Otros'
]

// ─── LISTAR ────────────────────────────────────────────────────────────────
const getAll = (req, res) => {
  try {
    const { fecha_desde, fecha_hasta, categoria, estado } = req.query

    let sql = `
      SELECT g.*, u.nombre AS usuario_nombre, ua.nombre AS anulado_por_nombre,
        EXISTS (SELECT 1 FROM movimientos_caja m WHERE m.gasto_id = g.id AND m.tipo = 'gasto'
          AND NOT EXISTS (SELECT 1 FROM movimientos_caja r WHERE r.compensa_id = m.id)) AS reintegro_pendiente
      FROM gastos g
      LEFT JOIN usuarios u  ON g.usuario_id  = u.id
      LEFT JOIN usuarios ua ON g.anulado_por = ua.id
      WHERE 1=1
    `
    const params = []
    if (!esAdmin(req.usuario)) {
      sql += ' AND g.caja_id IN (SELECT id FROM caja WHERE usuario_id = ?)'
      params.push(req.usuario.id)
    }

    if (fecha_desde) { sql += ' AND date(g.creado_en) >= ?'; params.push(fecha_desde) }
    if (fecha_hasta) { sql += ' AND date(g.creado_en) <= ?'; params.push(fecha_hasta) }
    if (categoria)   { sql += ' AND g.categoria = ?';        params.push(categoria) }
    if (estado)      { sql += ' AND g.estado = ?';           params.push(estado) }

    sql += ' ORDER BY g.creado_en DESC, g.id DESC'

    const gastos = db.prepare(sql).all(...params)

    const registrados = gastos.filter(g => g.estado === 'registrado')
    const resumen = {
      total_gastos:   registrados.reduce((a, g) => a + g.monto, 0),
      cantidad:       registrados.length,
      anulados:       gastos.filter(g => g.estado === 'anulado').length,
      monto_anulado:  gastos.filter(g => g.estado === 'anulado').reduce((a, g) => a + g.monto, 0),
      por_categoria:  {}
    }

    for (const g of registrados) {
      const cat = g.categoria || 'Otros'
      if (!resumen.por_categoria[cat]) resumen.por_categoria[cat] = { cantidad: 0, total: 0 }
      resumen.por_categoria[cat].cantidad++
      resumen.por_categoria[cat].total += g.monto
    }

    res.json({ gastos, resumen, categorias: CATEGORIAS })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── RESUMEN ───────────────────────────────────────────────────────────────
const getResumen = (req, res) => {
  try {
    const hoy      = ahora().slice(0, 10)
    const mes      = hoy.slice(0, 7)

    const hoy_  = db.prepare(`
      SELECT COALESCE(SUM(monto),0) total, COUNT(*) cantidad
      FROM gastos WHERE estado = 'registrado' AND date(creado_en) = ?
    `).get(hoy)
    const mes_  = db.prepare(`
      SELECT COALESCE(SUM(monto),0) total, COUNT(*) cantidad
      FROM gastos WHERE estado = 'registrado' AND substr(creado_en,1,7) = ?
    `).get(mes)

    res.json({ hoy: hoy_, mes: mes_ })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

// ─── CREAR ─────────────────────────────────────────────────────────────────
const crear = (req, res) => {
  const { descripcion, monto, categoria, medio = 'efectivo' } = req.body || {}

  try {
    const resultado = ejecutarOperacion(req, 'gastos.crear', () => {
      if (typeof descripcion !== 'string' || !descripcion.trim())
        throw errorOperacion(400, 'La descripción es obligatoria')
      const valor = typeof monto === 'string' && monto.trim() ? Number(monto) : monto
      if (!Number.isSafeInteger(valor) || valor <= 0)
        throw errorOperacion(400, 'El importe debe ser un entero mayor a cero')
      if (categoria && !CATEGORIAS.includes(categoria))
        throw errorOperacion(400, `Categoría inválida. Opciones: ${CATEGORIAS.join(', ')}`)
      const caja = exigirCaja(req.usuario)
      const fecha = ahora()
      const result = db.prepare(`
        INSERT INTO gastos (usuario_id, descripcion, monto, categoria, creado_en, caja_id)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(req.usuario.id, descripcion.trim(), valor, categoria || 'Otros', fecha, caja.id)
      registrar({ caja, usuario: req.usuario, gasto: result.lastInsertRowid, tipo: 'gasto', medio, monto: valor, fecha })
      return { id: result.lastInsertRowid, mensaje: 'Gasto registrado' }
    })
    res.status(201).json(resultado)
  } catch (err) {
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'No se pudo registrar el gasto' })
  }
}

// ─── ANULAR ────────────────────────────────────────────────────────────────
// No se borra: queda el rastro del movimiento de plata.
const anular = (req, res) => {
  const { motivo } = req.body || {}

  try {
    db.transaction(() => {
      const gasto = db.prepare("SELECT * FROM gastos WHERE id = ? AND estado = 'registrado'").get(req.params.id)
      if (!gasto) throw errorOperacion(404, 'Gasto no encontrado o ya anulado')
      if (req.body?.reintegro === true) reintegrar(req.usuario, gasto.id)
      db.prepare(`
        UPDATE gastos SET estado = 'anulado', anulado_por = ?, anulado_en = ?, motivo_anulacion = ?
        WHERE id = ?
      `).run(req.usuario.id, ahora(), motivo || null, gasto.id)
    }).immediate()
    res.json({ mensaje: 'Gasto anulado' })
  } catch (err) {
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'No se pudo anular el gasto' })
  }
}

const reintegrar = (usuario, gastoId) => {
  const originales = db.prepare(`
    SELECT m.* FROM movimientos_caja m WHERE m.gasto_id = ? AND m.tipo = 'gasto'
    AND NOT EXISTS (SELECT 1 FROM movimientos_caja c WHERE c.compensa_id = m.id)
  `).all(gastoId)
  if (!originales.length) throw errorOperacion(409, 'No hay un gasto monetario pendiente de reintegro')
  compensar(usuario, originales, 'reintegro', 'Reintegro efectivo del gasto')
}

const devolver = (req, res) => {
  try {
    const resultado = ejecutarOperacion(req, 'gastos.reintegrar', () => {
      if (req.body?.confirmado !== true) throw errorOperacion(400, 'Confirmá el reintegro')
      if (!db.prepare("SELECT id FROM gastos WHERE id = ? AND estado = 'anulado'").get(req.params.id))
        throw errorOperacion(409, 'El gasto debe estar anulado')
      reintegrar(req.usuario, req.params.id)
      return { mensaje: 'Reintegro registrado' }
    })
    res.json(resultado)
  } catch (err) {
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'No se pudo registrar el reintegro' })
  }
}

module.exports = { getAll, getResumen, crear, anular, devolver }
