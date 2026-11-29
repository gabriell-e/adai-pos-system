const { db } = require('../db')
const { ahora } = require('../utils/fecha')

const { esAdmin, puedeVerPropio } = require('../utils/permisos')
const { evidenciaFiado } = require('../utils/fiado')
const { resumenFinanciero, efectivoEsperado } = require('../utils/finanzas')
const { cajaActiva, exigirCaja, registrar } = require('../utils/monetario')
const { ejecutarOperacion, errorOperacion } = require('../utils/operaciones')

// Efectivo real que entró a la gaveta en un rango de tiempo.
// Las ventas mixtas guardan el detalle en JSON, así que hay que sumar
// solo la parte en efectivo; si no, el cierre siempre da faltante.
const SQL_EFECTIVO = `
  SELECT COALESCE(SUM(CASE
    WHEN v.tipo_pago = 'efectivo' THEN v.total
    WHEN v.tipo_pago = 'mixto' AND v.pago_detalle IS NOT NULL THEN
      COALESCE((
        SELECT SUM(CAST(json_extract(CASE WHEN j.type = 'object' THEN j.value END, '$.monto') AS REAL))
        FROM json_each(CASE WHEN json_valid(v.pago_detalle) THEN v.pago_detalle ELSE '[]' END) j
        WHERE json_extract(CASE WHEN j.type = 'object' THEN j.value END, '$.tipo') = 'efectivo'
      ), 0)
    ELSE 0
  END), 0) AS total
  FROM ventas v
  WHERE v.creado_en BETWEEN ? AND ?
    AND v.estado = 'completada'
`

const totalEfectivo = (desde, hasta = ahora()) =>
  db.prepare(SQL_EFECTIVO).get(desde, hasta).total

const buscar = id => db.prepare('SELECT * FROM caja WHERE id = ?').get(id)

const detalleCaja = (caja, hasta) => {
  const usuario_nombre = db.prepare('SELECT nombre FROM usuarios WHERE id = ?').pluck().get(caja.usuario_id)
  const ventas = db.prepare(`
    SELECT v.id, v.numero_factura, v.tipo_pago, v.total, v.estado, v.creado_en, v.usuario_id,
      c.nombre AS cliente_nombre
    FROM ventas v LEFT JOIN clientes c ON c.id = v.cliente_id
    WHERE v.estado = 'completada' AND v.caja_id = ? ORDER BY v.id DESC
  `).all(caja.id)
  const gastos = db.prepare(`
    SELECT g.*, u.nombre AS usuario_nombre FROM gastos g
    LEFT JOIN usuarios u ON u.id = g.usuario_id WHERE g.caja_id = ? ORDER BY g.id DESC
  `).all(caja.id)
  const resumen = db.prepare(`
    SELECT tipo_pago, COUNT(*) AS cantidad, SUM(total) AS total FROM ventas
    WHERE estado = 'completada' AND caja_id = ? GROUP BY tipo_pago
  `).all(caja.id)

  if (!caja.registro_monetario) {
    // El cierre previo a la actualización solo almacenaba monto contado y gastos.
    if (caja.estado === 'cerrada') return { usuario_nombre, legado: true, ventas: [], gastos: [], resumen: [],
      total_gastos: caja.total_gastos, esperado: null, total_ventas: null }
    const total_gastos = db.prepare(`
      SELECT COALESCE(SUM(monto),0) AS total FROM gastos
      WHERE estado = 'registrado' AND caja_id IS NULL AND creado_en BETWEEN ? AND ?
    `).get(caja.abierta_en, hasta).total
    const mixtasSinEvidencia = db.prepare(`
      SELECT 1 FROM ventas v WHERE tipo_pago = 'mixto' AND estado = 'completada' AND creado_en BETWEEN ? AND ?
        AND NOT COALESCE((${evidenciaFiado}), 0) LIMIT 1
    `).get(caja.abierta_en, hasta)
    const esperado = mixtasSinEvidencia ? null : Math.round(caja.monto_inicial + totalEfectivo(caja.abierta_en, hasta) - total_gastos)
    return { usuario_nombre, legado: true, ventas: [], gastos: [], resumen: [], total_gastos, esperado, total_ventas: null }
  }

  const f = resumenFinanciero({ cajaId: caja.id })
  return {
    usuario_nombre, ventas, gastos, resumen, indicadores: f, total_ventas: f.ventas_netas,
    total_efectivo: f.cobros_por_medio.efectivo ?? 0, costo_vendido: f.costo_mercaderia,
    ganancia_bruta: f.ganancia_bruta_simplificada, total_gastos: f.gastos_operativos,
    cantidad_gastos: f.cantidad_gastos, esperado: efectivoEsperado(caja.monto_inicial, f.movimientos_por_medio)
  }
}

