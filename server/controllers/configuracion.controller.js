const { fechaValida, numerosRegistrados } = require('../utils/preimpresos')
const { db } = require('../db')

const get = (req, res) => {
  try {
    const config = db.prepare('SELECT * FROM configuracion ORDER BY id DESC LIMIT 1').get()
    if (!config) return res.status(404).json({ error: 'Sin configuración' })
    res.json(config)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

const talonarios = (_req, res) => {
  const filas = db.prepare(`
    SELECT id, timbrado, establecimiento, punto_expedicion, timbrado_inicio,
      timbrado_vencimiento, factura_desde, factura_hasta, ruc
    FROM configuracion WHERE talonario_confirmado = 1 ORDER BY id DESC
  `).all()
  res.json(filas.map(({ ruc, ...fila }) => ({
    ...fila, disponibles: fila.factura_hasta - fila.factura_desde + 1 - numerosRegistrados({ ...fila, ruc }).size
  })))
}

const upsert = (req, res) => {
  const {
    razon_social, ruc, direccion, telefono,
    timbrado, timbrado_inicio, timbrado_vencimiento,
    factura_desde, factura_hasta, punto_expedicion, establecimiento
  } = req.body ?? {}

  if (typeof razon_social !== 'string' || !razon_social.trim()) return res.status(400).json({ error: 'La razón social es obligatoria' })
  if (!ruc)          return res.status(400).json({ error: 'El RUC es obligatorio' })
  if (typeof timbrado !== 'string') return res.status(400).json({ error: 'El timbrado es obligatorio' })
  if (!timbrado_inicio) return res.status(400).json({ error: 'La fecha de inicio del timbrado es obligatoria' })

  if (!fechaValida(timbrado_inicio) || !fechaValida(timbrado_vencimiento) || timbrado_vencimiento < timbrado_inicio) return res.status(400).json({ error: 'Las fechas de timbrado no son válidas' })

  if (![factura_desde, factura_hasta].every(Number.isSafeInteger) ||
      factura_desde < 1 || factura_hasta < factura_desde || factura_hasta > 9999999)
    return res.status(400).json({ error: 'Ingresá el inicio y fin impresos del talonario' })
  try {
    const punto = punto_expedicion || '001'
    const local = establecimiento || '001'
    if (!/^\d{3}$/.test(punto) || !/^\d{3}$/.test(local) || !/^\d{8}$/.test(timbrado) ||
        typeof ruc !== 'string' || !/^\d+-\d$/.test(ruc))
      return res.status(400).json({ error: 'RUC, timbrado o serie inválidos' })
    const crearVersion = db.transaction(() => {
      const anterior = db.prepare('SELECT * FROM configuracion ORDER BY id DESC LIMIT 1').get()
      const valores = [razon_social.trim(), ruc, direccion || null, telefono || null, timbrado,
        timbrado_inicio, timbrado_vencimiento, factura_desde, factura_hasta, punto, local]
      const mismosValores = anterior?.talonario_confirmado && [
        anterior.razon_social, anterior.ruc, anterior.direccion, anterior.telefono, anterior.timbrado,
        anterior.timbrado_inicio, anterior.timbrado_vencimiento, anterior.factura_desde, anterior.factura_hasta,
        anterior.punto_expedicion, anterior.establecimiento
      ].every((valor, i) => valor === valores[i])
      if (mismosValores) return { id: anterior.id, actualizada: true }
      const result = db.prepare(`
        INSERT INTO configuracion (razon_social, ruc, direccion, telefono, timbrado, timbrado_inicio,
          timbrado_vencimiento, factura_desde, factura_hasta, punto_expedicion, establecimiento, talonario_confirmado)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `).run(...valores)
      return { id: result.lastInsertRowid, actualizada: Boolean(anterior) }
    }).immediate()
    res.status(crearVersion.actualizada ? 200 : 201).json({ id: crearVersion.id, mensaje: 'Configuración guardada' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

module.exports = { get, upsert, talonarios }