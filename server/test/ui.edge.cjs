const assert = require('node:assert/strict')
const { after, before, test } = require('node:test')
const { spawn } = require('node:child_process')
const { randomBytes, randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: esperar } = require('node:timers/promises')
const Database = require('better-sqlite3')
const bcrypt = require('bcryptjs')

const codigo = resolve(__dirname, '..')
const raiz = mkdtempSync(join(tmpdir(), 'adai-test-'))
const servidor = join(raiz, 'server')
const rutaDb = join(servidor, 'adai.db')
const secreto = randomBytes(32).toString('hex')
const password = 'Solo pruebas aisladas'
const entorno = {
  SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH,
  TEMP: raiz,
  TMP: raiz,
  NODE_PATH: join(codigo, 'node_modules'),
  NODE_ENV: 'production',
  TZ: 'America/Asuncion',
  ADAI_REGIMEN_DOCUMENTAL: 'preimpreso',
  JWT_SECRET: secreto,
  PORT: '0'
}

let hijo, db, base, admin
let logs = ''

function ejecutar(args, env = entorno, conIpc = false) {
  const proceso = spawn(process.execPath, args, {
    cwd: servidor,
    env,
    stdio: ['ignore', 'pipe', 'pipe', ...(conIpc ? ['ipc'] : [])]
  })
  proceso.stdout.on('data', data => { logs += data })
  proceso.stderr.on('data', data => { logs += data })
  return proceso
}

async function api(ruta, { token = admin, method = 'GET', body, status = 200 } = {}) {
  const respuesta = await fetch(base + '/api' + ruta, {
    method,
    headers: {
      'Idempotency-Key': randomUUID(),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000)
  })
  if (respuesta.status !== status) assert.equal(respuesta.status, status, await respuesta.text())
  return respuesta.json()
}

before(async () => {
  mkdirSync(servidor)
  for (const nombre of ['controllers', 'routes', 'middlewares', 'migrations', 'services', 'utils', 'db.js', 'index.js']) {
    cpSync(join(codigo, nombre), join(servidor, nombre), { recursive: true })
  }
  const build = resolve(codigo, '../client/dist')
  if (existsSync(build)) cpSync(build, join(raiz, 'client', 'dist'), { recursive: true })
  for (const nombre of ['adai.db', 'adai.db-wal', 'adai.db-shm', '.env', 'backups', 'adai.lock']) {
    assert.equal(existsSync(join(servidor, nombre)), false)
  }

  writeFileSync(join(servidor, 'arranque.cjs'), `
    const express = require('express')
    const nodemailer = require('nodemailer')
    nodemailer.createTransport = () => { throw new Error('SMTP bloqueado en pruebas') }
    const listen = express.application.listen
    express.application.listen = function (_puerto, callback) {
      const http = listen.call(this, 0, '127.0.0.1', () => {
        callback()
        process.send(http.address().port)
      })
      process.on('message', () => http.close(() => process.exit(0)))
      return http
    }
    require('./index')
  `)
  hijo = ejecutar(['arranque.cjs'], entorno, true)
  const [port] = await Promise.race([
    once(hijo, 'message'),
    once(hijo, 'exit').then(() => { throw new Error(logs) }),
    esperar(5000, null, { ref: false }).then(() => { throw new Error(logs || 'Tiempo de arranque agotado') })
  ])
  base = 'http://127.0.0.1:' + port

  db = new Database(rutaDb, { fileMustExist: true })
  db.pragma('foreign_keys = ON')
  const crearUsuario = db.prepare('INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES (?, ?, ?, ?)')
  const hash = bcrypt.hashSync(password, 4)
  crearUsuario.run('Administración', 'admin@example.test', hash, 'admin')
  const login = email => api('/usuarios/login', { token: null, method: 'POST', body: { email, password } })
  admin = (await login('admin@example.test')).token
})