const visible = (usuario, { indicadores, costo_vendido, ganancia_bruta, ventas, resumen, ...datos }) => {
  if (esAdmin(usuario)) return { ...datos, indicadores, costo_vendido, ganancia_bruta, ventas, resumen }
  return { ...datos, ventas: ventas.filter(v => v.usuario_id === usuario.id), resumen: [],
    cobros_por_medio: indicadores?.cobros_por_medio, movimientos_por_medio: indicadores?.movimientos_por_medio }
}

const cabecera = ({ cierre_json, ...caja }) => caja

const getAll = (req, res) => {
  const cajas = db.prepare(`
    SELECT c.*, u.nombre AS usuario_nombre FROM caja c
    LEFT JOIN usuarios u ON u.id = c.usuario_id
    WHERE (? OR c.usuario_id = ?) ORDER BY c.id DESC
  `).all(Number(esAdmin(req.usuario)), req.usuario.id)
  res.json(cajas.map(cabecera))
}

const getById = (req, res) => {
  const caja = buscar(req.params.id)
  if (!caja || !puedeVerPropio(req.usuario, caja)) return res.status(404).json({ error: 'Caja no encontrada' })
  const datos = caja.cierre_json ? JSON.parse(caja.cierre_json) : detalleCaja(caja, ahora())
  res.json({ ...cabecera(caja), ...visible(req.usuario, datos) })
}

const getActiva = (req, res) => {
  const caja = cajaActiva(req.usuario)
  if (!caja) return res.status(404).json({ error: 'No hay caja abierta' })
  res.json({ ...cabecera(caja), usuario_nombre: db.prepare('SELECT nombre FROM usuarios WHERE id = ?').pluck().get(caja.usuario_id) })
}

const abrir = (req, res) => {
  const { monto_inicial } = req.body ?? {}
  if (!Number.isSafeInteger(monto_inicial) || monto_inicial < 0)
    return res.status(400).json({ error: 'El monto inicial debe ser un entero no negativo' })
  const abierta_en = ahora()
  const result = db.prepare(`
    INSERT INTO caja (usuario_id, monto_inicial, abierta_en, estado, registro_monetario)
    SELECT ?, ?, ?, 'abierta', 1 WHERE NOT EXISTS (SELECT 1 FROM caja WHERE estado = 'abierta')
  `).run(req.usuario.id, monto_inicial, abierta_en)
  if (!result.changes) return res.status(409).json({ error: 'Ya hay una caja abierta' })
  res.status(201).json({ id: result.lastInsertRowid, monto_inicial, abierta_en, mensaje: 'Caja abierta correctamente' })
}

const cerrar = (req, res) => {
  const { monto_final } = req.body ?? {}
  if (!Number.isSafeInteger(monto_final) || monto_final < 0)
    return res.status(400).json({ error: 'El monto final debe ser un entero no negativo' })
  try {
    const cierre = db.transaction(() => {
      const caja = buscar(req.params.id)
      if (!caja || !puedeVerPropio(req.usuario, caja)) throw errorOperacion(404, 'Caja no encontrada')
      if (caja.estado === 'cerrada') throw errorOperacion(409, 'La caja ya está cerrada')
      const cerrada_en = ahora()
      const datos = detalleCaja(caja, cerrada_en)
      const resumen = { ...datos, monto_inicial: caja.monto_inicial, monto_final, cerrada_en,
        diferencia: datos.esperado == null ? null : monto_final - datos.esperado }
      db.prepare(`
        UPDATE caja SET monto_final = ?, cerrada_en = ?, estado = 'cerrada', total_gastos = ?, cierre_json = ?
        WHERE id = ?
      `).run(monto_final, cerrada_en, datos.total_gastos, JSON.stringify(resumen), caja.id)
      return visible(req.usuario, resumen)
    }).immediate()
    res.json({ ...cierre, mensaje: 'Caja cerrada correctamente' })
  } catch (err) {
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'No se pudo cerrar la caja' })
  }
}

const ajustar = (req, res) => {
  try {
    const { tipo, monto, motivo } = req.body ?? {}
    const resultado = ejecutarOperacion(req, 'caja.ajustar', () => {
      if (!['ingreso', 'retiro'].includes(tipo) || typeof motivo !== 'string' || !motivo.trim())
        throw errorOperacion(400, 'Indicá el tipo de movimiento y el motivo')
      const caja = exigirCaja(req.usuario)
      if (caja.id !== Number(req.params.id)) throw errorOperacion(409, 'La caja indicada no está abierta')
      const id = registrar({ caja, usuario: req.usuario, tipo, medio: 'efectivo', monto, motivo: motivo.trim() })
      return { id, mensaje: 'Movimiento de efectivo registrado' }
    })
    res.status(201).json(resultado)
  } catch (err) {
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'No se pudo registrar el ajuste' })
  }
}

module.exports = { getAll, getById, getActiva, abrir, cerrar, ajustar }
