const assert = require('node:assert/strict')
const { after, before, test } = require('node:test')
const { spawn } = require('node:child_process')
const { randomBytes, randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: esperar } = require('node:timers/promises')
const Database = require('better-sqlite3')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const XLSX = require('xlsx')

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

let hijo, db, base, admin, cajero, usuarioAdmin, usuarioCajero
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

async function api(ruta, { token = admin, method = 'GET', body, status = 200, binario = false, clave = randomUUID() } = {}) {
  const respuesta = await fetch(base + '/api' + ruta, {
    method,
    headers: {
      ...(clave ? { 'Idempotency-Key': clave } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000)
  })
  if (respuesta.status !== status) assert.equal(respuesta.status, status, await respuesta.text())
  return binario ? Buffer.from(await respuesta.arrayBuffer()) : respuesta.json()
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
  usuarioAdmin = Number(crearUsuario.run('Administración', 'admin@example.test', hash, 'admin').lastInsertRowid)
  usuarioCajero = Number(crearUsuario.run('Caja', 'caja@example.test', hash, 'cajero').lastInsertRowid)
  const login = email => api('/usuarios/login', { token: null, method: 'POST', body: { email, password } })
  admin = (await login('admin@example.test')).token
  cajero = (await login('caja@example.test')).token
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
  rmSync(raiz, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 })
})

test('Autenticación, expiración, rol vigente y arranque sin configuración', async () => {
  await api('/productos', { token: null, status: 401 })
  await api('/productos', { token: 'token-invalido', status: 401 })
  const vencido = jwt.sign({ id: usuarioAdmin }, secreto, { expiresIn: -1 })
  await api('/productos', { token: vencido, status: 401 })
  await api('/usuarios/login', { token: null, method: 'POST', body: { email: 'admin@example.test', password: 'otra' }, status: 401 })
  await api('/usuarios', { token: cajero, status: 403 })
  await api('/usuarios/' + usuarioAdmin + '/password', {
    token: cajero, method: 'PATCH', status: 403
  })
  await api('/gastos/resumen', { token: cajero, status: 403 })
  await api('/reportes/graficas', { token: cajero, status: 403 })
  const temporal = await api('/usuarios', {
    method: 'POST', body: { nombre: 'Temporal', email: 'temporal@example.test', password, rol: 'admin' }, status: 201
  })
  const { token } = await api('/usuarios/login', { token: null, method: 'POST', body: { email: 'temporal@example.test', password } })
  await api('/usuarios/' + temporal.id, {
    method: 'PUT', body: { nombre: temporal.nombre, email: temporal.email, rol: 'cajero' }
  })
  await api('/usuarios', { token, status: 403 })
  await api('/usuarios/' + temporal.id, { method: 'DELETE' })
  await api('/productos', { token, status: 401 })

  const sinClave = ejecutar(['index.js'], { ...entorno, JWT_SECRET: '' })
  assert.equal((await once(sinClave, 'close'))[0], 1)
  assert.match(logs, /Configurá JWT_SECRET/)
  const duplicado = ejecutar(['index.js'])
  assert.equal((await once(duplicado, 'close'))[0], 1)
  assert.match(logs, /YA ESTÁ CORRIENDO/)
  const sonda = ejecutar(['utils/verificar-arranque.js'], { ...entorno, PORT: new URL(base).port })
  assert.equal((await once(sonda, 'close'))[0], 0)
  await api('/ping')
})

