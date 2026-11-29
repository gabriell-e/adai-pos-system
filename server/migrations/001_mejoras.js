require('../utils/instancia.unica')()
const { db, init } = require('../db')

try {
  init()
  console.log('Migración 001 aplicada')
} finally {
  db.close()
}
