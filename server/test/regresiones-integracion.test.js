const { randomUUID } = require('node:crypto')
const assert = require('node:assert/strict')
const { fork, execFile } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')
const { test } = require('node:test')
const bcrypt = require('bcryptjs')
const Database = require('better-sqlite3')
const XLSX = require('xlsx')

const ejecutar = promisify(execFile)
const servidor = path.resolve(__dirname, '..')
const env = {
  ...process.env, NODE_OPTIONS: '', NODE_ENV: 'production', PORT: '0',
  TZ: 'America/Asuncion', JWT_SECRET: 'solo-pruebas-sinteticas-2026-adai'
}

function preparar(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'adai-pos-pruebas-'))
  const copia = path.join(raiz, 'server')
  fs.mkdirSync(copia)
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }))
  for (const archivo of ['index.js', 'db.js', 'routes', 'controllers', 'middlewares', 'migrations', 'utils', 'services']) {
    fs.cpSync(path.join(servidor, archivo), path.join(copia, archivo), { recursive: true })
  }
  fs.symlinkSync(path.join(servidor, 'node_modules'), path.join(copia, 'node_modules'), 'junction')
  const preload = path.join(raiz, 'backend-aislado.cjs')
  fs.copyFileSync(path.join(__dirname, 'backend-aislado.cjs.txt'), preload)
  const entorno = { ...env, DOTENV_CONFIG_PATH: path.join(raiz, 'sin-configuracion') }
  return { raiz, copia, preload, entorno, rutaDb: path.join(copia, 'adai.db') }
}

function integridad(db) {
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  assert.deepEqual(db.pragma('foreign_key_check'), [])
}