after(async () => {
  if (db?.open) db.close()
  if (hijo && hijo.exitCode === null && hijo.signalCode === null) {
    const terminado = once(hijo, 'exit')
    if (hijo.connected) hijo.send('cerrar')
    const salida = await Promise.race([terminado, esperar(3000, false, { ref: false })])
    if (salida === false) {
      hijo.kill()
      await terminado
    }
  }
  // Edge puede liberar su perfil temporal unos instantes después del proceso principal.
  assert.equal(resolve(raiz, '..'), resolve(tmpdir()))
  const { rm } = require('node:fs/promises')
  await rm(raiz, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 })
})


test('Edge: reposición, asociación de factura física y cobro de fiado en móvil', { timeout: 30000 }, async () => {
  const edge = process.env.ADAI_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  const perfil = join(raiz, 'edge')
  const navegador = spawn(edge, [
    '--headless=new', '--disable-gpu', '--disable-background-networking', '--no-proxy-server',
    '--disable-extensions', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0',
    '--user-data-dir=' + perfil, 'about:blank'
  ], { stdio: 'ignore', windowsHide: true })
  const fin = once(navegador, 'exit')
  const { readFileSync } = require('node:fs')
  const esperarCondicion = async (fn, mensaje) => {
    const fin = Date.now() + 8000
    while (Date.now() < fin) {
      const valor = await fn()
      if (valor) return valor
      await esperar(100)
    }
    throw Error(mensaje)
  }
  let control
  try {
    const debug = await esperarCondicion(() => {
      try { return readFileSync(join(perfil, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/) }
      catch { return false }
    }, 'No respondió Edge headless')
    control = new WebSocket('ws://127.0.0.1:' + debug[0] + debug[1])
    await new Promise((resolve, reject) => {
      control.addEventListener('open', resolve, { once: true })
      control.addEventListener('error', reject, { once: true })
    })
    let id = 0
    const pendientes = new Map()
    const excepciones = []
    control.addEventListener('message', e => {
      const m = JSON.parse(e.data)
      if (m.method === 'Runtime.exceptionThrown') {
        excepciones.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
        excepciones.push(m.params.args.map(a => a.value || a.description).join(' '))
      const p = pendientes.get(m.id)
      if (!p) return
      pendientes.delete(m.id)
      if (m.error) p.reject(Error(m.error.message))
      else p.resolve(m.result)
    })
    const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      pendientes.set(++id, { resolve, reject })
      control.send(JSON.stringify({ id, method, params, sessionId }))
    })
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
    const pagina = (m, p) => cdp(m, p, sessionId)
    const evaluar = async expression => {
      const r = await pagina('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception.description)
      return r.result.value
    }
    const navegar = url => pagina('Page.navigate', { url: base + url })
    const ver = texto => esperarCondicion(() => evaluar(`document.body?.innerText.includes(${JSON.stringify(texto)})`), 'No apareció ' + texto).catch(async err => { console.log('Diagnóstico Edge', await evaluar('({url: location.href, body: document.body?.innerText.slice(0,300)})'), excepciones); throw err })
    const formulario = async (email, clave) => {
      await evaluar(`(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        for (const [selector, valor] of [['#login-email', ${JSON.stringify(email)}], ['#login-password', ${JSON.stringify(clave)}]]) {
          const el = document.querySelector(selector)
          set.call(el, valor)
          el.dispatchEvent(new Event('input', { bubbles: true }))
        }
        document.querySelector('button[type=submit]').click()
      })()`)
    }
    const click = (texto, zona = 'body') => esperarCondicion(() => evaluar(`(() => {
      const botones = document.querySelector(${JSON.stringify(zona)})?.querySelectorAll('button') ?? []
      const boton = Array.from(botones).find(b => b.innerText.includes(${JSON.stringify(texto)}) && !b.disabled)
      if (!boton) return false
      boton.click()
      return true
    })()`), 'No apareció el botón ' + texto)
    const escribir = (selector, valor) => esperarCondicion(() => evaluar(`(() => {
      const campo = document.querySelector(${JSON.stringify(selector)})
      if (!campo || campo.disabled) return false
      const tipo = campo instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement
      Object.getOwnPropertyDescriptor(tipo.prototype, 'value').set.call(campo, ${JSON.stringify(valor)})
      campo.dispatchEvent(new Event(tipo === HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
      return true
    })()`), 'No apareció ' + selector)

    await pagina('Runtime.enable')
    await pagina('Page.enable')
    await pagina('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false })
    await navegar('/ventas/nueva')
    await ver('Sistema de facturación')
    await formulario('admin@example.test', password)
    await ver('Cobrado hoy por medio')

    const producto = await api('/productos', { method: 'POST', status: 201,
      body: { nombre: 'Jabón de navegador', precio_venta: 1000, precio_compra: 300, stock: 3 } })
    const pack = await api('/productos/' + producto.id + '/presentaciones', {
      method: 'POST', status: 201, body: { nombre: 'Paquete de seis', unidades_por_paquete: 6, precio_venta: 5500 }
    })
    const cliente = await api('/clientes', { method: 'POST', status: 201, body: { nombre: 'Cliente de navegador' } })
    await api('/clientes', { method: 'POST', status: 201, body: { nombre: 'Otro nombre' } })
    const clienteFicticio = db.prepare('INSERT INTO clientes (nombre) VALUES (?)')
    for (let i = 1; i <= 35; i++) clienteFicticio.run('Cliente de navegador ' + String(i).padStart(2, '0'))
    const caja = await api('/caja/abrir', { method: 'POST', status: 201, body: { monto_inicial: 1000 } })
    await navegar('/ventas/nueva')
    await ver('Nueva Venta')
    await escribir('input[placeholder*="código de barras"]', 'JABON')
    await click('Elegir presentación')
    await click('Unidad', '.fixed')
    await escribir('input[placeholder*="código de barras"]', 'JABON')
    await click('Elegir presentación')
    await click('Paquete de seis')
    await escribir('input[aria-label*="Paquete de seis"]', '2')
    await escribir('#venta-descuento', '100')
    await click('Reponer Jabón')
    await ver('Observación (opcional)')
    await escribir('dialog select:has(option[value="ajuste"])', 'ajuste')
    assert.equal(await evaluar("document.querySelector('dialog input[maxlength]').required"), true)
    await escribir('dialog select:has(option[value="ajuste"])', 'existente')
    await escribir('dialog fieldset > div select', String(pack.id))
    await escribir('dialog fieldset > div input', '2')
    await click('Confirmar ingreso', 'dialog')
    await ver('El carrito se mantuvo')
    assert.equal(await evaluar("document.querySelector('input[aria-label*=Paquete]').value"), '2')
    assert.equal(await evaluar("document.querySelector('#venta-descuento').value"), '100')
    assert.equal(await evaluar("document.querySelector('input[aria-label$=Unidad]').value"), '1')
    assert.equal(db.prepare('SELECT stock FROM productos WHERE id = ?').pluck().get(producto.id), 15)
    await click('Confirmar ·')
    await esperarCondicion(() => evaluar("location.pathname.startsWith('/ventas/') && !location.pathname.endsWith('/nueva')"), 'No abrió el detalle')
    assert.equal(db.prepare('SELECT stock FROM productos WHERE id = ?').pluck().get(producto.id), 2)
    assert.equal(db.prepare('SELECT total FROM ventas').pluck().get(), 11900)

    await ver('Sin factura física asociada.')
    await api('/configuracion', { method: 'POST', status: 201, body: {
      razon_social: 'Comercio sintético', ruc: '12345-6', timbrado: '76543210',
      establecimiento: '002', punto_expedicion: '003', factura_desde: 42, factura_hasta: 45,
      timbrado_inicio: '2000-01-01', timbrado_vencimiento: '2099-12-31'
    } })
    const [talonario] = await api('/configuracion/talonarios')
    const movimientosAntes = db.prepare('SELECT COUNT(*) FROM movimientos_caja').pluck().get()
    await click('Asociar factura física')
    await escribir('dialog select', String(talonario.id))
    await escribir('dialog input[inputmode="numeric"]', '44')
    await ver('002-003-0000044')
    const fechaVenta = db.prepare('SELECT substr(creado_en, 1, 10) FROM ventas').pluck().get()
    assert.equal(await evaluar("document.querySelector('dialog input[type=date]').min"), fechaVenta)
    await escribir('dialog input[type=date]', '2000-01-01')
    await ver('La fecha debe estar dentro de la vigencia')
    assert.equal(await evaluar("document.querySelector('dialog input[type=checkbox]').disabled"), true)
    await escribir('dialog input[type=date]', fechaVenta)
    assert.equal(await evaluar("document.querySelector('dialog button:not([type])').disabled"), true)
    await evaluar("document.querySelector('dialog input[type=checkbox]').click()")
    await click('Confirmar asociación', 'dialog')
    await esperarCondicion(() => evaluar("!document.querySelector('dialog')"), 'No se cerró el formulario')
    await ver('002-003-0000044')
    await ver('Timbrado 76543210')
    assert.equal(db.prepare('SELECT stock FROM productos WHERE id = ?').pluck().get(producto.id), 2)
    assert.equal(db.prepare('SELECT COUNT(*) FROM ventas').pluck().get(), 1)
    assert.equal(db.prepare('SELECT COUNT(*) FROM movimientos_caja').pluck().get(), movimientosAntes)
    await navegar('/ventas')
    await ver('002-003-0000044')
    await navegar('/configuracion')
    await ver('Historial de talonarios')
    await ver('0000042 a 0000045')

    for (let i = 0; i < 2; i++) await api('/ventas', { method: 'POST', status: 201, body: {
      tipo_pago: 'fiado', cliente_id: cliente.id, items: [{ producto_id: producto.id, precio_unitario: 1000, cantidad: 1 }]
    } })
    await pagina('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    await navegar('/clientes')
    await ver('Cliente de navegador')
    await escribir('input[placeholder*="RUC/CI"]', 'Cliente de navegador')
    assert.equal(await evaluar("document.body.innerText.includes('Otro nombre')"), false)
    const scroll = await evaluar("(() => { const zona = document.querySelector('main'); zona.scrollTop = 440; return zona.scrollTop })()")
    assert.equal(scroll, 440)
    await click('Cobrar')
    await ver('Monto a cobrar')
    assert.equal(await evaluar("document.querySelector('dialog').getBoundingClientRect().width <= visualViewport.width"), true)
    await escribir('dialog input[type="number"]', '3000')
    assert.equal(await evaluar("Array.from(document.querySelector('dialog').querySelectorAll('button')).find(b => b.innerText === 'Confirmar cobro').disabled"), true)
    await escribir('dialog input[type="number"]', '500')
    await evaluar("document.querySelector('dialog details summary').click()")
    await ver('Jabón de navegador')
    assert.equal(await evaluar("document.querySelector('dialog input[type=number]').value"), '500')
    await ver('Gs. 1.500')
    await click('Confirmar cobro', 'dialog')
    await ver('Cobro registrado por Gs. 500')
    await ver('Monto a cobrar')
    await click('Cobrar la totalidad', 'dialog')
    await click('Confirmar cobro', 'dialog')
    await ver('Cobro registrado por Gs. 1.500')
    await click('Cerrar', 'dialog')
    assert.equal(await evaluar("document.querySelector('input[placeholder*=RUC]').value"), 'Cliente de navegador')
    assert.equal(await evaluar("document.querySelector('main').scrollTop"), scroll)
    assert.equal(await evaluar("document.body.innerText.includes('Otro nombre')"), false)
    assert.equal((await api('/clientes/' + cliente.id)).deuda_total, 0)

    const articulo = await api('/productos', { method: 'POST', status: 201,
      body: { nombre: 'Artículo para escanear', precio_venta: 1000, precio_compra: 200, stock: 8 } })
    const cajaEscaneable = await api(`/productos/${articulo.id}/presentaciones`, {
      method: 'POST', status: 201, body: { nombre: 'Caja de tres', unidades_por_paquete: 3, precio_venta: 2700 }
    })
    const buscador = 'input[placeholder*="código de barras"]'
    const enter = async () => {
      const tecla = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
      await pagina('Input.dispatchKeyEvent', { ...tecla, type: 'keyDown', text: '\r' })
      await pagina('Input.dispatchKeyEvent', { ...tecla, type: 'keyUp' })
    }
    const escanear = async codigo => {
      await esperarCondicion(() => evaluar(`document.activeElement.matches(${JSON.stringify(buscador)})`),
        'El foco no volvió al buscador')
      await pagina('Input.insertText', { text: codigo })
      await enter()
    }
    const cantidad = nombre => evaluar(`document.querySelector(${JSON.stringify('input[aria-label$="' + nombre + '"]')})?.value`)
    await navegar('/ventas/nueva')
    await ver('Nueva Venta')
    await escribir(buscador, 'Artículo para escanear')
    await click('Asignar código')
    await escribir('dialog input', '0008123')
    await evaluar("document.querySelector('dialog input').focus()")
    await enter()
    await ver('Asignar código a')
    assert.equal(await evaluar("document.querySelector('dialog select').value"), 'producto')
    await click('Guardar código', 'dialog')
    await ver('Código 0008123 guardado')
    assert.equal(await cantidad('Unidad'), undefined)
    const hid = codigo => evaluar(`(() => {
      document.activeElement.blur()
      for (const key of ${JSON.stringify([...codigo, 'Enter'])})
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    })()`)
    await evaluar('document.activeElement.blur()')
    await hid('0008123')
    await hid('0008123')
    assert.equal(await cantidad('Unidad'), '2')

    await hid('NUEVO-008')
    await ver('Asociar código desconocido')
    await click('Crear producto', 'dialog')
    await ver('Nuevo producto')
    assert.equal(await evaluar("document.querySelector('[role=dialog] form input:nth-of-type(1)').value"), '')
    assert.equal(await evaluar("document.querySelectorAll('[role=dialog] form input')[1].value"), 'NUEVO-008')
    await escribir('[role=dialog] form input:nth-of-type(1)', 'Envase de navegador')
    await escribir('[role=dialog] form input[inputmode=decimal]', '0')
    await evaluar("document.querySelector('[role=dialog] input[type=checkbox]').click()")
    await evaluar("document.querySelectorAll('[role=dialog] input[inputmode=decimal]')[1].focus()")
    await pagina('Input.insertText', { text: '500' })
    if (process.env.ADAI_CAPTURA_GESTION) {
      const captura = await pagina('Page.captureScreenshot', { format: 'png' })
      writeFileSync(process.env.ADAI_CAPTURA_GESTION, Buffer.from(captura.data, 'base64'))
    }
    await click('Crear producto', '[role=dialog]')
    await esperarCondicion(() => evaluar("!document.querySelector('[role=dialog]')"), 'No volvió al carrito')
    assert.equal(await cantidad('Unidad'), '2')
    const elegirGestion = async accion => {
      await hid('CAJA-ENVASE')
      await ver('Asociar código desconocido')
      await escribir('dialog input', 'Envase de navegador')
      await click('Envase de navegador', 'dialog')
      await click(accion, 'dialog')
    }
    await elegirGestion('Editar producto')
    await ver('Editar producto')
    await click('Guardar cambios', '[role=dialog]')
    await esperarCondicion(() => evaluar("!document.querySelector('[role=dialog]')"), 'No volvió al carrito después de editar')
    await elegirGestion('Gestionar presentaciones')
    assert.equal(await evaluar("Array.from(document.querySelectorAll('[role=dialog] form input')).some(i => i.value === 'CAJA-ENVASE')"), true)
    await escribir('[role=dialog] form input', 'Pack de envases')
    await click('Agregar presentación', '[role=dialog]')
    await esperarCondicion(() => evaluar("!document.querySelector('[role=dialog]')"), 'No volvió al carrito después de guardar la presentación')
    assert.equal(db.prepare("SELECT nombre FROM presentaciones_producto WHERE codigo_barras = 'CAJA-ENVASE'").pluck().get(), 'Pack de envases')
    assert.equal(await cantidad('Unidad'), '2')
    await evaluar(`document.querySelector(${JSON.stringify(buscador)}).focus()`)
    await escanear('PACK-008')
    await ver('Asociar código desconocido')
    await click('Cancelar', 'dialog')
    assert.equal(await cantidad('Unidad'), '2')
    await escanear('PACK-008')
    await escribir('dialog input', 'Artículo para escanear')
    await click('Artículo para escanear', 'dialog')
    await escribir('dialog select', String(cajaEscaneable.id))
    await click('Guardar código', 'dialog')
    await ver('Código PACK-008 guardado')
    assert.equal(await cantidad('Caja de tres'), '1')
    await escanear('PACK-008')
    await escanear('PACK-008')
    await ver('Stock insuficiente para Artículo para escanear')
    assert.equal(await cantidad('Caja de tres'), '2')
    assert.equal(await cantidad('Unidad'), '2')
    const ventasAntes = db.prepare('SELECT COUNT(*) FROM ventas').pluck().get()
    await evaluar("Array.from(document.querySelectorAll('button')).find(b => b.innerText.startsWith('Confirmar ·')).focus()")
    await enter()
    assert.equal(await evaluar('location.pathname'), '/ventas/nueva')
    assert.equal(db.prepare('SELECT COUNT(*) FROM ventas').pluck().get(), ventasAntes)
    assert.equal(db.prepare('SELECT stock FROM productos WHERE id = ?').pluck().get(articulo.id), 8)
    await click('Confirmar ·')
    await esperarCondicion(() => evaluar("location.pathname.startsWith('/ventas/') && !location.pathname.endsWith('/nueva')"),
      'No abrió el detalle de la venta escaneada')
    assert.equal(db.prepare('SELECT COUNT(*) FROM ventas').pluck().get(), ventasAntes + 1)
    assert.equal(db.prepare('SELECT total FROM ventas ORDER BY id DESC LIMIT 1').pluck().get(), 7400)
    assert.equal(db.prepare('SELECT stock FROM productos WHERE id = ?').pluck().get(articulo.id), 0)
    db.prepare('INSERT INTO consumo_propio (producto_id,cantidad,caja_id) VALUES (?,1,?)').run(producto.id, caja.id)
    await pagina('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false })
    await navegar('/')
    await ver('Resultado de hoy')
    await ver('Tras gastos y consumo')
    await ver('Ganancia')
    assert.equal(await evaluar("Array.from(document.querySelectorAll('p')).find(x=>x.textContent==='Resultado de hoy').parentElement.querySelector('.border-t span').textContent"), 'Ganancia')
    assert.equal(await evaluar("document.body.innerText.includes('Período incompleto')"), false)
    assert.equal(await evaluar("Array.from(document.querySelectorAll('p')).find(x=>x.textContent==='Consumo propio').nextElementSibling.textContent"), 'Gs. 300')
    assert.match(await evaluar("Array.from(document.querySelectorAll('p')).find(x=>x.textContent==='Tras gastos y consumo').nextElementSibling.textContent"), /^Gs\. \d{1,3}\.\d{3}$/)
    await evaluar("Array.from(document.querySelectorAll('summary')).find(x=>x.textContent==='Ver detalles').click()")
    await ver('Período incompleto')
    await ver('Consumos con costo indeterminado')
    if (process.env.ADAI_CAPTURA_DASHBOARD) {
      const captura = await pagina('Page.captureScreenshot', { format: 'png' })
      writeFileSync(process.env.ADAI_CAPTURA_DASHBOARD, Buffer.from(captura.data, 'base64'))
    }
    await api(`/caja/${caja.id}/cerrar`, { method: 'PATCH', body: { monto_final: 1000 } })
    await navegar('/caja')
    await esperarCondicion(() => evaluar("document.querySelector('tbody tr.cursor-pointer') !== null"), 'No apareció el cierre en el historial')
    await evaluar("document.querySelector('tbody tr.cursor-pointer').click()")
    await ver('Detalle de caja')
    await ver('Ver detalles')
    assert.equal(await evaluar("document.body.innerText.includes('Faltan costos históricos')"), false)
    await evaluar("document.querySelector('details summary').click()")
    await ver('Faltan costos históricos')
    if (process.env.ADAI_CAPTURA_CAJA) {
      const captura = await pagina('Page.captureScreenshot', { format: 'png' })
      writeFileSync(process.env.ADAI_CAPTURA_CAJA, Buffer.from(captura.data, 'base64'))
    }
    assert.deepEqual(excepciones, [])
    await cdp('Browser.close')
  } finally {
    control?.close()
    if (navegador.exitCode === null && navegador.signalCode === null) navegador.kill()
    await fin
  }
})
