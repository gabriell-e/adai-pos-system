const jwt = require('jsonwebtoken')
const { tienePermiso, permisos } = require('../utils/permisos')
const { db } = require('../db')

const verificarToken = (req, res, next) => {
  const token = /^Bearer (\S+)$/i.exec(req.get('Authorization') || '')?.[1]
  if (!token) return res.status(401).json({ error: 'Token requerido' })

  let sesion
  try {
    sesion = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    return res.status(401).json({ error: 'Token inválido o expirado' })
  }

  if (!Number.isSafeInteger(sesion?.id))
    return res.status(401).json({ error: 'Token inválido' })
  const usuario = db.prepare(
    'SELECT u.id, u.nombre, u.rol FROM usuarios u JOIN identidad_sesion s ON s.id = 1 WHERE u.id = ? AND u.activo = 1 AND s.epoca = ?'
  ).get(sesion.id, typeof sesion.epoca === 'string' ? sesion.epoca : null)
  if (!usuario)
    return res.status(401).json({ error: 'Sesión no disponible' })

  req.usuario = { ...usuario, permisos: permisos(usuario) }
  next()
}

const permitir = permiso => (req, res, next) => {
  if (!tienePermiso(req.usuario, permiso))
    return res.status(403).json({ error: 'No tenés permiso para esta operación' })
  next()
}

const soloAdmin = permitir('administrar')

module.exports = { verificarToken, permitir, soloAdmin }
