const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const { once } = require('node:events')
const { after, before, test } = require('node:test')
const { setTimeout: esperar } = require('node:timers/promises')
const { ejecutar } = require('./actualizar-produccion')
const Database = require('../server/node_modules/better-sqlite3')
const { init } = require('../server/db')

const repositorio = path.join(__dirname, '..')
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'pruebas-actualizacion-adai-'))
const instalacion = path.join(raiz, 'local-sintetico')
const servidor = path.join(instalacion, 'server')
const archivo = path.join(servidor, 'adai.db')
const activa = path.join(servidor, 'recuperacion-actualizacion', 'activa.json')
const dependencias = ['server/node_modules', 'client/node_modules', 'client/dist']
const sintesis = 'fixture actualizador'
let configuracion, origen, candidato, noArranca, codigo, pidPrueba
let ocupada

function git(...args) {
  const res = spawnSync('git', ['-C', instalacion, ...args], { encoding: 'utf8', windowsHide: true })
  assert.equal(res.status, 0, res.stderr || res.stdout || res.error?.message)
  return res.stdout.trim()
}

function base(ejecutarConsulta) {
  const db = new Database(archivo, { fileMustExist: true })
  try { return ejecutarConsulta(db) } finally { db.close() }
}

function dejarCambioEnWal() {
  base(db => db.prepare('UPDATE clientes SET telefono = NULL').run())
  const programa = `
    const DB = require(process.argv[1])
    const db = new DB(process.argv[2], { fileMustExist: true })
    if (db.pragma('journal_mode = WAL', { simple: true }) !== 'wal') process.exit(2)
    db.pragma('wal_autocheckpoint = 0')
    db.prepare("UPDATE clientes SET telefono = '123456'").run()
    process.exit(0)
  `
  const resultado = spawnSync(process.execPath, ['-e', programa, require.resolve('../server/node_modules/better-sqlite3'), archivo],
    { encoding: 'utf8', windowsHide: true })
  assert.equal(resultado.status, 0, resultado.stderr || resultado.error?.message)
  assert.ok(fs.statSync(archivo + '-wal').size > 32)
  const soloArchivo = path.join(raiz, 'sin-wal-' + process.hrtime.bigint() + '.db')
  fs.copyFileSync(archivo, soloArchivo)
  const copia = new Database(soloArchivo, { fileMustExist: true })
  try { assert.equal(copia.prepare('SELECT telefono FROM clientes').pluck().get(), null) } finally { copia.close() }
}

function comprobarRespaldoFinal(etapa) {
  const final = path.join(etapa, 'respaldo-final.db')
  assert.ok(fs.existsSync(final))
  const respaldo = new Database(final, { readonly: true, fileMustExist: true })
  try {
    assert.equal(respaldo.pragma('journal_mode', { simple: true }), 'delete')
    assert.equal(respaldo.pragma('integrity_check', { simple: true }), 'ok')
    assert.equal(respaldo.prepare('SELECT telefono FROM clientes').pluck().get(), '123456')
  } finally { respaldo.close() }
  for (const sufijo of ['-wal', '-shm', '-journal']) assert.equal(fs.existsSync(final + sufijo), false)
}

function preparar() {
  const etapa = fs.mkdtempSync(path.join(raiz, '.adai-actualizacion-'))
  dependencias.forEach((nombre, i) =>
    fs.cpSync(path.join(codigo, nombre), path.join(etapa, 'preparada-' + i), { recursive: true, verbatimSymlinks: true }))
  return etapa
}

const cambiarVersion = ref => git('checkout', '--quiet', '--detach', ref)
const datos = version => ({ instalado: origen, candidato: version, configuracion })

async function invocar(etapa, version, accion = 'Apply', corte = '') {
  const entrada = path.join(etapa, 'entrada-prueba.json')
  const ejecutor = path.join(etapa, 'ejecutor-prueba.cjs')
  fs.writeFileSync(entrada, JSON.stringify({ instalacion, etapa, codigo, datos: datos(version), accion, corte }))
  fs.writeFileSync(ejecutor, [
    "const { aplicar, ejecutar } = require(" + JSON.stringify(path.join(__dirname, 'actualizar-produccion.js')) + ")",
    "const { instalacion, etapa, codigo, datos, accion, corte } = require(" + JSON.stringify(entrada) + ")",
    "const fase = (nombre, extra) => {",
    "  console.log(JSON.stringify({ nombre, ...extra }))",
    "  if (nombre === corte) process.exit(85)",
    "}",
    "const resultado = accion === 'Apply' ? aplicar(instalacion, etapa, codigo, datos, fase)",
    "  : ejecutar('Recover', instalacion, '-', undefined, datos.instalado)",
    "resultado.catch(err => { console.error(err.message); process.exitCode = 1 })"
  ].join('\n'))
  const proceso = spawn(process.execPath, [ejecutor], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let stdout = '', stderr = ''
  proceso.stdout.on('data', chunk => { stdout += chunk })
  proceso.stderr.on('data', chunk => { stderr += chunk })
  const [codigoSalida] = await once(proceso, 'close')
  return { codigoSalida, stderr, pasos: stdout.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse) }
}