test('API HTTP, inventario, caja, fiado, reportes y respaldos', { timeout: 20000 }, async t => {
  const { copia, preload, entorno, rutaDb } = preparar(t)
  assert.equal(fs.existsSync(rutaDb), false)
  const backend = fork('index.js', { cwd: copia, env: entorno, execArgv: ['--require', preload] })
  const finalizado = once(backend, 'exit')
  let db
  try {
    const [port] = await Promise.race([
      once(backend, 'message', { signal: AbortSignal.timeout(5000) }),
      finalizado.then(() => { throw new Error('El backend terminó antes de escuchar') })
    ])
    for (const ruta of ['/api', '/assets/faltante.js']) {
      const respuesta = await fetch(`http://127.0.0.1:${port}${ruta}`, { signal: AbortSignal.timeout(3000) })
      assert.equal(respuesta.status, 404)
      await respuesta.arrayBuffer()
    }
    db = new Database(rutaDb, { fileMustExist: true })
    db.pragma('foreign_keys = ON')
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal')
    const password = 'clave-sintetica'
    const guardarUsuario = db.prepare('INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES (?, ?, ?, ?)')
    const clave = bcrypt.hashSync(password, 4)
    guardarUsuario.run('Admin sintético', 'admin@example.invalid', clave, 'admin')
    guardarUsuario.run('Cajero sintético', 'caja@example.invalid', clave, 'cajero')

    let token
    const api = async (ruta, { metodo = 'GET', body, estado = 200, sesion = token } = {}) => {
      const respuesta = await fetch(`http://127.0.0.1:${port}/api${ruta}`, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), ...(sesion ? { Authorization: `Bearer ${sesion}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(3000)
      })
      if (respuesta.headers.get('content-type')?.includes('spreadsheetml')) {
        assert.equal(respuesta.status, estado, ruta)
        return XLSX.read(Buffer.from(await respuesta.arrayBuffer()))
      }
      const data = await respuesta.json()
      if (estado !== null) assert.equal(respuesta.status, estado, `${ruta} ${data.error || ''}`)
      return estado === null ? respuesta.status : data
    }
    const enviar = (ruta, body, estado = 201) => api(ruta, { metodo: 'POST', body, estado })
    const patch = (ruta, body, estado = 200) => api(ruta, { metodo: 'PATCH', body, estado })
    const stock = id => db.prepare('SELECT stock FROM productos WHERE id = ?').pluck().get(id)
    const fila = (id, cantidad, precio_unitario) => ({ producto_id: id, cantidad, precio_unitario })
    const venta = (items, opciones = {}, estado = 201) =>
      enviar('/ventas', { tipo_pago: 'efectivo', items, ...opciones }, estado)

    await t.test('autenticación, permisos declarados y apertura simultánea', async () => {
      await api('/ping')
      await api('/usuarios', { estado: 401 })
      await enviar('/usuarios/login', { email: 'admin@example.invalid', password: 'distinta' }, 401)
      token = (await enviar('/usuarios/login', { email: 'admin@example.invalid', password }, 200)).token
      const cajero = (await enviar('/usuarios/login', { email: 'caja@example.invalid', password }, 200)).token
      assert.equal((await api('/usuarios')).some(u => 'password_hash' in u), false)
      await api('/usuarios', { estado: 403, sesion: cajero })
      await venta([fila(1, 1, 1100)], {}, 409)
      await enviar('/caja/abrir', { monto_inicial: -1 }, 400)
      const abrir = () => api('/caja/abrir', { metodo: 'POST', body: { monto_inicial: 1000 }, estado: null })
      assert.deepEqual((await Promise.all([abrir(), abrir()])).sort(), [201, 409])
      assert.equal(db.prepare("SELECT COUNT(*) FROM caja WHERE estado = 'abierta'").pluck().get(), 1)
      await enviar('/configuracion', {
        razon_social: 'Comercio sintético', ruc: '1000000-0', timbrado: '10000000',
        timbrado_inicio: '2020-01-01', timbrado_vencimiento: '2099-12-31', factura_desde: 7, factura_hasta: 49
      })
    })

    let producto, exento, cliente
    await t.test('compras, presentaciones, inventario, consumo y catálogo', async () => {
      const categoria = await enviar('/categorias', { nombre: 'Básicos' })
      const proveedor = await enviar('/proveedores', { nombre: 'Proveedor de prueba' })
      const catalogo = { nombre: 'Café', codigo_barras: '101', precio_compra: 200, precio_venta: 1100,
        stock: 1, stock_minimo: 0, categoria_id: categoria.id, tasa_iva: 10 }
      producto = (await enviar('/productos', catalogo)).id
      exento = (await enviar('/productos', { nombre: 'Exento', precio_compra: 50, precio_venta: 100, stock: 5, tasa_iva: 0 })).id
      cliente = (await enviar('/clientes', { nombre: 'José' })).id
      await enviar('/productos', catalogo, 409)
      await enviar('/productos', { ...catalogo, stock: -1 }, 400)
      assert.equal((await api('/productos/barcode/101')).producto_id, producto)
      const paquete = await enviar(`/productos/${producto}/presentaciones`, {
        nombre: 'Paquete', unidades_por_paquete: 3, precio_compra: 600, precio_venta: 3000
      })
      await enviar('/compras', { proveedor_id: proveedor.id, items: [fila(producto, -1, 600)] }, 400)
      const datosCompra = { proveedor_id: proveedor.id,
        items: [{ ...fila(producto, 2, 600), presentation_id: paquete.id }, fila(exento, 1, 50)] }
      db.exec(`
        CREATE TRIGGER prueba_fallo_compra BEFORE INSERT ON movimientos_stock
        WHEN NEW.referencia_tipo = 'compra' AND NEW.producto_id = ${exento}
        BEGIN SELECT RAISE(ABORT, 'fallo sintético de compra'); END
      `)
      try {
        await enviar('/compras', datosCompra, 400)
      } finally { db.exec('DROP TRIGGER prueba_fallo_compra') }
      assert.equal(stock(producto), 1)
      assert.equal(stock(exento), 5)
      assert.equal(db.prepare('SELECT COUNT(*) FROM compras').pluck().get(), 0)
      assert.equal(db.prepare('SELECT COUNT(*) FROM detalle_compra').pluck().get(), 0)
      const compra = await enviar('/compras', datosCompra)
      assert.equal(compra.total, 1250)
      assert.equal(stock(producto), 7)
      assert.equal((await api(`/productos/${producto}`)).precio_compra, 200)
      assert.equal((await api(`/proveedores/${proveedor.id}/historial`)).length, 1)
      const consumo = await enviar('/consumo', { producto_id: producto, cantidad: 0.5 })
      assert.equal(stock(producto), 6.5)
      await api(`/consumo/${consumo.id}/anular`, { metodo: 'DELETE' })
      assert.equal(stock(producto), 7)
      await api(`/consumo/${consumo.id}/anular`, { metodo: 'DELETE', estado: 400 })
      const reporte = await api('/reportes/inventario?busqueda=CAFE')
      assert.deepEqual(reporte.productos.map(p => p.id), [producto])
      const excel = await api('/reportes/inventario/excel?busqueda=CAFE')
      assert.equal(excel.Sheets.Resumen.A4.v, 'Total productos')
      assert.equal(excel.Sheets.Resumen.B4.v, 1)
    })

    await t.test('rollback de venta, IVA, vuelto, fiado mixto e integridad', async () => {
      const idCaja = (await api('/caja/activa')).id
      await venta([fila(producto, 4, 1100), fila(producto, 4, 1100)], {}, 400)
      await venta([fila(producto, -1, 1100)], {}, 400)
      const pago_detalle = [{ tipo: 'efectivo', monto: 600 }, { tipo: 'fiado', monto: 500 }]
      await venta([fila(producto, 1, 1100)], { tipo_pago: 'mixto', pago_detalle }, 400)
      await venta([fila(producto, 1, 1100)], { tipo_pago: 'mixto', cliente_id: cliente, pago_detalle: pago_detalle.slice(0, 1) }, 400)
      db.exec("CREATE TRIGGER prueba_fallo_movimiento BEFORE INSERT ON movimientos_stock WHEN NEW.referencia_tipo = 'venta' BEGIN SELECT RAISE(ABORT, 'fallo sintético'); END")
      try {
        await venta([fila(producto, 1, 1100)], {}, 400)
      } finally { db.exec('DROP TRIGGER prueba_fallo_movimiento') }
      assert.equal(stock(producto), 7)
      assert.equal(db.prepare('SELECT factura_desde FROM configuracion').pluck().get(), 7)
      assert.equal(db.prepare('SELECT COUNT(*) FROM ventas').pluck().get(), 0)
      assert.equal(db.prepare('SELECT COUNT(*) FROM detalle_venta').pluck().get(), 0)
      const contado = await venta([fila(producto, 1, 1100), fila(exento, 1, 100)], { monto_pagado: 1500, descuento: 100 })
      assert.equal(contado.numero_factura, null)
      assert.equal(contado.iva_10, 100)
      assert.equal(contado.total, 1100)
      assert.equal(contado.vuelto, 400)
      await venta([fila(exento, 1, 100)])
      const mixta = await venta([fila(producto, 1, 1100)], { tipo_pago: 'mixto', cliente_id: cliente, pago_detalle })
      assert.equal((await api(`/clientes/${cliente}`)).deuda_total, 500)
      assert.equal(db.prepare('SELECT deuda_total FROM clientes WHERE id = ?').pluck().get(cliente), 500)
      assert.equal((await api(`/ventas/${mixta.venta_id}`)).monto_pagado, 600)
      await patch(`/ventas/${mixta.venta_id}/cobrar`, { monto: 500, medio: 'transferencia' })
      await patch(`/ventas/${mixta.venta_id}/cobrar`, undefined, 409)
      assert.equal((await api(`/clientes/${cliente}`)).deuda_total, 0)

      const reporte = await api(`/reportes/ventas?producto_id=${producto}`)
      assert.deepEqual(reporte.ventas.map(v => v.detalle.length).sort(), [1, 2])
      assert.equal(reporte.resumen.monto_total, 2200)
      assert.equal(reporte.resumen.costo_total, 450)
      assert.equal(reporte.resumen.ganancia_bruta_simplificada, 1750)
      const excel = await api(`/reportes/ventas/excel?producto_id=${producto}`)
      assert.equal(excel.Sheets.Resumen.B5.v, 2)
      assert.equal(excel.Sheets.Resumen.B7.v, 1750)
      await patch(`/ventas/${contado.venta_id}/anular`, { reembolso: true })
      await patch(`/ventas/${contado.venta_id}/anular`, undefined, 400)
      assert.equal(stock(producto), 6)
      const gasto = await enviar('/gastos', { descripcion: 'Gasto sintético', monto: 35 })
      await patch(`/gastos/${gasto.id}/anular`, { reintegro: true })
      await enviar('/gastos', { descripcion: 'Gasto vigente', monto: 10 })
      const cierre = await patch(`/caja/${idCaja}/cerrar`, { monto_final: 1690 })
      assert.equal(cierre.total_gastos, 10)
      assert.equal(cierre.total_ventas, 1200)
      assert.equal(cierre.esperado, 1690)
      assert.equal(cierre.diferencia, 0)
      await patch(`/caja/${idCaja}/cerrar`, { monto_final: 1690 }, 409)
      integridad(db)
      const plan = db.prepare("EXPLAIN QUERY PLAN SELECT * FROM movimientos_stock WHERE referencia_tipo = 'venta' AND referencia_id = ? AND tipo = 'salida'").all(mixta.venta_id)
      assert.ok(plan.some(fila => fila.detail.includes('idx_mov_referencia')))
    })

    await t.test('respaldos simultáneos conservan copias independientes y legibles', async () => {
      const [a, b] = await Promise.all([enviar('/respaldos', {}), enviar('/respaldos', {})])
      assert.notEqual(a.archivo, b.archivo)
      for (const respaldo of [a, b]) {
        const snapshot = new Database(path.join(copia, 'backups', respaldo.archivo), { readonly: true, fileMustExist: true })
        try {
          integridad(snapshot)
          assert.equal(snapshot.prepare('SELECT COUNT(*) FROM ventas').pluck().get(), 3)
        } finally { snapshot.close() }
      }
      const nombreVacio = 'base-ajena.db'
      const ajena = new Database(path.join(copia, 'backups', nombreVacio))
      ajena.exec('CREATE TABLE prueba (id INTEGER PRIMARY KEY)')
      ajena.close()
      await enviar(`/respaldos/restaurar/${nombreVacio}`, {}, 500)
      assert.equal((await api('/productos')).length, 2)
      const directorio = path.join(copia, 'backups')
      const apartado = directorio + '-prueba'
      fs.renameSync(directorio, apartado)
      try {
        fs.writeFileSync(directorio, 'directorio no disponible')
        await enviar('/respaldos', {}, 500)
      } finally {
        if (fs.existsSync(directorio)) fs.unlinkSync(directorio)
        fs.renameSync(apartado, directorio)
      }
      integridad(db)
    })
  } finally {
    if (db?.open) db.close()
    const limite = setTimeout(() => backend.kill(), 5000)
    if (backend.connected) backend.disconnect()
    try { await finalizado } finally { clearTimeout(limite) }
  }
})

test('migraciones repetibles en SQLite y respaldo con cambios pendientes en WAL', { timeout: 15000 }, async t => {
  const { raiz, copia, entorno, rutaDb } = preparar(t)
  const migracion = () => ejecutar(process.execPath, ['migrations/001_mejoras.js'], { cwd: copia, env: entorno, timeout: 5000 })
  const scripts = path.join(raiz, 'scripts')
  fs.mkdirSync(scripts)
  for (const script of ['migrar-produccion.js', 'migrar-presentaciones.js'])
    fs.copyFileSync(path.join(servidor, '..', 'scripts', script), path.join(scripts, script))
  await migracion()
  const db = new Database(rutaDb, { fileMustExist: true })
  try {
    db.exec("DROP INDEX idx_ventas_fiado; ALTER TABLE ventas DROP COLUMN fiado_pagada; ALTER TABLE productos DROP COLUMN unidad_base")
    await migracion()
    await migracion()
    assert.ok(db.pragma('table_info(productos)').some(c => c.name === 'unidad_base'))
    assert.ok(db.pragma('index_list(ventas)').some(i => i.name === 'idx_ventas_fiado'))
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.pragma('wal_autocheckpoint = 0')
    db.exec("INSERT INTO productos (nombre, precio_venta) VALUES ('Pendiente en WAL', 100)")
    assert.ok(fs.statSync(rutaDb + '-wal').size > 0)
    const externa = script => ejecutar(process.execPath, [path.join(scripts, script), rutaDb], {
      cwd: raiz, env: entorno, timeout: 5000
    })
    await externa('migrar-produccion.js')
    await externa('migrar-produccion.js')
    await externa('migrar-presentaciones.js')
    const respaldos = fs.readdirSync(copia).filter(n => n.endsWith('.db.bak'))
    assert.equal(respaldos.length, 2)
    for (const archivo of respaldos) {
      const snapshot = new Database(path.join(copia, archivo), { readonly: true, fileMustExist: true })
      try {
        integridad(snapshot)
        assert.equal(snapshot.prepare('SELECT nombre FROM productos').pluck().get(), 'Pendiente en WAL')
      } finally { snapshot.close() }
    }
    assert.equal(db.prepare('SELECT COUNT(*) FROM presentaciones_producto').pluck().get(), 1)
    db.exec(`
      INSERT INTO productos (nombre, precio_venta) VALUES ('Inserción para rollback', 100);
      CREATE TRIGGER prueba_fallo_migracion BEFORE INSERT ON presentaciones_producto
      BEGIN SELECT RAISE(ABORT, 'fallo sintético de migración'); END;
    `)
    await assert.rejects(externa('migrar-produccion.js'), /fallo sintético de migración/)
    assert.equal(db.prepare('SELECT COUNT(*) FROM productos').pluck().get(), 2)
    assert.equal(db.prepare('SELECT COUNT(*) FROM presentaciones_producto').pluck().get(), 1)
    assert.equal(fs.readdirSync(copia).filter(n => n.endsWith('.db.bak')).length, 3)
    integridad(db)
  } finally { db.close() }
})
