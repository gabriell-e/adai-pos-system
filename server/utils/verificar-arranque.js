const { setTimeout: esperar } = require('node:timers/promises')
require('dotenv').config()

async function verificar() {
  const puerto = Number(process.env.PORT)
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535)
    throw new Error('Configurá un PORT válido en server/.env.')

  const url = `http://127.0.0.1:${puerto}`
  for (let intento = 0; intento < 12; intento++) {
    const respuesta = await fetch(`${url}/api/ping`, { signal: AbortSignal.timeout(500) })
      .catch(() => null)
    if (respuesta?.ok) {
      const datos = await respuesta.json().catch(() => null)
      if (typeof datos?.mensaje === 'string' && datos.mensaje.startsWith('Adai POS funcionando')) {
        console.log(`Servidor ADAI disponible en ${url}`)
        return
      }
    }
    await esperar(400)
  }
  throw new Error('El servidor ADAI no respondió dentro del plazo de espera.')
}

verificar().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