function invocarPublico(modo, ...opciones) {
  if (process.platform !== 'win32') return ejecutar(modo, instalacion, candidato,
    modo === 'DryRun' ? opciones[1] : undefined, modo === 'Apply' ? candidato : undefined)

  const script = path.join(__dirname, 'actualizar-produccion.ps1')
  const salida = path.join(raiz, modo + '.stdout')
  const errores = path.join(raiz, modo + '.stderr')
  const stdout = fs.openSync(salida, 'w')
  const stderr = fs.openSync(errores, 'w')
  let resultado
  try {
    // El servidor confirmado puede sobrevivir a PowerShell. Los archivos evitan esperar
    // el cierre de las tuberías heredadas de la consola en Windows.
    resultado = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-' + modo, '-Instalacion', instalacion, '-Candidato', candidato, ...opciones],
    { stdio: ['ignore', stdout, stderr], windowsHide: true, timeout: 180000 })
  } finally {
    fs.closeSync(stdout)
    fs.closeSync(stderr)
  }
  const mensaje = fs.readFileSync(salida, 'utf8')
  assert.equal(resultado.status, 0, fs.readFileSync(errores, 'utf8') || mensaje || resultado.error?.message)
  return JSON.parse(mensaje)
}

before(async () => {
  fs.mkdirSync(instalacion)
  git('clone', '--quiet', '--local', '--no-hardlinks', repositorio, '.')
  assert.equal(fs.existsSync(archivo), false)
  assert.equal(fs.existsSync(path.join(servidor, '.env')), false)
  for (const nombre of ['server/index.js', 'scripts/actualizar-produccion.js', 'scripts/actualizar-produccion.ps1']) {
    fs.copyFileSync(path.join(repositorio, nombre), path.join(instalacion, nombre))
  }
  git('add', '--', 'server/index.js', 'scripts/actualizar-produccion.js', 'scripts/actualizar-produccion.ps1')
  git('-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.test', 'commit', '--quiet', '--allow-empty', '-m', 'fixture con barrera')
  origen = git('rev-parse', 'HEAD')
  fs.appendFileSync(path.join(instalacion, 'README.md'), '\nCandidata sintética.\n')
  git('add', '--', 'README.md')
  git('-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.test', 'commit', '--quiet', '-m', 'fixture candidata')
  candidato = git('rev-parse', 'HEAD')
  const index = path.join(servidor, 'index.js')
  fs.writeFileSync(index, "if (process.env.ADAI_ACTUALIZACION_TOKEN) process.exit(12)\n" + fs.readFileSync(index, 'utf8'))
  git('add', '--', 'server/index.js')
  git('-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.test', 'commit', '--quiet', '-m', 'fixture fallo de arranque')
  noArranca = git('rev-parse', 'HEAD')
  cambiarVersion(origen)
  // El candidato preparado reside en otra carpeta y conserva sus dependencias.
  codigo = path.join(raiz, 'candidato-preparado')
  fs.cpSync(path.join(repositorio, 'scripts'), path.join(codigo, 'scripts'), { recursive: true })
  fs.mkdirSync(path.join(codigo, 'server'), { recursive: true })
  for (const f of ['db.js', 'utils', 'migrations']) fs.cpSync(path.join(repositorio, 'server', f), path.join(codigo, 'server', f), { recursive: true })
  for (const dir of dependencias) {
    for (const destino of [instalacion, codigo]) {
      if (dir === 'client/node_modules') {
        fs.mkdirSync(path.join(destino, dir), { recursive: true })
        continue
      }
      fs.cpSync(path.join(repositorio, dir), path.join(destino, dir), { recursive: true, verbatimSymlinks: true })
    }
  }
  const socket = net.createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  configuracion = { PORT: String(socket.address().port), JWT_SECRET: 'secreto-sintetico-para-el-test', ADAI_ACTUALIZACION_BIND: '127.0.0.1' }
  await new Promise(resolve => socket.close(resolve))
  fs.writeFileSync(path.join(servidor, '.env'), Object.entries(configuracion).map(par => par.join('=')).join('\n'))
  const db = new Database(archivo)
  try {
    db.pragma('foreign_keys = ON')
    init(db)
    db.prepare('INSERT INTO clientes (nombre) VALUES (?)').run(sintesis)
  } finally { db.close() }
})

