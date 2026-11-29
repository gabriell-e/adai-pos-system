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

const fechaValida = fecha => {
  if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false
  const fechaUtc = new Date(fecha + 'T00:00:00Z')
  return Number.isFinite(fechaUtc.getTime()) && fechaUtc.toISOString().slice(0, 10) === fecha
}

const upsert = (req, res) => {
  const {
    razon_social, ruc, direccion, telefono,
    timbrado, timbrado_inicio, timbrado_vencimiento,
    factura_desde, factura_hasta, punto_expedicion, establecimiento
  } = req.body ?? {}

  if (!razon_social) return res.status(400).json({ error: 'La razón social es obligatoria' })
  if (!ruc)          return res.status(400).json({ error: 'El RUC es obligatorio' })
  if (!timbrado)     return res.status(400).json({ error: 'El timbrado es obligatorio' })
  if (!timbrado_inicio) return res.status(400).json({ error: 'La fecha de inicio del timbrado es obligatoria' })

  if (!fechaValida(timbrado_inicio) || (timbrado_vencimiento && (
    !fechaValida(timbrado_vencimiento) || timbrado_vencimiento < timbrado_inicio
  ))) return res.status(400).json({ error: 'Las fechas de timbrado no son válidas' })

  try {
    const punto = punto_expedicion || '001'
    const local = establecimiento || '001'
    if (!/^\d{3}$/.test(punto) || !/^\d{3}$/.test(local) || !/^\d{8}$/.test(timbrado) ||
        typeof ruc !== 'string' || !/^\d+-\d$/.test(ruc))
      return res.status(400).json({ error: 'RUC, timbrado o serie inválidos' })
    const crearVersion = db.transaction(() => {
      const anterior = db.prepare('SELECT * FROM configuracion ORDER BY id DESC LIMIT 1').get()
      const mismaAutorizacion = anterior?.timbrado === timbrado && anterior.establecimiento === local && anterior.punto_expedicion === punto
      const ultimo = db.prepare(`
        SELECT MAX(CAST(substr(numero_factura, 9) AS INTEGER)) AS n
        FROM ventas WHERE numero_factura GLOB ?
      `).get(local + '-' + punto + '-[0-9]*').n
      const correlativo = mismaAutorizacion ? anterior.factura_desde : factura_desde ?? 1
      const limite = factura_hasta ?? (mismaAutorizacion ? anterior.factura_hasta : null)
      if (!Number.isSafeInteger(correlativo) || correlativo < 1 || correlativo > 9999999 ||
          (ultimo != null && correlativo <= ultimo) ||
          (limite != null && (!Number.isSafeInteger(limite) || limite < correlativo || limite > 9999999))) {
        return null
      }
      const result = db.prepare(`
        INSERT INTO configuracion (razon_social, ruc, direccion, telefono, timbrado, timbrado_inicio,
          timbrado_vencimiento, factura_desde, factura_hasta, punto_expedicion, establecimiento)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(razon_social, ruc, direccion || null, telefono || null, timbrado, timbrado_inicio,
        timbrado_vencimiento || null, correlativo, limite, punto, local)
      return { id: result.lastInsertRowid, actualizada: Boolean(anterior) }
    }).immediate()
    if (!crearVersion) return res.status(400).json({ error: 'El rango debe ser válido y posterior a la numeración de esa serie' })
    res.status(crearVersion.actualizada ? 200 : 201).json({ id: crearVersion.id, mensaje: 'Configuración guardada' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}

module.exports = { get, upsert }