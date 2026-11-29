const assert = require('node:assert/strict')
const { test } = require('node:test')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const Database = require('better-sqlite3')

const codigo = resolve(__dirname, '..')
const entorno = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
  NODE_PATH: join(codigo, 'node_modules'), TZ: 'America/Asuncion' }

const preparar = t => {
  const raiz = mkdtempSync(join(tmpdir(), 'adai-recuperacion-test-'))
  for (const nombre of ['db.js', 'utils']) {
    cpSync(join(codigo, nombre), join(raiz, nombre), { recursive: true })
  }
  assert.equal(existsSync(join(raiz, 'adai.db')), false)
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 5 }))
  return raiz
}

const proceso = (raiz, script, args = []) => {
  const hijo = spawn(process.execPath, [script, ...args], {
    cwd: raiz, env: entorno, stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  })
  let log = ''
  hijo.stdout.on('data', data => { log += data })
  hijo.stderr.on('data', data => { log += data })
  const salida = once(hijo, 'exit')
  return { hijo, salida, log: () => log }
}

test('A22: exclusión previa a SQLite operativo entre procesos y liberación tras terminación abrupta', { timeout: 12000 }, async t => {
  const raiz = preparar(t)
  writeFileSync(join(raiz, 'contendiente.cjs'), `
    const fs = require('node:fs')
    const adquirir = require('./utils/instancia.unica').adquirirInstancia
    process.send('listo')
    process.on('message', () => {
      let reserva
      try { reserva = adquirir(__dirname) } catch { process.exit(4) }
      fs.appendFileSync('escrituras-sinteticas', String(process.pid) + '\\n')
      process.send('adquirido')
      process.once('disconnect', () => { reserva.close(); process.exit() })
    })
  `)
  const procesos = Array.from({ length: 5 }, () => proceso(raiz, 'contendiente.cjs'))
  t.after(() => {
    for (const { hijo } of procesos) if (hijo.exitCode == null && hijo.signalCode == null) hijo.kill()
  })
  await Promise.all(procesos.map(p => once(p.hijo, 'message', { signal: AbortSignal.timeout(5000) })))
  const intento = p => Promise.race([
    once(p.hijo, 'message', { signal: AbortSignal.timeout(5000) }).then(([m]) => m),
    p.salida.then(([estado]) => estado)
  ])
  const intentos = procesos.map(intento)
  procesos.forEach(p => p.hijo.send('competir'))
  const resultados = await Promise.all(intentos)
  assert.equal(resultados.filter(x => x === 'adquirido').length, 1)
  assert.equal(resultados.filter(x => x === 4).length, 4)
  assert.equal(require('node:fs').readFileSync(join(raiz, 'escrituras-sinteticas'), 'utf8').trim().split('\n').length, 1)
  const ganador = procesos[resultados.indexOf('adquirido')]
  ganador.hijo.kill()
  await ganador.salida
  const siguiente = proceso(raiz, 'contendiente.cjs')
  procesos.push(siguiente)
  await once(siguiente.hijo, 'message', { signal: AbortSignal.timeout(5000) })
  const adquirido = intento(siguiente)
  siguiente.hijo.send('competir')
  assert.equal(await adquirido, 'adquirido')
  siguiente.hijo.disconnect()
  assert.equal((await siguiente.salida)[0], 0)
})

for (const fase of ['base-original-preservada', 'candidata-instalada']) {
  test('A21: reversión automática tras interrupción en ' + fase, { timeout: 10000 }, async t => {
    const raiz = preparar(t)
    writeFileSync(join(raiz, 'preparar.cjs'), `
      const { db, init } = require('./db')
      const fs = require('node:fs')
      const r = require('./utils/recuperacion')
      const ruta = require('node:path').join(__dirname, 'adai.db')
      init()
      db.exec("INSERT INTO categorias (nombre) VALUES ('Original')")
      fs.mkdirSync(r.carpetaActiva(ruta))
      ;(async () => {
        const candidata = r.archivoCandidato(ruta)
        await db.backup(candidata)
        db.close()
        const otro = new (require('better-sqlite3'))(candidata)
        otro.pragma('journal_mode = DELETE')
        otro.exec("UPDATE categorias SET nombre = 'Candidata'")
        otro.close()
        r.instalar(ruta, fase => { if (fase === process.argv[2]) process.exit(9) })
      })().catch(err => { console.error(err.message); process.exitCode = 1 })
    `)
    const fallo = proceso(raiz, 'preparar.cjs', [fase])
    assert.equal((await fallo.salida)[0], 9, fallo.log())
    const ruta = join(raiz, 'adai.db')
    const r = require('../utils/recuperacion')
    assert.ok(existsSync(join(raiz, 'recuperacion-activa')))
    r.recuperarPendiente(ruta)
    assert.equal(r.recuperarPendiente(ruta), undefined)
    const db = new Database(ruta, { readonly: true, fileMustExist: true })
    try {
      assert.equal(db.prepare('SELECT nombre FROM categorias').pluck().get(), 'Original')
      assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
      assert.deepEqual(db.pragma('foreign_key_check'), [])
    } finally { db.close() }
    assert.ok(readdirSync(raiz).some(nombre => nombre.startsWith('recuperacion-revertida-')))
  })
}

test('A21: rechaza esquema incompleto y excluye lectores externos durante mantenimiento', t => {
  const raiz = preparar(t)
  const ruta = join(raiz, 'parcial.db')
  const db = new Database(ruta)
  db.exec('CREATE TABLE ventas (id INTEGER, total INTEGER, estado TEXT)')
  db.close()
  assert.throws(() => require('../utils/recuperacion').verificar(ruta), /incompatible/)
  const reservar = require('../utils/exclusion-mantenimiento')
  const lector = reservar(raiz)
  try { assert.throws(() => reservar(raiz, true), /locked/i) } finally { lector.close() }
  const exclusivo = reservar(raiz, true)
  try { assert.throws(() => reservar(raiz), /locked/i) } finally { exclusivo.close() }
})