after(async () => {
  if (ocupada?.open) ocupada.close()
  if (pidPrueba) {
    try { process.kill(pidPrueba) } catch (err) { if (err.code !== 'ESRCH') throw err }
    await esperar(500)
  }
  assert.equal(path.dirname(raiz), os.tmpdir())
  fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
})

test('Check valida hash exacto y rechaza Apply sin autorización', async () => {
  const check = await invocarPublico('Check')
  assert.equal(check.instalado, origen)
  assert.equal(check.candidato, candidato)
  assert.equal(check.configuracion_valida, true)
  assert.equal(check.barrera_instalada, true)
  assert.equal(check.base_local_disponible, true)
  assert.equal(check.puerto_en_uso, false)
  await assert.rejects(ejecutar('Check', instalacion, 'HEAD'), /hash completo/)
  await assert.rejects(ejecutar('Apply', instalacion, candidato), /confirmar exactamente/)
})

test('DryRun prepara la candidata con lockfiles y concilia un snapshot sin cambiar la instalación', async () => {
  const copia = path.join(raiz, 'respaldo-dry-run.db')
  const db = new Database(archivo, { readonly: true, fileMustExist: true })
  try { await db.backup(copia) } finally { db.close() }
  const antes = fs.readFileSync(copia)
  const resultado = await invocarPublico('DryRun', '-Copia', copia)
  assert.equal(resultado.estado, 'compatible', resultado.informe)
  const conciliacion = JSON.parse(fs.readFileSync(path.join(path.dirname(resultado.informe), 'ensayo.json')))
  assert.equal(conciliacion.rollback_verificado, true)
  assert.deepEqual(conciliacion.inesperadas, [])
  assert.deepEqual(fs.readFileSync(copia), antes)
  assert.equal(git('rev-parse', 'HEAD'), origen)
  assert.equal(fs.existsSync(activa), false)
  assert.equal(base(db => db.prepare('SELECT nombre FROM clientes').pluck().get()), sintesis)
})

test('Apply bloquea otra actualización y rechaza una caja abierta', async () => {
  ocupada = require('../server/utils/instancia.unica').adquirirInstancia(servidor)
  const etapa = preparar()
  assert.match((await invocar(etapa, candidato)).stderr, /locked|busy/i)
  ocupada.close()
  base(db => db.prepare("INSERT INTO caja (estado, monto_inicial) VALUES ('abierta', 0)").run())
  assert.match((await invocar(etapa, candidato)).stderr, /Cerrá la caja/)
  assert.equal(git('rev-parse', 'HEAD'), origen)
  assert.equal(fs.existsSync(activa), false)
  assert.equal(base(db => db.prepare("SELECT COUNT(*) FROM caja WHERE estado='abierta'").pluck().get()), 1)
  base(db => db.prepare("UPDATE caja SET estado='cerrada'").run())
})

test('Apply revierte código, base y binarios ante un fallo de arranque', async () => {
  const etapa = preparar()
  assert.match((await invocar(etapa, noArranca)).stderr, /no pudo arrancar/)
  assert.equal(git('rev-parse', 'HEAD'), origen)
  assert.equal(fs.existsSync(activa), false)
  assert.ok(fs.existsSync(path.join(etapa, 'diario-revertido.json')))
  assert.equal(base(db => db.prepare('SELECT nombre FROM clientes').pluck().get()), sintesis)
  assert.equal(base(db => db.pragma('integrity_check', { simple: true })), 'ok')
})