test('Ciclo compra, venta mixta, fiado, inventario, Excel, caja y anulación', async () => {
  const productoBase = {
    nombre: 'Jabón de prueba', codigo_barras: '700001', precio_venta: 1100,
    precio_compra: 200, stock: 0, stock_minimo: 0, unidad: 'unidad', tasa_iva: 10
  }
  const producto = await api('/productos', { method: 'POST', body: productoBase, status: 201 })
  await api('/productos', { method: 'POST', body: productoBase, status: 409 })
  await api('/productos', { method: 'POST', body: { ...productoBase, stock: -1 }, status: 400 })
  assert.equal((await api('/productos/' + producto.id)).stock_minimo, 0)
  assert.equal((await api('/productos/barcode/700001')).producto_id, producto.id)
  const opciones = { nombre: 'Paquete', unidades_por_paquete: 4, precio_compra: 800, precio_venta: 4400, codigo_barras: '700002' }
  const presentaciones = '/productos/' + producto.id + '/presentaciones'
  const pack = await api(presentaciones, { method: 'POST', body: opciones, status: 201 })
  await api(presentaciones + '/' + pack.id, { method: 'PUT', body: { ...opciones, unidades_por_paquete: 0 }, status: 400 })
  await api(presentaciones, { method: 'POST', body: opciones, status: 409 })
  await api('/productos', { method: 'POST', body: { ...productoBase, codigo_barras: '700002' }, status: 409 })
  assert.equal((await api('/productos/barcode/700002')).precio_venta, 4400)

  const proveedor = await api('/proveedores', { method: 'POST', body: { nombre: 'Proveedor sintético' }, status: 201 })
  const cliente = await api('/clientes', { method: 'POST', body: { nombre: 'Cliente sintético' }, status: 201 })
  await api('/configuracion', { method: 'POST', status: 400, body: {
    razon_social: 'Comercio sintético', ruc: '12345-6', timbrado: '12345678', timbrado_inicio: '2025-02-29'
  } })
  await api('/configuracion', { method: 'POST', status: 201, body: {
    razon_social: 'Comercio sintético', ruc: '12345-6', timbrado: '12345678', timbrado_inicio: '2020-01-01',
    factura_desde: 1, factura_hasta: 9999999, timbrado_vencimiento: '2099-12-31', punto_expedicion: '002', establecimiento: '001'
  } })

  const stock = () => db.prepare('SELECT stock FROM productos WHERE id = ?').get(producto.id).stock
  const deuda = () => db.prepare('SELECT deuda_total FROM clientes WHERE id = ?').get(cliente.id).deuda_total
  const correlativo = () => db.prepare('SELECT factura_desde FROM configuracion').get().factura_desde
  const item = { producto_id: producto.id, presentation_id: pack.id, cantidad: 1, precio_unitario: 4400 }
  const venta = { tipo_pago: 'efectivo', items: [item] }
  await api('/ventas', { method: 'POST', body: venta, status: 409 })

  const abrir = () => api('/caja/abrir', { method: 'POST', token: cajero, body: {
    usuario_id: usuarioAdmin, monto_inicial: 20000
  }, status: 201 })
  await api('/caja/abrir', { method: 'POST', body: { monto_inicial: 'inválido' }, status: 400 })
  const caja = await abrir()
  assert.equal((await api('/caja/activa')).usuario_id, usuarioCajero)
  await api('/caja/abrir', { method: 'POST', body: { monto_inicial: 0 }, status: 409 })

  await api('/compras', { method: 'POST', body: { items: [{ ...item, cantidad: -1 }] }, status: 400 })
  const lineaCompra = { ...item, cantidad: 1, precio_unitario: 1000 }
  const compra = await api('/compras', { method: 'POST', status: 201, body: {
    proveedor_id: proveedor.id, items: [lineaCompra, lineaCompra]
  } })
  assert.equal(compra.total, 2000)
  assert.equal(compra.iva_10, 182)
  assert.equal(stock(), 8)
  assert.equal((await api('/productos/' + producto.id)).precio_compra, 250)
  assert.equal((await api('/proveedores/' + proveedor.id + '/historial')).length, 1)

  await api('/ventas', { method: 'POST', body: { ...venta, items: [item, item, item] }, status: 400 })
  await api('/ventas', { method: 'POST', body: { ...venta, items: [null] }, status: 400 })
  await api('/ventas', { method: 'POST', body: { ...venta, monto_pagado: 100 }, status: 400 })
  await api('/ventas', { method: 'POST', body: { ...venta, items: [{ ...item, precio_unitario: 11 }] }, status: 400 })
  assert.equal(stock(), 8)
  assert.equal(correlativo(), 1)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ventas').get().n, 0)

  const mixta = {
    ...venta, descuento: 400, tipo_pago: 'mixto',
    pago_detalle: [{ tipo: 'efectivo', monto: 2500 }, { tipo: 'fiado', monto: 1500 }]
  }
  await api('/ventas', { method: 'POST', body: mixta, status: 400 })
  await api('/ventas', { method: 'POST', body: { ...mixta, cliente_id: cliente.id, pago_detalle: [{ tipo: 'qr', monto: 2500 }] }, status: 400 })
  db.exec(`
    CREATE TRIGGER fallo_prueba BEFORE INSERT ON movimientos_stock
    WHEN NEW.referencia_tipo = 'venta'
    BEGIN SELECT RAISE(ABORT, 'fallo sintético'); END
  `)
  try {
    await api('/ventas', { method: 'POST', body: { ...mixta, cliente_id: cliente.id }, status: 400 })
  } finally {
    db.exec('DROP TRIGGER fallo_prueba')
  }
  assert.equal(stock(), 8)
  assert.equal(deuda(), 0)
  assert.equal(correlativo(), 1)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM detalle_venta').get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM movimientos_stock').get().n, 2)

  const resultado = await api('/ventas', { method: 'POST', token: cajero, status: 201, body: {
    ...mixta, cliente_id: cliente.id, usuario_id: usuarioAdmin
  } })
  const ruta = '/ventas/' + resultado.venta_id
  assert.equal(resultado.numero_factura, null)
  assert.equal(resultado.total, 4000)
  assert.equal(resultado.iva_10, 400)
  assert.equal(stock(), 4)
  assert.equal(deuda(), 1500)
  assert.equal((await api(ruta)).usuario_id, usuarioCajero)
  assert.equal((await api(ruta)).monto_pagado, 2500)
  assert.equal((await api('/clientes/' + cliente.id)).deuda_total, 1500)
  assert.equal((await api('/clientes/' + cliente.id + '/historial'))[0].monto_fiado, 1500)
  assert.equal((await api('/ventas/hoy'))[0].costo_total, 1000)
  const pendientes = await api('/ventas?fiado=pendiente&por_pagina=2.5')
  assert.equal(pendientes.fiados_pendientes, 1)
  assert.equal(pendientes.ventas[0].monto_fiado, 1500)

  await api('/compras/' + compra.compra_id + '/anular', { method: 'PATCH', status: 400 })
  assert.equal(stock(), 4)
  await api(presentaciones + '/' + pack.id, { method: 'PUT', body: {
    ...opciones, unidades_por_paquete: 6, precio_compra: 1200
  } })
  assert.equal((await api('/ventas/hoy'))[0].costo_total, 1000)

  const reporte = await api('/reportes/ventas?producto_id=' + producto.id)
  assert.equal(reporte.resumen.monto_total, 4000)
  assert.equal(reporte.resumen.costo_total, 1000)
  assert.equal(reporte.resumen.ganancia_bruta_simplificada, 3000)
  const libro = XLSX.read(await api('/reportes/ventas/excel?producto_id=' + producto.id, { binario: true }))
  const resumen = XLSX.utils.sheet_to_json(libro.Sheets.Resumen, { header: 1 })
  assert.deepEqual(resumen.find(fila => fila[0] === 'Ganancia bruta simplificada'), ['Ganancia bruta simplificada', 3000])
  const inventario = XLSX.read(await api('/reportes/inventario/excel?busqueda=JABON', { binario: true }))
  const filas = XLSX.utils.sheet_to_json(inventario.Sheets.Inventario)
  assert.equal(filas[0].Producto, productoBase.nombre)
  assert.equal((await api('/reportes/ventas?producto_id=999999')).resumen.total_ventas, 0)

  const abono = await api(ruta + '/cobrar', { method: 'PATCH', token: cajero, body: { medio: 'efectivo', monto: 500 } })
  assert.equal(abono.saldo, 1000)
  await api(ruta + '/cobrar', { method: 'PATCH', body: { medio: 'transferencia', monto: 1000 } })
  await api(ruta + '/cobrar', { method: 'PATCH', status: 409 })
  assert.equal((await api(ruta)).monto_pagado, 4000)
  assert.equal(deuda(), 0)
  assert.equal((await api('/ventas?fiado=pendiente')).total, 0)
  assert.equal((await api('/ventas?fiado=pagada')).total, 1)

  const gasto = await api('/gastos', { method: 'POST', status: 201, body: { descripcion: 'Prueba', monto: 600 } })
  await api('/gastos/' + gasto.id + '/anular', { method: 'PATCH' })
  await api('/gastos/' + gasto.id + '/anular', { method: 'PATCH', status: 404 })
  await api('/gastos', { method: 'POST', status: 201, body: { descripcion: 'Otro', monto: 500 } })
  const consumo = await api('/consumo', { method: 'POST', status: 201, body: { producto_id: producto.id, cantidad: 0.5 } })
  assert.equal(stock(), 3.5)
  db.prepare('UPDATE productos SET precio_compra = 900 WHERE id = ?').run(producto.id)
  assert.equal((await api('/consumo'))[0].producto_precio_compra, 250)
  const grafico = await api('/reportes/graficas?periodo=hoy')
  assert.equal(grafico.resumen.total_consumo, 125)
  assert.equal(grafico.resumen.resultado_despues_consumo, 2375)
  await api('/consumo/' + consumo.id + '/anular', { method: 'DELETE' })
  await api('/consumo/' + consumo.id + '/anular', { method: 'DELETE', status: 400 })
  assert.equal(stock(), 4)
  const cierre = await api('/caja/' + caja.id + '/cerrar', { method: 'PATCH', body: { monto_final: 22000 } })
  assert.equal(cierre.total_gastos, 500)
  assert.equal(cierre.costo_vendido, 1000)
  assert.equal(cierre.ganancia_bruta, 3000)
  await api('/caja/' + caja.id + '/cerrar', { method: 'PATCH', body: { monto_final: 22000 }, status: 409 })

  await api(ruta + '/anular', { method: 'PATCH' })
  await api(ruta + '/anular', { method: 'PATCH', status: 400 })
  assert.equal(stock(), 8)
  assert.equal(deuda(), 0)
  await api('/compras/' + compra.compra_id + '/anular', { method: 'PATCH' })
  assert.equal(stock(), 0)
  assert.equal((await api('/reportes/ventas')).resumen.total_ventas, 0)
  await abrir()
  const producto5 = await api('/productos', { method: 'POST', status: 201, body: {
    nombre: 'Peso de prueba', precio_venta: 2100, stock: 0.3, unidad: 'kg', tasa_iva: 5
  } })
  const datos = { tipo_pago: 'fiado', cliente_id: cliente.id, items: [
    { producto_id: producto5.id, cantidad: 0.1, precio_unitario: 2100 },
    { producto_id: producto5.id, cantidad: 0.2, precio_unitario: 2100 }
  ] }
  await api('/ventas', { method: 'POST', body: { ...datos, comprobante: 'preimpreso' }, status: 409 })
  const porPeso = await api('/ventas', { method: 'POST', body: datos, status: 201 })
  assert.equal(porPeso.numero_factura, null)
  assert.equal(correlativo(), 1)
  assert.equal(porPeso.total, 630)
  assert.equal(porPeso.iva_5, 30)
  const rutaPeso = '/ventas/' + porPeso.venta_id
  assert.equal((await api(rutaPeso)).monto_pagado, 0)
  assert.equal((await api('/productos/' + producto5.id)).stock, 0)
  assert.equal(deuda(), 630)
  await api(rutaPeso + '/anular', { method: 'PATCH' })
  assert.equal(deuda(), 0)
})

