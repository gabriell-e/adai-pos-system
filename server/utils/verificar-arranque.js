const { setTimeout: esperar } = require('node:timers/promises')
const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const { realpathSync } = require('node:fs')
const path = require('node:path')
const servidor = realpathSync(path.join(__dirname, '..'))
const instalacion = createHash('sha256').update(process.platform === 'win32' ? servidor.toLowerCase() : servidor).digest('hex')

async function responde(url, mismaInstalacion) {
  const respuesta = await fetch(`${url}/api/ping`, { signal: AbortSignal.timeout(500), redirect: 'error' })
    .catch(() => null)
  const datos = respuesta?.ok ? await respuesta.json().catch(() => null) : null
  return typeof datos?.mensaje === 'string' && datos.mensaje.startsWith('Adai POS funcionando') &&
    (!mismaInstalacion || datos.instalacion === instalacion)
}

async function verificar(url, mismaInstalacion = false) {
  for (let intento = 0; intento < 12; intento++) {
    if (await responde(url, mismaInstalacion)) return
    await esperar(400)
  }
  throw new Error('El servidor ADAI no respondió dentro del plazo de espera.')
}

function abrirNavegador(url) {
  const navegador = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
    windowsHide: true, stdio: 'ignore', detached: true
  })
  const aviso = () => console.error(`No se pudo abrir el navegador. Abrí ${url} manualmente.`)
  navegador.once('error', aviso)
  navegador.once('exit', codigo => { if (codigo !== 0) aviso() })
  return new Promise(resolve => navegador.once('close', resolve))
}

async function iniciar(url) {
  if (await responde(url, true)) {
    console.log(`Reutilizando la instancia de ADAI en ${url}`)
    await abrirNavegador(url)
    return
  }

  // Ambos procesos comparten la consola. El servidor recibe Ctrl+C y libera su reserva.
  const esperarServidor = () => {}
  process.on('SIGINT', esperarServidor)
  const hijo = spawn(process.execPath, [path.join(servidor, 'index.js')], { cwd: servidor, stdio: 'inherit' })
  const salida = new Promise(resolve => {
    hijo.once('error', err => console.error('No se pudo iniciar ADAI:', err.message))
    hijo.once('close', codigo => resolve(codigo ?? 1))
  })
  try {
    await verificar(url, true)
    const reutilizado = hijo.exitCode != null
    console.log(`Servidor ADAI disponible en ${url}`)
    await abrirNavegador(url)
    // Si otro lanzamiento ganó la reserva, la instancia lista se puede reutilizar.
    process.exitCode = reutilizado ? 0 : await salida
  } catch (err) {
    console.error(err.message)
    if (hijo.exitCode === null && hijo.pid)
      console.error(`El servidor sigue iniciando. Si queda listo, abrí ${url} manualmente. Ctrl+C lo detiene.`)
    await salida
    process.exitCode = 1
  } finally {
    process.off('SIGINT', esperarServidor)
  }
}

async function main() {
  require('dotenv').config({ path: path.join(servidor, '.env') })
  const puerto = Number(process.env.PORT)
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535)
    throw new Error('Configurá un PORT válido en server/.env.')
  const url = `http://127.0.0.1:${puerto}`
  if (process.argv.includes('--iniciar')) return iniciar(url)
  await verificar(url)
  console.log(`Servidor ADAI disponible en ${url}`)
}

module.exports = { instalacion }

if (require.main === module) main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
