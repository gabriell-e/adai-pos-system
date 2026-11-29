const fs = require('node:fs')
const path = require('node:path')
const Database = require('better-sqlite3')

const adquirirInstancia = directorio => {
  const reserva = new Database(path.join(directorio, 'adai-instancia.sqlite'), { timeout: 0 })
  try {
    // La reserva vive en un archivo distinto de la base operativa. El SO
    // libera el bloqueo de SQLite incluso si el proceso termina abruptamente.
    reserva.exec('BEGIN EXCLUSIVE')
    const anterior = path.join(directorio, 'adai.lock')
    if (fs.existsSync(anterior)) {
      const { pid } = JSON.parse(fs.readFileSync(anterior, 'utf8'))
      if (Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid) {
        let vivo = true
        try { process.kill(pid, 0) } catch (err) {
          if (err.code === 'ESRCH') vivo = false
          else if (err.code !== 'EPERM') throw err
        }
        if (vivo) throw new Error('Hay una instancia anterior activa o un PID heredado reutilizado')
      }
    }
    return reserva
  } catch (err) {
    reserva.close()
    throw err
  }
}

module.exports = function instanciaUnica(directorio = path.join(__dirname, '..')) {
  let reserva
  try { reserva = adquirirInstancia(directorio) } catch (err) {
    console.error('ADAI POS YA ESTÁ CORRIENDO o el bloqueo requiere revisión:', err.message)
    process.exit(1)
  }
  process.once('exit', () => reserva.close())
  process.once('SIGINT', () => process.exit(0))
  process.once('SIGTERM', () => process.exit(0))
  return reserva
}

module.exports.adquirirInstancia = adquirirInstancia
