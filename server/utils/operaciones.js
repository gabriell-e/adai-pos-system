const { createHash } = require('node:crypto')
const { db } = require('../db')

const errorOperacion = (status, mensaje) => Object.assign(new Error(mensaje), { status })

const canon = valor => {
  if (Array.isArray(valor)) return '[' + valor.map(canon).join(',') + ']'
  if (valor && typeof valor === 'object') {
    return '{' + Object.keys(valor).sort().map(k => JSON.stringify(k) + ':' + canon(valor[k])).join(',') + '}'
  }
  return JSON.stringify(valor)
}

const ejecutarOperacion = (req, operacion, ejecutar, autorizar = () => {}) => {
  const clave = req.get('Idempotency-Key')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clave ?? ''))
    throw errorOperacion(400, 'Se requiere una clave Idempotency-Key UUID v4')
  const huella = createHash('sha256').update(canon([req.params, req.body ?? {}])).digest('hex')
  const ambito = [req.usuario.id, operacion, clave.toLowerCase()]
  return db.transaction(() => {
    autorizar()
    const previo = db.prepare('SELECT huella, resultado FROM operaciones_idempotentes WHERE usuario_id = ? AND operacion = ? AND clave = ?').get(...ambito)
    if (previo) {
      if (previo.huella !== huella) throw errorOperacion(409, 'La clave ya corresponde a una operación distinta')
      return JSON.parse(previo.resultado)
    }
    const resultado = ejecutar()
    db.prepare('INSERT INTO operaciones_idempotentes VALUES (?, ?, ?, ?, ?)').run(...ambito, huella, JSON.stringify(resultado))
    return resultado
  }).immediate()
}

module.exports = { ejecutarOperacion, errorOperacion }