test('Migración rechazada con ADAI abierto, copias WAL y controles de integridad', async () => {
  const migracion = ejecutar(['migrations/001_mejoras.js'])
  assert.equal((await once(migracion, 'close'))[0], 1, logs)
  assert.equal(db.pragma('table_info(detalle_venta)').filter(c => c.name === 'cantidad_base').length, 1)
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal')
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  assert.deepEqual(db.pragma('foreign_key_check'), [])
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT * FROM movimientos_stock WHERE referencia_tipo = 'venta' AND referencia_id = 1 AND tipo = 'salida'").all()
  assert.ok(plan.some(fila => fila.detail.includes('idx_mov_referencia')))

  const copia = await api('/respaldos', { method: 'POST', status: 201 })
  const datos = await api('/respaldos/descargar/' + encodeURIComponent(copia.archivo), { binario: true })
  writeFileSync(join(raiz, 'recuperada.db'), datos)
  const recuperada = new Database(join(raiz, 'recuperada.db'), { readonly: true, fileMustExist: true })
  try {
    assert.equal(recuperada.pragma('integrity_check', { simple: true }), 'ok')
    assert.deepEqual(recuperada.pragma('foreign_key_check'), [])
    assert.equal(recuperada.prepare('SELECT COUNT(*) AS n FROM ventas').get().n, 2)
  } finally {
    recuperada.close()
  }
  assert.ok(readdirSync(join(servidor, 'backups')).includes(copia.archivo))
})