test('Apply cancela una migración con diferencias inesperadas antes de activar la versión', async () => {
  const nuevoEnsayo = path.join(codigo, 'scripts', 'ensayar-migracion.js')
  const anterior = fs.readFileSync(nuevoEnsayo, 'utf8')
  assert.match(anterior, /init\(destino\)/)
  fs.writeFileSync(nuevoEnsayo, anterior.replaceAll('init(destino)', `init(destino)
      destino.exec("UPDATE clientes SET nombre = 'Deriva sintética'")`))
  const etapa = preparar()
  try {
    const resultado = await invocar(etapa, candidato)
    assert.notEqual(resultado.codigoSalida, 0)
    assert.match(resultado.stderr, /Ensayo SQLite/)
    const conciliacion = resultado.pasos.find(paso => paso.nombre === 'conciliación evaluada')
    assert.equal(conciliacion.estado, 'incompatible')
    assert.equal(path.dirname(conciliacion.ensayo), etapa)
    assert.match(JSON.parse(fs.readFileSync(conciliacion.ensayo)).inesperadas.join(' '), /contenido de clientes/)
    assert.equal(git('rev-parse', 'HEAD'), origen)
    assert.equal(fs.existsSync(activa), false)
    assert.equal(base(db => db.prepare('SELECT nombre FROM clientes').pluck().get()), sintesis)
  } finally {
    fs.writeFileSync(nuevoEnsayo, anterior)
  }
})

test('Apply revierte si el build servido carece de un recurso válido', async () => {
  const etapa = preparar()
  fs.writeFileSync(path.join(etapa, 'preparada-2', 'index.html'),
    '<!doctype html><script type="module" src="/assets/recurso-ausente.js"></script>')
  const resultado = await invocar(etapa, candidato)
  assert.notEqual(resultado.codigoSalida, 0)
  assert.match(resultado.stderr, /controles HTTP y del build/)
  assert.equal(git('rev-parse', 'HEAD'), origen)
  assert.equal(fs.existsSync(activa), false)
  assert.ok(fs.existsSync(path.join(etapa, 'diario-revertido.json')))
  assert.equal(base(db => db.prepare('SELECT nombre FROM clientes').pluck().get()), sintesis)
})

test('Recover repone una actualización interrumpida después del ping controlado', async () => {
  const etapa = preparar()
  fs.symlinkSync(codigo, path.join(etapa, 'version'), process.platform === 'win32' ? 'junction' : 'dir')
  dejarCambioEnWal()
  const resultado = await invocar(etapa, candidato, 'Apply', 'controles HTTP aprobados')
  assert.equal(resultado.codigoSalida, 85, resultado.stderr)
  comprobarRespaldoFinal(etapa)
  assert.equal(fs.existsSync(activa), true)
  assert.equal(git('rev-parse', 'HEAD'), candidato)
  // El candidato termina al perder el canal y su reserva queda disponible.
  for (let intento = 0; intento < 25; intento++) {
    const recuperacion = await invocar(etapa, candidato, 'Recover')
    if (recuperacion.codigoSalida === 0) break
    assert.match(recuperacion.stderr, /Detené normalmente/)
    assert.ok(intento < 24, recuperacion.stderr)
    await esperar(200)
  }
  assert.equal(git('rev-parse', 'HEAD'), origen)
  assert.equal(fs.existsSync(activa), false)
  assert.equal(base(db => db.prepare('SELECT nombre FROM clientes').pluck().get()), sintesis)
  assert.equal(base(db => db.prepare('SELECT telefono FROM clientes').pluck().get()), '123456')
})

test('Apply confirma después del ping y del build y protege datos nuevos', async () => {
  dejarCambioEnWal()
  const resultado = await invocarPublico('Apply', '-Confirmar', candidato)
  const informe = JSON.parse(fs.readFileSync(resultado.informe, 'utf8'))
  pidPrueba = informe.fases.find(p => p.nombre === 'arranque controlado')?.pid
  assert.equal(resultado.estado, 'confirmada', informe.error)
  const etapa = path.dirname(resultado.informe)
  assert.ok(informe.fases.some(p => p.nombre === 'controles HTTP aprobados'))
  comprobarRespaldoFinal(etapa)
  assert.ok(fs.existsSync(path.join(etapa, 'diario-confirmado.json')))
  assert.equal(git('rev-parse', 'HEAD'), candidato)
  const ping = await fetch('http://127.0.0.1:' + configuracion.PORT + '/api/ping')
  assert.equal(ping.status, 200)
  assert.equal(base(db => db.prepare('SELECT telefono FROM clientes').pluck().get()), '123456')
  base(db => db.prepare('INSERT INTO clientes (nombre) VALUES (?)').run('Operación posterior'))
  await assert.rejects(ejecutar('Recover', instalacion, '-', undefined, origen), /No hay una actualización pendiente/)
  assert.equal(base(db => db.prepare('SELECT COUNT(*) FROM clientes').pluck().get()), 2)
  assert.deepEqual(base(db => db.pragma('foreign_key_check')), [])
})
