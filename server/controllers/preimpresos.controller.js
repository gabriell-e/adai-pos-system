const { db } = require('../db')
const { ahora } = require('../utils/fecha')
const { ejecutarOperacion, errorOperacion } = require('../utils/operaciones')
const { evidenciaFiado, saldoFiado } = require('../utils/fiado')
const { fechaValida, numerosRegistrados, importes } = require('../utils/preimpresos')

const asociarComprobante = (req, res) => {
  try {
    if (process.env.ADAI_REGIMEN_DOCUMENTAL !== 'preimpreso')
      throw errorOperacion(409, 'El registro preimpreso no está habilitado')
    const resultado = ejecutarOperacion(req, 'ventas.comprobante', () => {
      const { configuracion_id, numero, fecha_emision } = req.body ?? {}
      if (!Number.isSafeInteger(configuracion_id) || !['string', 'number'].includes(typeof numero) ||
          !/^\d{1,7}$/.test(String(numero)) || Number(numero) === 0 || !fechaValida(fecha_emision))
        throw errorOperacion(400, 'Ingresá el talonario, el número físico de hasta siete dígitos y la fecha impresa')
      const registrada = ahora()
      if (fecha_emision > registrada.slice(0, 10))
        throw errorOperacion(400, 'La fecha de emisión no puede ser futura')
      const venta = db.prepare(`
        SELECT v.*, ${evidenciaFiado} AS evidencia, ${saldoFiado} AS credito
        FROM ventas v WHERE v.id = ?
      `).get(req.params.id)
      if (!venta) throw errorOperacion(404, 'Venta no encontrada')
      if (venta.estado !== 'completada' || venta.numero_factura || venta.documento_fiscal ||
          db.prepare('SELECT 1 FROM comprobantes_preimpresos WHERE venta_id = ?').get(venta.id))
        throw errorOperacion(409, 'La venta está anulada o ya tiene un comprobante registrado')
      const diaVenta = venta.creado_en?.slice(0, 10)
      if (!fechaValida(diaVenta) || fecha_emision < diaVenta)
        throw errorOperacion(409, 'Revisá la fecha del papel. Debe ser igual o posterior a la fecha registrada de la venta.')
      if (!venta.evidencia)
        throw errorOperacion(409, 'La condición de venta requiere conciliación de los medios de pago')
      const talonario = db.prepare('SELECT * FROM configuracion WHERE id = ? AND talonario_confirmado = 1').get(configuracion_id)
      if (!talonario) throw errorOperacion(404, 'Talonario no confirmado')
      if (fecha_emision < talonario.timbrado_inicio || fecha_emision > talonario.timbrado_vencimiento)
        throw errorOperacion(409, 'El timbrado no estaba vigente en la fecha de emisión')
      if (Number(numero) < talonario.factura_desde || Number(numero) > talonario.factura_hasta)
        throw errorOperacion(400, 'El número físico está fuera del rango impreso')
      const numero_factura = [talonario.establecimiento, talonario.punto_expedicion, String(numero).padStart(7, '0')].join('-')
      const registrados = numerosRegistrados(talonario)
      if (registrados.size >= talonario.factura_hasta - talonario.factura_desde + 1)
        throw errorOperacion(409, 'El talonario está agotado según los registros de ADAI')
      if (registrados.has(numero_factura)) throw errorOperacion(409, 'El número físico ya está registrado')
      const lineas = db.prepare('SELECT tasa_iva, subtotal FROM detalle_venta WHERE venta_id = ? ORDER BY id').all(venta.id)
      const documento = {
        numero_factura, fecha_emision, registrado_en: registrada, configuracion_id,
        timbrado: talonario.timbrado, ruc: talonario.ruc, razon_social: talonario.razon_social,
        direccion: talonario.direccion, establecimiento: talonario.establecimiento, punto_expedicion: talonario.punto_expedicion,
        timbrado_inicio: talonario.timbrado_inicio, timbrado_vencimiento: talonario.timbrado_vencimiento,
        factura_desde: talonario.factura_desde, factura_hasta: talonario.factura_hasta,
        condicion_venta: venta.credito > 0 ? 'credito' : 'contado', ...importes(venta, lineas)
      }
      db.prepare(`
        INSERT INTO comprobantes_preimpresos
          (venta_id, configuracion_id, usuario_id, ruc, timbrado, numero_factura, fecha_emision, registrado_en, datos)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(venta.id, configuracion_id, req.usuario.id, documento.ruc, documento.timbrado, numero_factura,
        fecha_emision, registrada, JSON.stringify(documento))
      return documento
    })
    res.status(201).json(resultado)
  } catch (err) {
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'No se pudo asociar el comprobante' })
  }
}

module.exports = { asociarComprobante }