const hayBuild = existsSync(resolve(codigo, '../client/dist/index.html'))
test('Express sirve el build y aplica las políticas de caché', { skip: !hayBuild }, async () => {
  const r = await fetch(base + '/ventas/nueva', { signal: AbortSignal.timeout(5000) })
  assert.equal(r.status, 200)
  assert.match(r.headers.get('cache-control'), /no-store/)
  const asset = (await r.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
  assert.ok(asset)
  const recurso = await fetch(base + asset, { signal: AbortSignal.timeout(5000) })
  assert.equal(recurso.status, 200)
  assert.match(recurso.headers.get('cache-control'), /immutable/)
  await recurso.arrayBuffer()
})

test('A16–A20: escenario financiero, alcance por rol, pagos y reintentos', async () => {
  const antigua = await api('/caja/activa')
  await api(`/caja/${antigua.id}/cerrar`, { method: 'PATCH', body: { monto_final: 0 } })
  db.exec(`
    UPDATE ventas SET creado_en = '2000-01-01 10:00:00';
    UPDATE gastos SET creado_en = '2000-01-01 10:00:00';
    UPDATE movimientos_caja SET creado_en = '2000-01-01 10:00:00';
  `)
  const caja = await api('/caja/abrir', { token: cajero, method: 'POST', status: 201, body: { monto_inicial: 100000 } })
  const producto = await api('/productos', { method: 'POST', status: 201, body: {
    nombre: 'Escenario millón', precio_venta: 1100000, precio_compra: 400000, stock: 2
  } })
  const consumir = await api('/productos', { method: 'POST', status: 201, body: {
    nombre: 'Consumo veinte mil', precio_venta: 25000, precio_compra: 20000, stock: 1
  } })
  const cliente = await api('/clientes', { method: 'POST', status: 201, body: { nombre: 'Deuda de prueba' } })
  const ventaBody = {
    tipo_pago: 'mixto', cliente_id: cliente.id, descuento: 100000,
    items: [{ producto_id: producto.id, cantidad: 1, precio_unitario: 1100000 }],
    pago_detalle: [{ tipo: 'efectivo', monto: 600000 }, { tipo: 'fiado', monto: 400000 }]
  }
  const clave = randomUUID()
  await api('/ventas', { method: 'POST', token: cajero, clave: null, body: ventaBody, status: 400 })
  const realizar = () => api('/ventas', { method: 'POST', token: cajero, clave, body: ventaBody, status: 201 })
  const [venta, repetida] = await Promise.all([realizar(), realizar()])
  assert.deepEqual(venta, repetida)
  assert.equal(db.prepare('SELECT COUNT(*) FROM movimientos_stock WHERE referencia_tipo = ? AND referencia_id = ?').pluck().get('venta', venta.venta_id), 1)
  assert.equal((await api('/productos/' + producto.id)).stock, 1)
  await api('/ventas', { method: 'POST', token: cajero, clave, body: {}, status: 409 })
  const gasto = await api('/gastos', { method: 'POST', token: cajero, status: 201, body: { descripcion: 'Gasto operativo', monto: 50000 } })
  await api('/gastos/' + gasto.id + '/anular', { method: 'PATCH', token: cajero, status: 403 })
  await api('/consumo', { method: 'POST', status: 201, body: { producto_id: consumir.id, cantidad: 1 } })
  await api('/reportes/ventas/excel', { token: cajero, status: 403 })
  await api('/productos/inventario/valor', { token: cajero, status: 403 })
  const visible = await api('/productos/' + producto.id, { token: cajero })
  assert.equal(Object.hasOwn(visible, 'precio_compra'), false)
  assert.equal(Object.hasOwn(visible.presentaciones[0], 'precio_compra'), false)
  const ruta = '/ventas/' + venta.venta_id
  const vista = await api(ruta, { token: cajero })
  assert.equal(Object.hasOwn(vista.detalle[0], 'precio_compra_unitario'), false)
  await api(ruta + '/anular', { token: cajero, method: 'PATCH', status: 403 })
  const restringido = await api('/dashboard', { token: cajero })
  assert.equal(Object.hasOwn(restringido.resumen, 'ganancia_bruta_simplificada'), false)

  const hoy = (await api('/dashboard')).hoy
  const periodo = '?fecha_desde=' + hoy + '&fecha_hasta=' + hoy
  for (const indicadores of [
    (await api('/dashboard')).resumen,
    (await api('/reportes/ventas' + periodo)).resumen,
    (await api('/reportes/graficas?periodo=hoy')).resumen,
    (await api('/caja/' + caja.id)).indicadores
  ]) {
    assert.equal(indicadores.ventas_netas, 1000000)
    assert.equal(indicadores.costo_mercaderia, 400000)
    assert.equal(indicadores.gastos_operativos, 50000)
    assert.equal(indicadores.costo_consumo_propio, 20000)
    assert.equal(indicadores.ganancia_bruta_simplificada, 600000)
    assert.equal(indicadores.resultado_operativo_simplificado, 550000)
    assert.equal(indicadores.resultado_despues_consumo, 530000)
  }
  const wb = XLSX.read(await api('/reportes/ventas/excel' + periodo, { binario: true }))
  const filas = Object.fromEntries(XLSX.utils.sheet_to_json(wb.Sheets.Resumen, { header: 1 }).filter(a => a.length === 2))
  assert.equal(filas['Ganancia bruta simplificada'], 600000)
  assert.equal(filas['Resultado operativo simplificado'], 550000)
  assert.equal(filas['Resultado después del consumo'], 530000)
  const cambiarCosto = db.prepare('UPDATE consumo_propio SET precio_compra_unitario = ? WHERE producto_id = ?')
  cambiarCosto.run(null, consumir.id)
  const visual = await api('/reportes/graficas?periodo=hoy')
  assert.equal(visual.consumo_por_dia[0].monto, null)
  assert.equal(visual.consumo_por_dia[0].estimacion_visual, 20000)
  assert.equal(visual.visual.costo_consumo_propio, 20000)
  assert.equal(visual.visual.costo_mercaderia, 400000)
  assert.equal(visual.visual.resultado_despues_consumo, 530000)
  assert.equal(visual.resumen.resultado_operativo_simplificado, 550000)
  assert.equal(visual.resumen.resultado_despues_consumo, null)
  assert.equal((await api('/caja/' + caja.id)).indicadores.costo_consumo_propio, null)
  const costoGuardado = db.prepare('UPDATE detalle_venta SET precio_compra_unitario = ? WHERE venta_id = ?')
  const catalogo = db.prepare('UPDATE productos SET precio_compra = ? WHERE id = ?')
  costoGuardado.run(0, venta.venta_id)
  catalogo.run(420000, producto.id)
  const estimado = await api('/dashboard')
  assert.equal(estimado.resumen.costo_mercaderia, null)
  assert.equal(estimado.visual.resultado_despues_consumo, 510000)
  catalogo.run(0, producto.id)
  assert.equal((await api('/dashboard')).visual.resultado_despues_consumo, null)
  catalogo.run(400000, producto.id)
  costoGuardado.run(400000, venta.venta_id)
  catalogo.run(0, consumir.id)
  assert.equal((await api('/dashboard')).visual.costo_consumo_propio, null)
  catalogo.run(20000, consumir.id)
  cambiarCosto.run(20000, consumir.id)

  const cobro = { monto: 100000, medio: 'efectivo' }
  const claveCobro = randomUUID()
  const pagar = () => api(ruta + '/cobrar', { method: 'PATCH', clave: claveCobro, body: cobro })
  await api(ruta + '/cobrar', { method: 'PATCH', body: { monto: 400001, medio: 'efectivo' }, status: 400 })
  const [parcial, replay] = await Promise.all([pagar(), pagar()])
  assert.deepEqual(parcial, replay)
  assert.equal(parcial.saldo, 300000)
  assert.equal((await api('/clientes/' + cliente.id)).deuda_total, 300000)
  await api(ruta + '/cobrar', { method: 'PATCH', clave: claveCobro, body: { monto: 1, medio: 'qr' }, status: 409 })
  const enOtroDia = '2000-02-02 10:00:00'
  db.prepare('UPDATE ventas SET creado_en = ? WHERE id = ?').run(enOtroDia, venta.venta_id)
  db.prepare("UPDATE movimientos_caja SET creado_en = ? WHERE tipo = 'venta' AND venta_id = ?").run(enOtroDia, venta.venta_id)
  await api(ruta + '/cobrar', { method: 'PATCH', token: cajero, body: { monto: 150000, medio: 'qr' } })
  const filtrado = (await api('/reportes/ventas' + periodo + '&cliente_id=' + cliente.id)).resumen
  assert.equal(filtrado.ventas_netas, 0)
  assert.deepEqual(filtrado.cobros_por_medio, { efectivo: 100000, qr: 150000 })

  db.prepare("UPDATE usuarios SET rol='cajero' WHERE id = ?").run(usuarioAdmin)
  await api(ruta, { status: 404 })
  await api(ruta + '/cobrar', { method: 'PATCH', clave: claveCobro, body: cobro, status: 404 })
  db.prepare("UPDATE usuarios SET rol='admin' WHERE id = ?").run(usuarioAdmin)
  const rutaCaja = '/caja/' + caja.id
  const cierre = await api(rutaCaja + '/cerrar', { method: 'PATCH', body: { monto_final: 750000 } })
  assert.equal(cierre.esperado, 750000)
  assert.equal(cierre.diferencia, 0)
  await api(ruta + '/anular', { method: 'PATCH' })
  const antes = db.prepare('SELECT COUNT(*) FROM movimientos_caja WHERE venta_id = ?').pluck().get(venta.venta_id)
  assert.equal(antes, 3)
  assert.equal((await api('/clientes/' + cliente.id)).deuda_total, 0)
  await api('/caja/abrir', { method: 'POST', status: 201, body: { monto_inicial: 0 } })
  await api(ruta + '/reembolsar', { method: 'POST', body: { confirmado: true } })
  const afiliadas = db.prepare("SELECT COUNT(*) FROM movimientos_caja WHERE tipo = 'reembolso' AND caja_id != ? AND venta_id = ?").pluck().get(caja.id, venta.venta_id)
  assert.equal(afiliadas, 3)
  assert.equal((await api(rutaCaja)).esperado, 750000)

  const fin = once(hijo, 'exit')
  hijo.send('cerrar')
  await fin
  hijo = ejecutar(['arranque.cjs'], entorno, true)
  const [port] = await Promise.race([
    once(hijo, 'message', { signal: AbortSignal.timeout(5000) }),
    once(hijo, 'exit').then(() => { throw Error(logs) })
  ])
  base = 'http://127.0.0.1:' + port
  assert.deepEqual(await realizar(), venta)
  assert.deepEqual(await pagar(), parcial)
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  assert.deepEqual(db.pragma('foreign_key_check'), [])
})

test('A23: costo de compra reversible con evidencia e histórico indeterminado sin ella', async () => {
  const producto = await api('/productos', { method: 'POST', status: 201, body: {
    nombre: 'Costo de prueba', precio_venta: 500, precio_compra: 100, stock: 1
  } })
  const comprar = costo => api('/compras', { method: 'POST', status: 201,
    body: { items: [{ producto_id: producto.id, cantidad: 1, precio_unitario: costo }] } })
  const cancelar = id => api('/compras/' + id + '/anular', { method: 'PATCH' })
  const costo = async () => (await api('/productos/' + producto.id)).precio_compra
  const primera = await comprar(200)
  const segunda = await comprar(300)
  await api('/productos/' + producto.id, { method: 'PUT', body: {
    nombre: 'Costo de prueba editado', precio_venta: 500
  } })
  await cancelar(primera.compra_id)
  assert.equal(await costo(), 300)
  await cancelar(segunda.compra_id)
  assert.equal(await costo(), 100)
  const tercera = await comprar(400)
  await api('/productos/' + producto.id, { method: 'PUT', body: {
    nombre: 'Costo de prueba', precio_venta: 500, precio_compra: 777
  } })
  await cancelar(tercera.compra_id)
  assert.equal(await costo(), 777)
  const vieja = db.prepare("INSERT INTO ventas (tipo_pago, estado, total, creado_en) VALUES ('efectivo', 'completada', 100, '1999-01-01')").run().lastInsertRowid
  const pack = db.prepare('SELECT id FROM presentaciones_producto WHERE producto_id = ?').pluck().get(producto.id)
  db.prepare(`
    INSERT INTO detalle_venta (venta_id, producto_id, presentacion_id, cantidad, precio_unitario, tasa_iva, monto_iva, subtotal, precio_compra_unitario)
    VALUES (?, ?, ?, 1, 100, 0, 0, 100, 50)
  `).run(vieja, producto.id, pack)
  const periodo = '/reportes/ventas?fecha_desde=1999-01-01&fecha_hasta=1999-01-01'
  const sinCantidad = (await api(periodo)).resumen
  assert.equal(sinCantidad.costo_mercaderia, null)
  assert.equal(sinCantidad.lineas_costo_indeterminado, 1)
  await api('/ventas/' + vieja + '/anular', { method: 'PATCH', status: 400 })
  db.prepare(`
    INSERT INTO movimientos_stock (producto_id, tipo, cantidad, referencia_tipo, referencia_id)
    VALUES (?, 'salida', 4, 'venta', ?)
  `).run(producto.id, vieja)
  const reconstruido = (await api(periodo)).resumen
  assert.equal(reconstruido.costo_mercaderia, 200)
  assert.equal(reconstruido.ganancia_bruta_simplificada, -100)
  assert.equal(reconstruido.cobros_incompletos, true)
  const cambiarDetalle = db.prepare('UPDATE detalle_venta SET precio_compra_unitario = ?, cantidad_base = ? WHERE venta_id = ?')
  for (const [costoInvalido, baseInvalida] of [[-50, 4], [50, 0], [50, -4], ['desconocido', 4]]) {
    cambiarDetalle.run(costoInvalido, baseInvalida, vieja)
    const { resumen } = await api(periodo)
    assert.equal(resumen.costo_mercaderia, null)
    assert.equal(resumen.ganancia_bruta_simplificada, null)
    assert.equal(resumen.lineas_costo_indeterminado, 1)
  }
  cambiarDetalle.run(50, null, vieja)
  const movimientoAmbiguo = db.prepare("INSERT INTO movimientos_stock (producto_id,tipo,cantidad,referencia_tipo,referencia_id) VALUES (?, 'salida', 0, 'venta', ?)")
    .run(producto.id, vieja)
  assert.equal((await api(periodo)).resumen.costo_mercaderia, null)
  db.prepare('DELETE FROM movimientos_stock WHERE id = ?').run(movimientoAmbiguo.lastInsertRowid)
  db.prepare("INSERT INTO consumo_propio (producto_id,cantidad,precio_compra_unitario,creado_en) VALUES (?,1,'desconocido','1999-01-01')")
    .run(producto.id)
  const { resumen: consumoIndeterminado } = await api(periodo)
  assert.equal(consumoIndeterminado.costo_consumo_propio, null)
  assert.equal(consumoIndeterminado.consumos_costo_indeterminado, 1)
  const cliente = await api('/clientes', { method: 'POST', status: 201, body: { nombre: 'Importe histórico indeterminado' } })
  const inconsistente = db.prepare(`
    INSERT INTO ventas (cliente_id, tipo_pago, estado, total, pago_detalle, creado_en)
    VALUES (?, 'mixto', 'completada', 100, ?, '1999-01-01')
  `).run(cliente.id, JSON.stringify([{ tipo: 'fiado', monto: 1000 }])).lastInsertRowid
  await api('/ventas/' + inconsistente + '/cobrar', {
    method: 'PATCH', body: { medio: 'efectivo', monto: 200 }, status: 409
  })
  assert.equal((await api(periodo)).resumen.deudas_indeterminadas, 1)
  assert.equal(db.prepare("SELECT COUNT(*) FROM movimientos_caja WHERE venta_id = ?").pluck().get(inconsistente), 0)

  const copia = join(raiz, 'diagnostico.db')
  await db.backup(copia)
  const salida = await new Promise((resolve, reject) => {
    require('node:child_process').execFile(process.execPath, [
      join(codigo, '..', 'scripts', 'diagnosticar-historicos.js'), '--copia', copia
    ], { timeout: 5000 }, (err, stdout, stderr) => err ? reject(Error(stderr || err.message)) : resolve(stdout))
  })
  assert.ok(JSON.parse(salida).packs_reconstruibles_por_movimiento_unico >= 1)
  assert.equal(JSON.parse(salida).integridad, 'ok')
})

test('Presentaciones comparten stock y la reposición conserva costo, auditoría e idempotencia', async () => {
  const ficha = { nombre: 'Stock compartido de prueba', codigo_barras: '77001',
    precio_venta: 500, precio_compra: 100, stock: 0, unidad: 'unidad' }
  const producto = await api('/productos', { method: 'POST', status: 201, body: ficha })
  const ruta = '/productos/' + producto.id
  const paquete = { nombre: 'Paquete', codigo_barras: '77002', unidades_por_paquete: 6, precio_venta: 2700 }
  const caja = { nombre: 'Caja', codigo_barras: '77003', unidades_por_paquete: 24, precio_venta: 10000,
    es_compra_defecto: true, es_venta_defecto: true }
  const pack = await api(ruta + '/presentaciones', { method: 'POST', status: 201, body: paquete })
  const carton = await api(ruta + '/presentaciones', { method: 'POST', status: 201, body: caja })
  const obtener = () => api(ruta)
  const items = item => ({ items: [{ producto_id: producto.id, ...item }] })
  const comprar = item => api('/compras', { method: 'POST', status: 201, body: items(item) })

  const compraCaja = await comprar({ presentation_id: carton.id, cantidad: 1, precio_unitario: 2400, contenido_esperado: 24 })
  const unidad = (await obtener()).presentaciones.find(p => p.unidades_por_paquete === 1)
  assert.equal((await obtener()).stock, 24)
  assert.equal((await obtener()).precio_compra, 100)

  const activa = await api('/caja/activa')
  if (activa?.id && activa.usuario_id !== usuarioCajero)
    await api('/caja/' + activa.id + '/cerrar', { method: 'PATCH', body: { monto_final: 0 } })
  if (!activa?.id || activa.usuario_id !== usuarioCajero)
    await api('/caja/abrir', { method: 'POST', status: 201, token: cajero, body: { monto_inicial: 0 } })
  const vender = (presentation_id, cantidad, otros = {}, status = 201) => api('/ventas', {
    method: 'POST', token: cajero, status, body: { tipo_pago: 'efectivo', ...items({ presentation_id, cantidad, precio_unitario: presentation_id === unidad.id ? 500 : 2700 }), ...otros }
  })
  const primeraVenta = await vender(unidad.id, 2)
  assert.equal((await obtener()).stock, 22)
  const compraUnidad = await comprar({ unidad_inventario: true, cantidad: 2, precio_unitario: 150, contenido_esperado: 1 })
  assert.equal((await obtener()).stock, 24)
  assert.equal((await obtener()).precio_compra, 150)
  const ventaPack = await vender(pack.id, 1)
  const costoGuardado = db.prepare('SELECT precio_compra_unitario FROM detalle_venta WHERE venta_id = ?').pluck()
  assert.equal(costoGuardado.get(primeraVenta.venta_id), 100)
  assert.equal(costoGuardado.get(ventaPack.venta_id), 150)
  assert.equal((await obtener()).stock, 18)

  const rutaReponer = ruta + '/reposiciones'
  const reponer = { presentation_id: carton.id, cantidad: 1, contenido_esperado: 24,
    origen: 'existente' }
  const totalMovimientos = db.prepare('SELECT COUNT(*) FROM movimientos_caja').pluck()
  const cajaAntes = totalMovimientos.get()
  await api(rutaReponer, { method: 'POST', body: reponer, token: cajero, status: 403 })
  await api('/compras', { method: 'POST', body: items({ cantidad: 1, precio_unitario: 100 }), token: cajero, status: 403 })
  await api(rutaReponer, { method: 'POST', body: { ...reponer, contenido_esperado: 6 }, status: 409 })
  const clave = randomUUID()
  const reposiciones = await Promise.all([1, 2].map(() =>
    api(rutaReponer, { method: 'POST', clave, body: reponer, status: 201 })))
  assert.deepEqual(reposiciones[0], reposiciones[1])
  assert.equal(reposiciones[0].stock, 42)
  await api(rutaReponer, { method: 'POST', clave, body: { ...reponer, cantidad: 2 }, status: 409 })
  await api(rutaReponer, { method: 'POST', body: { cantidad: 1, origen: 'ajuste' }, status: 400 })
  const ajuste = await api(rutaReponer, { method: 'POST', body: { cantidad: 1, origen: 'ajuste', motivo: 'Recuento' }, status: 201 })
  assert.equal(ajuste.stock, 43)
  assert.equal(totalMovimientos.get(), cajaAntes)
  assert.equal((await obtener()).precio_compra, 150)
  assert.equal(db.prepare('SELECT origen FROM reposiciones_stock WHERE id = ?').pluck().get(reposiciones[0].id), 'existente')
  assert.equal(db.prepare('SELECT COUNT(*) FROM reposiciones_stock WHERE producto_id = ?').pluck().get(producto.id), 2)
  await api(ruta, { method: 'PUT', body: { ...ficha, stock: 50, stock_esperado: 18 }, status: 409 })

  await api(ruta + '/presentaciones/' + pack.id, { method: 'PUT', body: { ...paquete, unidades_por_paquete: 8 } })
  await vender(pack.id, 1, items({ presentation_id: pack.id, cantidad: 1, precio_unitario: 2700, contenido_esperado: 6 }), 409)
  await api('/ventas/' + ventaPack.venta_id + '/anular', { method: 'PATCH' })
  assert.equal((await obtener()).stock, 49)
  await api(ruta, { method: 'PUT', body: { nombre: ficha.nombre, codigo_barras: ficha.codigo_barras,
    precio_venta: 550, precio_compra: 150 } })
  assert.equal((await api('/productos/barcode/77003')).precio_venta, 10000)
  await api('/compras/' + compraUnidad.compra_id + '/anular', { method: 'PATCH' })
  await api('/compras/' + compraCaja.compra_id + '/anular', { method: 'PATCH' })
  assert.equal((await obtener()).stock, 23)

  const compraDesdeVenta = await api('/compras', { method: 'POST', status: 201, body: {
    motivo_reposicion: 'Ingreso durante venta', ...items({ presentation_id: carton.id, cantidad: 1, precio_unitario: 3000 })
  } })
  assert.equal((await obtener()).stock, 47)
  assert.equal((await obtener()).precio_compra, 125)
  assert.equal(costoGuardado.get(ventaPack.venta_id), 150)
  assert.match(db.prepare("SELECT motivo FROM movimientos_stock WHERE referencia_tipo = 'compra' AND referencia_id = ?")
    .pluck().get(compraDesdeVenta.compra_id), /Ingreso durante venta/)
  assert.equal(totalMovimientos.get() - cajaAntes, 0)
})

test('Códigos de barras: asignación acotada, permisos y unicidad entre destinos', async () => {
  const crear = nombre => api('/productos', { method: 'POST', status: 201,
    body: { nombre, precio_venta: 1250, precio_compra: 800, stock: 12 } })
  const producto = await crear('Artículo de escaneo')
  const otro = await crear('Otro artículo de escaneo')
  const ruta = `/productos/${producto.id}`
  const crearPack = (id, codigo_barras) => api(`/productos/${id}/presentaciones`, {
    method: 'POST', status: codigo_barras ? 409 : 201,
    body: { nombre: 'Pack', unidades_por_paquete: 4, precio_venta: 4200, codigo_barras }
  })
  const pack = await crearPack(producto.id)
  const ajeno = await crearPack(otro.id)
  const asignar = (codigo_barras, presentacion_id = null, opciones = {}) =>
    api(ruta + '/codigo-barras', { method: 'PATCH', body: { codigo_barras, presentacion_id }, ...opciones })
  await asignar('000125', null, { token: cajero, status: 403 })
  await asignar('  ', null, { status: 400 })
  await asignar('000124', ajeno.id, { status: 404 })
  const base = await asignar(' 000125 ')
  assert.equal(base.codigo_barras, '000125')
  assert.equal(base.presentaciones.find(p => p.nombre === 'Unidad').codigo_barras, '000125')
  assert.deepEqual(await asignar('000125'), base)
  await crearPack(producto.id, '000125')
  await asignar('000125', pack.id, { status: 409 })
  await asignar('000126', null, { status: 409 })

  const intentos = await Promise.all([
    asignar('000126', pack.id).then(() => 200, err => err.actual),
    api(`/productos/${otro.id}/codigo-barras`, {
      method: 'PATCH', body: { codigo_barras: '000126', presentacion_id: ajeno.id }
    }).then(() => 200, err => err.actual)
  ])
  assert.deepEqual(intentos.sort(), [200, 409])
  const encontrado = await api('/productos/barcode/000126', { token: cajero })
  assert.equal(encontrado.unidades_por_paquete, 4)
  assert.equal(encontrado.precio_venta, 4200)
  assert.equal(Object.hasOwn(encontrado, 'precio_compra'), false)
  const actual = await api(ruta)
  assert.equal(actual.stock, 12)
  assert.equal(actual.precio_compra, 800)
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  assert.deepEqual(db.pragma('foreign_key_check'), [])
})

test('Cobro de cliente distribuye un pago parcial, conserva saldos y evita duplicaciones', async () => {
  const cliente = await api('/clientes', { method: 'POST', status: 201, body: { nombre: 'Cobro agregado prueba' } })
  const producto = await api('/productos', { method: 'POST', status: 201, body: {
    nombre: 'Cobro artículo sintético', precio_venta: 1000, stock: 4
  } })
  const fiar = () => api('/ventas', { method: 'POST', token: cajero, status: 201, body: {
    tipo_pago: 'fiado', cliente_id: cliente.id, items: [{ producto_id: producto.id, cantidad: 1, precio_unitario: 1000 }]
  } })
  const antigua = await fiar()
  const nueva = await fiar()
  const ruta = '/clientes/' + cliente.id
  const cobrar = (monto, medio, clave, status = 200) => api(ruta + '/fiado/cobrar', {
    method: 'POST', token: cajero, clave, status, body: { monto, medio }
  })
  assert.equal((await api(ruta)).deuda_total, 2000)
  assert.equal((await api(ruta + '/historial')).length, 2)
  const detalle = await api(ruta + '/fiado/' + antigua.venta_id, { token: cajero })
  assert.equal(detalle[0].producto, 'Cobro artículo sintético')
  assert.equal(detalle[0].cantidad, 1)
  assert.equal(Object.hasOwn(detalle[0], 'precio_compra_unitario'), false)
  await api('/clientes/0/fiado/' + antigua.venta_id, { token: cajero, status: 404 })
  await cobrar(2001, 'efectivo', randomUUID(), 400)
  const clave = randomUUID()
  const pagos = await Promise.all([1, 2].map(() => cobrar(1200, 'transferencia', clave)))
  assert.deepEqual(pagos[0], pagos[1])
  assert.equal(pagos[0].cobros.length, 2)
  assert.equal(pagos[0].saldo, 800)
  assert.equal((await api(ruta + '/historial'))[0].id, nueva.venta_id)
  await api(ruta + '/fiado/' + antigua.venta_id, { token: cajero, status: 404 })
  assert.equal(db.prepare('SELECT fiado_pagada FROM ventas WHERE id = ?').pluck().get(antigua.venta_id), 1)
  await cobrar(1201, 'transferencia', clave, 409)
  assert.equal((await cobrar(800, 'efectivo', randomUUID())).saldo, 0)
  assert.equal((await api(ruta)).deuda_total, 0)
  const movimientos = db.prepare(`
    SELECT medio, SUM(monto) AS importe FROM movimientos_caja
    WHERE tipo = 'fiado' AND cliente_id = ? GROUP BY medio ORDER BY medio
  `).all(cliente.id)
  assert.deepEqual(movimientos, [{ medio: 'efectivo', importe: 800 }, { medio: 'transferencia', importe: 1200 }])
  await cobrar(1, 'efectivo', randomUUID(), 409)
  assert.deepEqual(db.pragma('integrity_check', { simple: true }), 'ok')
  assert.deepEqual(db.pragma('foreign_key_check'), [])
})

test('Ensayo de actualización sobre respaldo sintético preserva filas y verifica rollback', async () => {
  const copia = join(raiz, 'ensayo-sintetico.db')
  await db.backup(copia)
  const anterior = new Database(copia, { fileMustExist: true })
  anterior.pragma('journal_mode = DELETE')
  anterior.exec('DROP TABLE reposiciones_stock')
  anterior.close()
  const { ensayar } = require('../../scripts/ensayar-migracion.js')
  const resultado = await ensayar(copia)
  try {
    assert.ok(resultado.estado.startsWith('compatible'), JSON.stringify(resultado))
    assert.equal(resultado.diferencias_inesperadas, 0)
    assert.equal(resultado.rollback_verificado, true)
    const informe = JSON.parse(require('node:fs').readFileSync(resultado.informe, 'utf8'))
    assert.ok(informe.esperadas.includes('Nuevo table reposiciones_stock'))
    assert.equal(informe.anteriores.finanzas.ventas_netas, informe.posteriores.finanzas.ventas_netas)
  } finally {
    rmSync(require('node:path').dirname(resultado.informe), { recursive: true, force: true })
  }
})

test('A19: asocia el número usado en papel sin repetir stock, caja ni la venta', async () => {
  const crearTalonario = cuerpo => api('/configuracion', { method: 'POST', body: {
    razon_social: 'Local sintético', ruc: '123-4', establecimiento: '007', punto_expedicion: '008',
    timbrado: '12341234', timbrado_inicio: '2000-01-01', timbrado_vencimiento: '2000-12-31',
    factura_desde: 40, factura_hasta: 42, ...cuerpo
  } })
  const viejo = await crearTalonario({})
  const articulo = (tasa_iva, precio_venta) => api('/productos', { method: 'POST', status: 201,
    body: { nombre: 'Regresión IVA ' + tasa_iva, tasa_iva, precio_venta, stock: 10 } })
  const a = await articulo(10, 1210018), b = await articulo(5, 420), c = await articulo(0, 200)
  const lineas = (articulos) => articulos.map(p => ({ producto_id: p.id, cantidad: 1, precio_unitario: p.precio_venta }))
  const vender = (articulos, descuento) => api('/ventas', { method: 'POST', status: 201,
    body: { tipo_pago: 'efectivo', items: lineas(articulos), descuento } })
  const principal = await vender([a])
  const mixta = await vender([a, b, c])
  const conDescuento = await vender([a], 18)
  const pendiente = await vender([a, b], 1)
  const extra = await vender([a])
  const deHoy = await vender([a])
  const fechaHistorica = db.prepare("UPDATE ventas SET creado_en = '2000-02-29 09:00:00' WHERE id = ?")
  for (const venta of [principal, mixta, conDescuento, pendiente, extra]) fechaHistorica.run(venta.venta_id)
  assert.equal((await crearTalonario({})).id, viejo.id)
  const conteos = () => ['ventas', 'movimientos_stock', 'movimientos_caja'].map(t => db.prepare('SELECT COUNT(*) FROM ' + t).pluck().get())
  const previo = conteos()
  const ruta = v => '/ventas/' + v.venta_id
  const asociar = (venta, numero, cambios = {}, status = 201, opciones = {}) => api(ruta(venta) + '/comprobante', {
    method: 'POST', status, body: { configuracion_id: viejo.id, fecha_emision: '2000-02-29', numero, ...cambios }, ...opciones
  })
  assert.equal((await api(ruta(principal))).comprobante, null)
  await asociar(principal, 'XX', {}, 400)
  await asociar(principal, 39, {}, 400)
  await asociar(deHoy, 42, {}, 409)
  await asociar(principal, 42, { fecha_emision: '2001-01-01' }, 409)
  await asociar(principal, 42, { fecha_emision: '2000-02-29' }, 403, { token: cajero })
  const clave = randomUUID()
  const respuestas = await Promise.all([1, 2].map(() => asociar(principal, '0000042', {}, 201, { clave })))
  assert.deepEqual(respuestas[0], respuestas[1])
  assert.equal(respuestas[0].numero_factura, '007-008-0000042')
  assert.equal(respuestas[0].iva_10, 110002)
  assert.equal(respuestas[0].subtotal_gravado_10, 1210018)
  await asociar(principal, 41, {}, 409, { clave })
  await asociar(mixta, 42, {}, 409)
  const combinado = await asociar(mixta, 40)
  assert.equal(combinado.iva_5, 20)
  assert.equal(combinado.subtotal_exento, 200)
  await asociar(pendiente, 41, {}, 409)
  assert.equal((await asociar(conDescuento, 41)).iva_10, 110000)
  await asociar(extra, 41, {}, 409)
  assert.equal((await api('/configuracion/talonarios')).find(t => t.id === viejo.id).disponibles, 0)
  assert.deepEqual(conteos(), previo)
  assert.equal((await api('/ventas?busqueda=007-008-0000042')).ventas[0].id, principal.venta_id)
  const nuevo = await crearTalonario({ timbrado: '23452345', timbrado_inicio: '2001-01-01', timbrado_vencimiento: '2099-01-01' })
  assert.equal((await asociar(extra, 42, { configuracion_id: nuevo.id, fecha_emision: '2001-01-01' })).timbrado, '23452345')
  await api(ruta(principal) + '/anular', { method: 'PATCH' })
  const anulada = (await api(ruta(principal))).comprobante
  assert.equal(anulada.numero_factura, '007-008-0000042')
  assert.equal(anulada.timbrado, '12341234')
  assert.equal(anulada.anulacion_comercial, true)
  assert.equal((await api('/configuracion/talonarios')).find(t => t.id === viejo.id).disponibles, 0)
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  assert.deepEqual(db.pragma('foreign_key_check'), [])
})

test('Cierre de caja conserva efectivo y resultados indeterminados en su foto persistida', async () => {
  const vigente = db.prepare("SELECT id FROM caja WHERE estado = 'abierta'").get()
  if (vigente) await api(`/caja/${vigente.id}/cerrar`, { method: 'PATCH', body: { monto_final: 0 } })
  const caja = await api('/caja/abrir', { method: 'POST', status: 201, body: { monto_inicial: 1000 } })
  const producto = await api('/productos', { method: 'POST', status: 201, body: {
    nombre: 'Artículo sintético de cierre', precio_venta: 500, precio_compra: 100, stock: 3
  } })
  await api('/productos/' + producto.id, { method: 'PUT', body: {
    nombre: 'Artículo sintético editado', precio_venta: 500
  } })
  const antes = (await api('/dashboard')).resumen
  db.prepare("INSERT INTO ventas (tipo_pago, estado, total, creado_en) VALUES ('efectivo', 'completada', 100, '1998-12-01')").run()
  const venta = await api('/ventas', { method: 'POST', status: 201, body: {
    tipo_pago: 'efectivo', items: [{ producto_id: producto.id, cantidad: 1, precio_unitario: 500 }]
  } })
  await api('/gastos', { method: 'POST', status: 201, body: { descripcion: 'Gasto de cierre', monto: 50 } })
  await api('/consumo', { method: 'POST', status: 201, body: { producto_id: producto.id, cantidad: 1 } })
  const ruta = '/caja/' + caja.id
  const costoVenta = db.prepare('UPDATE detalle_venta SET precio_compra_unitario = ? WHERE venta_id = ?')
  const costoConsumo = db.prepare('UPDATE consumo_propio SET precio_compra_unitario = ? WHERE caja_id = ?')
  assert.deepEqual(db.prepare('SELECT precio_compra_unitario, cantidad_base FROM detalle_venta WHERE venta_id = ?').get(venta.venta_id),
    { precio_compra_unitario: 100, cantidad_base: 1 })
  const vigenteCompleto = (await api(ruta)).indicadores
  assert.equal(vigenteCompleto.resultado_despues_consumo, 250)
  assert.equal(vigenteCompleto.cobros_incompletos, false)
  const despues = (await api('/dashboard')).resumen
  assert.equal(despues.lineas_costo_indeterminado, antes.lineas_costo_indeterminado)
  assert.equal(despues.consumos_costo_indeterminado, antes.consumos_costo_indeterminado)
  assert.equal(despues.costo_mercaderia_conocido - antes.costo_mercaderia_conocido, 100)
  const historico = await api('/reportes/ventas?fecha_desde=1998-12-01&fecha_hasta=1998-12-01')
  assert.equal(historico.resumen.costo_mercaderia, null)
  assert.equal(historico.resumen.cobros_incompletos, true)
  // Reproducir una caja con filas heredadas sin costo en SQLite sintético.
  assert.equal(costoConsumo.run(null, caja.id).changes, 1)
  const soloConsumo = (await api(ruta)).indicadores
  assert.equal(soloConsumo.ganancia_bruta_simplificada, 400)
  assert.equal(soloConsumo.resultado_operativo_simplificado, 350)
  assert.equal(soloConsumo.resultado_despues_consumo, null)
  assert.equal(costoVenta.run(0, venta.venta_id).changes, 1)
  const conFaltantes = (await api('/dashboard')).resumen
  assert.equal(conFaltantes.lineas_costo_indeterminado, antes.lineas_costo_indeterminado + 1)
  assert.equal(conFaltantes.resultado_despues_consumo, null)

  const cierre = await api(ruta + '/cerrar', { method: 'PATCH', body: { monto_final: 1440 } })
  assert.equal(cierre.esperado, 1450)
  assert.equal(cierre.diferencia, -10)
  assert.equal(cierre.total_ventas, 500)
  assert.equal(cierre.total_gastos, 50)
  assert.equal(cierre.costo_vendido, null)
  assert.equal(cierre.ganancia_bruta, null)
  assert.equal(cierre.indicadores.resultado_operativo_simplificado, null)
  assert.equal(cierre.indicadores.costo_consumo_propio, null)
  assert.equal(cierre.indicadores.resultado_despues_consumo, null)
  assert.equal(cierre.indicadores.lineas_costo_indeterminado, 1)
  assert.equal(cierre.indicadores.consumos_costo_indeterminado, 1)

  const foto = JSON.parse(db.prepare('SELECT cierre_json FROM caja WHERE id = ?').pluck().get(caja.id))
  assert.deepEqual(foto.indicadores, cierre.indicadores)
  costoVenta.run(100, venta.venta_id)
  costoConsumo.run(100, caja.id)
  const relectura = await api(ruta)
  assert.deepEqual(relectura.indicadores, foto.indicadores)
  assert.equal(relectura.esperado, 1450)
  assert.equal(relectura.diferencia, -10)
  await api(ruta + '/cerrar', { method: 'PATCH', status: 409, body: { monto_final: 1450 } })
})

test('Costo cero confirmado se conserva en venta, consumo y cierre', async () => {
  const caja = await api('/caja/abrir', { method: 'POST', status: 201, body: { monto_inicial: 0 } })
  const ficha = { nombre: 'Envase sintético', precio_venta: 500, precio_compra: 0, stock: 3 }
  const p = await api('/productos', { method: 'POST', status: 201, body: ficha })
  const ruta = '/productos/' + p.id
  const pack = await api(ruta + '/presentaciones', { method: 'POST', status: 201, body: {
    nombre: 'Dos envases', unidades_por_paquete: 2, precio_venta: 1000, precio_compra: 0, costo_cero_confirmado: true
  } })
  const v = await api('/ventas', { method: 'POST', status: 201, body: {
    tipo_pago: 'efectivo', items: [{ producto_id: p.id, presentation_id: pack.id, cantidad: 1, precio_unitario: 1000 }]
  } })
  await api(ruta, { method: 'PUT', body: { nombre: ficha.nombre, precio_venta: 500, costo_cero_confirmado: true } })
  const c = await api('/consumo', { method: 'POST', status: 201, body: { producto_id: p.id, cantidad: 1 } })
  for (const [tabla, filtro, id] of [['detalle_venta', 'venta_id', v.venta_id], ['consumo_propio', 'id', c.id]]) {
    assert.deepEqual(db.prepare(`SELECT precio_compra_unitario, costo_cero_confirmado FROM ${tabla} WHERE ${filtro}=?`).get(id),
      { precio_compra_unitario: 0, costo_cero_confirmado: 1 })
  }
  await api(ruta, { method: 'PUT', body: { nombre: ficha.nombre, precio_venta: 500, precio_compra: 30 } })
  const cierre = await api(`/caja/${caja.id}/cerrar`, { method: 'PATCH', body: { monto_final: 1000 } })
  assert.equal(cierre.indicadores.costo_mercaderia, 0)
  assert.equal(cierre.indicadores.costo_consumo_propio, 0)
  assert.equal(cierre.indicadores.resultado_despues_consumo, 1000)
  assert.deepEqual((await api('/caja/' + caja.id)).indicadores, cierre.indicadores)
})

test('Respaldo fallido, validación previa y restauración íntegra en la copia sintética', async () => {
  const carpeta = join(servidor, 'backups')
  const apartada = carpeta + '-test'
  const numeroCopias = () => db.prepare('SELECT COUNT(*) AS n FROM respaldos').get().n
  const anteriores = numeroCopias()
  renameSync(carpeta, apartada)
  writeFileSync(carpeta, 'archivo en lugar de un directorio')
  try {
    await api('/respaldos', { method: 'POST', status: 500 })
    assert.equal(numeroCopias(), anteriores)
  } finally {
    rmSync(carpeta)
    renameSync(apartada, carpeta)
  }

  writeFileSync(join(carpeta, 'invalida.db'), 'no es SQLite')
  await api('/respaldos/restaurar/invalida.db', { method: 'POST', status: 500 })
  assert.equal(numeroCopias(), anteriores)

  const copia = await api('/respaldos', { method: 'POST', status: 201 })
  db.exec("INSERT INTO categorias (nombre) VALUES ('Cambio posterior')")
  db.close()
  const salida = once(hijo, 'exit', { signal: AbortSignal.timeout(5000) })
  const r = await api('/respaldos/restaurar/' + copia.archivo, { method: 'POST' })
  assert.equal((await salida)[0], 0)
  const restaurada = new Database(rutaDb, { readonly: true, fileMustExist: true })
  const previa = new Database(join(carpeta, r.respaldo_previo), { readonly: true, fileMustExist: true })
  try {
    assert.equal(restaurada.pragma('integrity_check', { simple: true }), 'ok')
    assert.deepEqual(restaurada.pragma('foreign_key_check'), [])
    assert.equal(restaurada.prepare('SELECT COUNT(*) AS n FROM categorias').get().n, 0)
    assert.equal(previa.prepare('SELECT COUNT(*) AS n FROM categorias').get().n, 1)
  } finally {
    restaurada.close()
    previa.close()
  }
})
