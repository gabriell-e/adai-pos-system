const path = require('node:path')
const Database = require('better-sqlite3')

const reservarMantenimiento = (directorio, exclusivo = false) => {
  const conexion = new Database(path.join(directorio, 'adai-mantenimiento.sqlite'), { timeout: 0 })
  try {
    conexion.exec(exclusivo ? 'BEGIN EXCLUSIVE' : 'BEGIN')
    conexion.prepare('SELECT COUNT(*) FROM sqlite_master').get()
    return conexion
  } catch (err) {
    conexion.close()
    throw err
  }
}

module.exports = reservarMantenimiento
