require('dotenv').config()

const secreto = process.env.JWT_SECRET?.trim()
if (!secreto || ['tu_secreto_aqui', 'cambiar_por_clave_segura', 'adai_secret_dev'].includes(secreto)) {
  console.error('Configurá JWT_SECRET con un valor privado antes de iniciar ADAI.')
  process.exit(1)
}

const fs = require('node:fs')
const path = require('node:path')
const rutaActualizacion = path.join(__dirname, 'recuperacion-actualizacion', 'activa.json')
const actualizar = fs.existsSync(rutaActualizacion) ? JSON.parse(fs.readFileSync(rutaActualizacion, 'utf8')) : null
const tokenActualizacion = process.env.ADAI_ACTUALIZACION_TOKEN
const pruebaActualizacion = actualizar && actualizar.token === tokenActualizacion && process.connected
if ((actualizar || tokenActualizacion) && !pruebaActualizacion) {
  console.error('Hay una actualizacion pendiente. Consultá el diario del actualizador.')
  process.exit(1)
}

if (pruebaActualizacion) process.once('disconnect', () => {
  if (fs.existsSync(rutaActualizacion)) process.exit(0)
})

// Tiene que ir antes de cualquier require que toque la base:
// si ya hay otro servidor corriendo, se frena acá y no se daña nada.
require('./utils/instancia.unica')()
if (!pruebaActualizacion && fs.existsSync(rutaActualizacion)) {
  console.error('Hay una actualizacion pendiente. Consultá el diario del actualizador.')
  process.exit(1)
}

const express = require('express')
const { instalacion } = require('./utils/verificar-arranque')
const recuperacion = require('./utils/recuperacion')
const rutaDb = path.join(__dirname, 'adai.db')
if (require('node:fs').existsSync(recuperacion.carpetaActiva(rutaDb))) {
  const mantenimiento = require('./utils/exclusion-mantenimiento')(__dirname, true)
  try { recuperacion.recuperarPendiente(rutaDb) } finally { mantenimiento.close() }
}
const cors    = require('cors')
const { init } = require('./db')

const app = express()
const PORT = process.env.PORT

app.use(cors())
app.use(express.json())
const backupService = require('./services/backup.service')
app.use('/api', (req, res, next) => {
  if (fs.existsSync(rutaActualizacion)) {
    if (pruebaActualizacion && req.method === 'GET' && req.path === '/ping' &&
        req.get('X-ADAI-Verificacion') === actualizar.token) return res.json({ candidato: actualizar.candidato })
    return res.status(503).json({ error: 'Actualización en curso' })
  }
  if (backupService.enRestauracion()) return res.status(503).json({ error: 'Restauración en curso. Esperá el reinicio.' })
  next()
})

// Inicializar BD
init()

// Rutas API
app.use('/api/usuarios',      require('./routes/usuarios.routes'))
app.use('/api/configuracion', require('./routes/configuracion.routes'))
app.use('/api/categorias',    require('./routes/categorias.routes'))
app.use('/api/productos',     require('./routes/productos.routes'))
app.use('/api/productos/:productoId/presentaciones', require('./routes/presentaciones.routes'))
app.use('/api/clientes',      require('./routes/clientes.routes'))
app.use('/api/proveedores',   require('./routes/proveedores.routes'))
app.use('/api/ventas',        require('./routes/ventas.routes'))
app.use('/api/compras', require('./routes/compras.routes'))
app.use('/api/caja', require('./routes/caja.routes'))
app.use('/api/consumo', require('./routes/consumo.routes'))
app.use('/api/dashboard', require('./routes/dashboard.routes'))
app.use('/api/reportes',   require('./routes/reportes.routes'))
app.use('/api/respaldos',  require('./routes/respaldos.routes'))
app.use('/api/gastos',     require('./routes/gastos.routes'))

app.get('/api/ping', (req, res) => {
  res.json({ 
    mensaje: 'Adai POS funcionando ✅',
    instalacion,
    hora_servidor: new Date().toLocaleString('es-PY', { timeZone: 'America/Asuncion' })
  })
})

// Servir frontend compilado
//
// El index.html NUNCA se cachea: es el archivo que apunta a los bundles, y si
// el navegador guarda una copia vieja, sigue pidiendo los bundles anteriores.
// Como los nombres llevan un hash, esos archivos ya no existen y el navegador
// los saca de su propia caché: resultado, una interfaz vieja sin explicación.
//
// En cambio, los bundles y el CSS sí llevan hash en el nombre, así que si el
// nombre es nuevo el contenido es nuevo: se cachean para siempre.
const distDir = path.join(__dirname, '..', 'client', 'dist')

app.use(express.static(distDir, {
  index: false,
  setHeaders: (res, filePath) => {
    if (/[.-][0-9A-Za-z_-]{8,}\.(js|css|woff2?|svg|png|jpg|webp)$/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    } else {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
    }
  }
}))

// Cualquier ruta que no sea API devuelve el index.html (para que funcione el
// router del lado del cliente). Siempre sin caché, por lo mismo de arriba.
app.use((req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) || /^\/(?:api|assets)(?:\/|$)/i.test(req.path)) return next()
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
  res.sendFile(path.join(distDir, 'index.html'))
})

// Respaldos automáticos

const alIniciar = () => {
  console.log(`🚀 Adai POS corriendo en http://localhost:${PORT}`)
  console.log(`🕐 Timezone: ${process.env.TZ}`)

  // Aviso de desarrollo: el 3001 no lee el código fuente, sirve client/dist.
  // Sin esto se prueba una versión vieja sin darse cuenta.
  if (process.env.NODE_ENV !== 'production') {
    console.log('')
    console.log('ℹ️  MODO DESARROLLO: este puerto sirve client/dist, no tu código fuente.')
    console.log('   Para ver los cambios del cliente:')
    console.log('     - abrí el 5173 (Vite, se actualiza solo), o')
    console.log('     - dejá "npm run build:watch" corriendo en client, o')
    console.log('     - corré "npm run build" en client antes de probar acá.')
    console.log('')
  }

  const iniciarRespaldos = () => {
    backupService.iniciarProgramacion()
    // Primer respaldo al arrancar, para que nunca exista un día sin red
    backupService.crear({ automatico: true })
      .then(r => {
        const ret = backupService.aplicarRetencion()
        console.log(`💾 Respaldo inicial creado: ${r.archivo} (${(r.tamano / 1024).toFixed(0)} KB)`)
        if (ret.borrados) console.log(`🗑️  ${ret.borrados} respaldos antiguos eliminados`)
      })
      .catch(err => console.error('⚠️  No se pudo crear el respaldo inicial:', err.message))
  }
  if (pruebaActualizacion) {
    const esperarConfirmacion = setInterval(() => {
      if (fs.existsSync(rutaActualizacion)) return
      clearInterval(esperarConfirmacion)
      iniciarRespaldos()
    }, 500)
  } else iniciarRespaldos()
}
if (pruebaActualizacion && process.env.ADAI_ACTUALIZACION_BIND)
  app.listen(PORT, process.env.ADAI_ACTUALIZACION_BIND, alIniciar)
else app.listen(PORT, alIniciar)
