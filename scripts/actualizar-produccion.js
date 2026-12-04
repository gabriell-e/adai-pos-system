const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const { tmpdir } = require('node:os')
const { createHash, randomUUID } = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: esperar } = require('node:timers/promises')

const raiz = path.resolve(__dirname, '..')
const paquetes = ['server/node_modules', 'client/node_modules', 'client/dist']
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i
const existe = fs.existsSync
const rutaActiva = instalacion => path.join(instalacion, 'server', 'recuperacion-actualizacion', 'activa.json')
const exigir = (valida, mensaje) => { if (!valida) throw Error(mensaje) }

function comando(fase, programa, args, cwd, opciones = {}, salidas = [0]) {
  const resultado = spawnSync(programa, args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 600000, ...opciones })
  exigir(salidas.includes(resultado.status), fase + ' falló (salida ' + (resultado.status ?? resultado.error?.code ?? 'desconocida') + ')')
  return resultado.stdout.trim()
}

const git = (cwd, ...args) => comando('Git ' + args[0], 'git', args, cwd)
function npm(cwd, carpeta, ...args) {
  if (process.platform === 'win32') {
    const linea = ['npm.cmd', '--prefix', carpeta, ...args].join(' ')
    return comando(carpeta + ' ' + args.join(' '), process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', linea], cwd)
  }
  return comando(carpeta + ' ' + args.join(' '), 'npm', ['--prefix', carpeta, ...args], cwd)
}

const versionNpm = () => process.platform === 'win32'
  ? comando('npm', process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm.cmd --version'], raiz)
  : comando('npm', 'npm', ['--version'], raiz)

const guardar = (archivo, contenido) => {
  const temporal = archivo + '.' + randomUUID()
  fs.writeFileSync(temporal, JSON.stringify(contenido, null, 2), { flag: 'wx', mode: 0o600, flush: true })
  fs.renameSync(temporal, archivo)
}

const libre = directorio => {
  const { bsize, bavail } = fs.statfsSync(directorio, { bigint: true })
  return bsize * bavail
}

const directorioLocal = archivo => {
  const info = fs.lstatSync(archivo)
  exigir(info.isDirectory() && !info.isSymbolicLink(), 'Directorio inválido o redirigido: ' + archivo)
}

const archivoLocal = archivo => {
  const info = fs.lstatSync(archivo, { throwIfNoEntry: false })
  return Boolean(info?.isFile() && !info.isSymbolicLink())
}

function consultar(raizInstalada, candidato) {
  const tope = git(raizInstalada, 'rev-parse', '--show-toplevel')
  exigir(fs.realpathSync(tope) === raizInstalada, 'Indicá la raíz exacta del repositorio de instalación')
  const instalado = git(raizInstalada, 'rev-parse', 'HEAD')
  const sucio = Boolean(git(raizInstalada, 'status', '--porcelain', '--untracked-files=all'))
  exigir(sha.test(candidato), 'Indicá el hash completo de una versión candidata ya disponible en Git')
  const resuelto = git(raizInstalada, 'rev-parse', '--verify', candidato + '^{commit}')
  exigir(candidato.toLowerCase() === resuelto, 'La candidata debe identificar un commit exacto')
  exigir(Number(process.versions.node.split('.')[0]) >= 24, 'La actualización requiere Node.js 24 o posterior')
  exigir(!existe(rutaActiva(raizInstalada)), 'Hay una actualización pendiente; usá Recover')
  const dotenv = path.join(raizInstalada, 'server', 'node_modules', 'dotenv')
  const envPath = path.join(raizInstalada, 'server', '.env')
  const configuracion = existe(envPath) && existe(dotenv) ? require(dotenv).parse(fs.readFileSync(envPath)) : {}
  const puerto = Number(configuracion.PORT)
  const configurada = Boolean(configuracion.JWT_SECRET?.trim() && !['tu_secreto_aqui', 'adai_secret_dev', 'cambiar_por_clave_segura']
    .includes(configuracion.JWT_SECRET.trim()) && Number.isInteger(puerto) && puerto > 0 && puerto <= 65535)
  const disponible = libre(path.dirname(raizInstalada))
  const archivoDb = path.join(raizInstalada, 'server', 'adai.db')
  const bytesDb = existe(archivoDb) ? fs.statSync(archivoDb, { bigint: true }).size : 0n
  const wal = existe(archivoDb + '-wal') ? fs.statSync(archivoDb + '-wal', { bigint: true }).size : 0n
  const minimo = 2_000_000_000n + (bytesDb + wal) * 10n
  const entrada = path.join(raizInstalada, 'server/index.js')
  const barrera = archivoLocal(entrada) && fs.readFileSync(entrada, 'utf8').includes('ADAI_ACTUALIZACION_TOKEN')
  return { instalado, candidato: resuelto, sucio, configurada, configuracion, puerto, disponible, minimo, barrera,
    baseDisponible: archivoLocal(archivoDb) }
}

const preparar = (instalacion, etapa, version) => {
  git(etapa, 'clone', '--local', '--no-hardlinks', '--no-checkout', '--', instalacion, 'version')
  const codigo = path.join(etapa, 'version')
  git(codigo, 'checkout', '--quiet', '--detach', version)
  exigir(existe(path.join(codigo, 'scripts', 'ensayar-migracion.js')), 'La candidata no incluye el ensayo de migración')
  npm(codigo, 'client', 'ci', '--engine-strict', '--no-audit', '--no-fund')
  npm(codigo, 'server', 'ci', '--engine-strict', '--no-audit', '--no-fund')
  npm(codigo, 'client', 'run', 'lint')
  npm(codigo, 'client', 'run', 'build')
  npm(codigo, 'server', 'test')
  return codigo
}

function ensayo(codigo, copia, etapa) {
  const temporal = path.join(etapa, 'conciliacion')
  fs.mkdirSync(temporal)
  const salida = comando('Ensayo SQLite', process.execPath, ['scripts/ensayar-migracion.js', '--copia', copia], codigo,
    { env: { ...process.env, TEMP: temporal, TMP: temporal, TMPDIR: temporal } }, [0, 1])
  exigir(salida.includes('{'), 'Ensayo SQLite falló antes de generar el informe')
  const veredicto = JSON.parse(salida.slice(salida.indexOf('{')))
  const destino = path.join(etapa, 'ensayo.json')
  fs.copyFileSync(veredicto.informe, destino, fs.constants.COPYFILE_EXCL)
  return { estado: veredicto.estado, informe: destino, rollback: veredicto.rollback_verificado,
    migrada: path.join(path.dirname(veredicto.informe), 'migrada.db') }
}

function reservas(codigo, servidor) {
  const instancia = require(path.join(codigo, 'server/utils/instancia.unica')).adquirirInstancia(servidor)
  try {
    const mantenimiento = require(path.join(codigo, 'server/utils/exclusion-mantenimiento'))(servidor, true)
    return () => { mantenimiento.close(); instancia.close() }
  } catch (err) {
    instancia.close()
    throw err
  }
}

function instalarCopia(archivo, origen, recuperacion, actual = true) {
  exigir(!existe(recuperacion.carpetaActiva(archivo)), 'Hay una restauración SQLite pendiente')
  fs.mkdirSync(recuperacion.carpetaActiva(archivo))
  const candidata = recuperacion.archivoCandidato(archivo)
  fs.copyFileSync(origen, candidata, fs.constants.COPYFILE_EXCL)
  recuperacion.sincronizar(candidata)
  recuperacion.verificar(candidata, { actual })
  return recuperacion.instalar(archivo, undefined, { actual })
}

const volverArchivos = (instalacion, etapa) => {
  for (const [i, relativa] of paquetes.entries()) {
    const anterior = path.join(etapa, 'anterior-' + i)
    const vigente = path.join(instalacion, relativa)
    if (!existe(anterior)) continue
    if (existe(vigente)) fs.renameSync(vigente, path.join(etapa, 'fallida-' + i))
    fs.renameSync(anterior, vigente)
  }
}

function reponer(estado, activa, codigo) {
  const { instalacion, etapa, instalado, candidato, rama } = estado
  const servidor = path.join(instalacion, 'server')
  const actual = git(instalacion, 'rev-parse', 'HEAD')
  exigir([instalado, candidato].includes(actual), 'La versión cambió fuera del actualizador')
  if (rama) exigir(git(instalacion, 'rev-parse', rama) === instalado, 'La rama de origen cambió')
  const liberar = reservas(codigo, servidor)
  try {
    exigir(existe(activa) && JSON.parse(fs.readFileSync(activa, 'utf8')).token === estado.token,
      'El diario cambió o la actualización ya fue confirmada')
    const recuperacion = require(path.join(codigo, 'server/utils/recuperacion'))
    const archivo = path.join(servidor, 'adai.db')
    if (existe(path.join(etapa, 'mutacion'))) {
      recuperacion.recuperarPendiente(archivo, { actual: false })
      instalarCopia(archivo, path.join(etapa, 'respaldo-final.db'), recuperacion, false)
    }
    volverArchivos(instalacion, etapa)
    git(instalacion, 'checkout', '--quiet', '--no-overwrite-ignore', ...(rama ? [rama] : ['--detach', instalado]))
    fs.renameSync(activa, path.join(etapa, 'diario-revertido.json'))
  } finally { liberar() }
}

async function iniciar(servidor, estado, configuracion, iniciado) {
  const hijo = spawn(process.execPath, ['index.js'], {
    cwd: servidor, windowsHide: true, detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: { ...process.env, ...configuracion, NODE_ENV: 'production', ADAI_ACTUALIZACION_TOKEN: estado.token }
  })
  hijo.on('error', () => {})
  iniciado(hijo)
  const origen = 'http://127.0.0.1:' + configuracion.PORT
  for (let i = 0; i < 30; i++) {
    exigir(hijo.exitCode === null && hijo.signalCode === null && hijo.pid, 'El servidor candidato no pudo arrancar')
    try {
      const respuesta = await fetch(origen + '/api/ping', { headers: { 'X-ADAI-Verificacion': estado.token }, signal: AbortSignal.timeout(500) })
      const control = await fetch(origen + '/api/ping', { signal: AbortSignal.timeout(500) })
      const html = await fetch(origen + '/', { signal: AbortSignal.timeout(500) })
      const recurso = (await html.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
      if (respuesta.ok && (await respuesta.json()).candidato === estado.candidato && control.status === 503 && html.ok && recurso) {
        const js = await fetch(origen + recurso, { signal: AbortSignal.timeout(500) })
        if (js.ok && /javascript/i.test(js.headers.get('content-type') ?? '')) return
      }
    } catch (_) { /* El servidor todavía puede estar arrancando. */ }
    await esperar(500)
  }
  throw Error('El servidor candidato no pasó los controles HTTP y del build')
}

async function aplicar(instalacion, etapa, codigo, datos, fase) {
  const servidor = path.join(instalacion, 'server')
  const archivo = path.join(servidor, 'adai.db')
  const activa = rutaActiva(instalacion)
  const estado = { instalacion, etapa, instalado: datos.instalado, candidato: datos.candidato,
    rama: git(instalacion, 'branch', '--show-current'), token: randomUUID() }
  let liberar
  let hijo
  let diario = false
  try {
    liberar = reservas(codigo, servidor)
    exigir(!existe(activa) && git(instalacion, 'rev-parse', 'HEAD') === datos.instalado &&
      !git(instalacion, 'status', '--porcelain', '--untracked-files=all'), 'Cambió la instalación durante la preparación')
    fs.mkdirSync(path.dirname(activa), { recursive: true })
    directorioLocal(path.dirname(activa))
    // El enlace publica todo el diario de una vez y falla si existe otro.
    const preparado = path.join(etapa, 'diario-preparado.json')
    fs.writeFileSync(preparado, JSON.stringify(estado), { mode: 0o600, flag: 'wx', flush: true })
    fs.linkSync(preparado, activa)
    diario = true
    fase('escrituras bloqueadas')
    const recuperacion = require(path.join(codigo, 'server/utils/recuperacion'))
    exigir(!existe(recuperacion.carpetaActiva(archivo)), 'Hay una restauración SQLite pendiente')
    exigir(archivoLocal(archivo), 'La base debe ser un archivo local de la instalación')
    fs.accessSync(archivo, fs.constants.R_OK | fs.constants.W_OK)
    const Database = require(path.join(codigo, 'server/node_modules/better-sqlite3'))
    const db = new Database(archivo, { readonly: true, fileMustExist: true })
    const final = path.join(etapa, 'respaldo-final.db')
    try {
      exigir(!db.prepare("SELECT 1 FROM caja WHERE estado = 'abierta'").get(), 'Cerrá la caja con la versión anterior')
      await db.backup(final)
    } finally { db.close() }
    // El backup puede heredar el modo WAL. SQLite consolida el destino antes
    // de que la verificación de solo lectura pueda dejar archivos laterales.
    const respaldo = new Database(final, { fileMustExist: true })
    try {
      exigir(respaldo.pragma('journal_mode = DELETE', { simple: true }) === 'delete',
        'No se pudo consolidar el respaldo final en un solo archivo')
    } finally { respaldo.close() }
    recuperacion.sincronizar(final)
    recuperacion.verificar(final)
    exigir(!['-wal', '-shm', '-journal'].some(sufijo => existe(final + sufijo)),
      'El respaldo final verificado debe ser autónomo')
    fase('respaldo final verificado', { respaldo: final })
    const resultado = ensayo(codigo, final, etapa)
    fase('conciliación evaluada', { ensayo: resultado.informe, estado: resultado.estado })
    exigir(resultado.estado === 'compatible' && resultado.rollback, 'Ensayo SQLite final rechazado; consultá la conciliación')
    fs.writeFileSync(path.join(etapa, 'mutacion'), 'ADAI', { flag: 'wx', flush: true })
    const archivoAnterior = instalarCopia(archivo, resultado.migrada, recuperacion)
    fase('base migrada instalada', { archivo_anterior: archivoAnterior })
    git(instalacion, 'checkout', '--quiet', '--no-overwrite-ignore', '--detach', datos.candidato)
    for (const [i, relativa] of paquetes.entries()) {
      fs.renameSync(path.join(instalacion, relativa), path.join(etapa, 'anterior-' + i))
      fs.renameSync(path.join(etapa, 'preparada-' + i), path.join(instalacion, relativa))
    }
    fase('versión candidata instalada')
    liberar()
    liberar = null
    await iniciar(servidor, estado, datos.configuracion, proceso => {
      hijo = proceso
      fase('arranque controlado', { pid: proceso.pid })
    })
    fase('controles HTTP aprobados')
    exigir(hijo.exitCode === null && hijo.signalCode === null, 'La candidata se detuvo antes de habilitar el tráfico')
    // Retirar el diario admite tráfico. Desde este punto queda prohibido revertir datos automáticamente.
    fs.renameSync(activa, path.join(etapa, 'diario-confirmado.json'))
    diario = false
    hijo.channel?.unref()
    hijo.unref()
  } catch (err) {
    if (diario && hijo?.pid && hijo.exitCode === null && hijo.signalCode === null) {
      const salida = once(hijo, 'exit')
      hijo.kill()
      await salida
    }
    if (liberar) { liberar(); liberar = null }
    if (diario) {
      try { reponer(estado, activa, codigo); fase('revertida antes de admitir tráfico') }
      catch (_) { fase('recuperación pendiente', { diario: activa }) }
    }
    throw err
  } finally { if (liberar) liberar() }
}

const puertoEnUso = puerto => new Promise(resolve => {
  const socket = net.connect(puerto, '127.0.0.1')
  const terminar = resultado => { socket.destroy(); resolve(resultado) }
  socket.once('connect', () => terminar(true))
  socket.once('error', err => terminar(err.code === 'ECONNREFUSED' ? false : null))
  socket.setTimeout(1500, () => terminar(null))
})

function validarCopia(instalacion, copia) {
  exigir(path.isAbsolute(copia), 'Indicá una ruta absoluta a un snapshot autorizado')
  const origen = fs.realpathSync(copia)
  exigir(archivoLocal(origen), 'El snapshot debe ser un archivo SQLite')
  const operativa = path.join(instalacion, 'server', 'adai.db')
  exigir(path.dirname(origen).toLowerCase() !== path.dirname(operativa).toLowerCase(), 'Usá un snapshot autónomo fuera de server')
  if (existe(operativa)) {
    const a = fs.statSync(operativa, { bigint: true })
    const b = fs.statSync(origen, { bigint: true })
    exigir(a.dev !== b.dev || a.ino !== b.ino, 'El snapshot apunta a la base operativa')
  }
  return origen
}

function inspeccionarCopia(instalacion, copia) {
  const origen = validarCopia(instalacion, copia)
  const laterales = () => ['-wal', '-shm', '-journal'].some(sufijo => existe(origen + sufijo))
  const huella = archivo => createHash('sha256').update(fs.readFileSync(archivo)).digest('hex')
  exigir(!laterales(), 'El snapshot debe ser autónomo')
  const directorio = fs.mkdtempSync(path.join(tmpdir(), 'adai-check-'))
  const aislada = path.join(directorio, 'copia.db')
  try {
    const antes = huella(origen)
    fs.copyFileSync(origen, aislada, fs.constants.COPYFILE_EXCL)
    exigir(!laterales() && huella(origen) === antes && huella(aislada) === antes, 'El snapshot cambió durante la lectura')
    const Database = require('../server/node_modules/better-sqlite3')
    require('../server/utils/recuperacion').verificar(aislada)
    const db = new Database(aislada, { readonly: true, fileMustExist: true })
    try { return { integridad: 'ok', cajas_abiertas: db.prepare("SELECT COUNT(*) FROM caja WHERE estado='abierta'").pluck().get() } }
    finally { db.close() }
  } finally {
    for (const sufijo of ['', '-shm', '-wal', '-journal'])
      if (existe(aislada + sufijo)) fs.unlinkSync(aislada + sufijo)
    fs.rmdirSync(directorio)
  }
}

async function ejecutar(modo, instalacion, version, copia, confirmacion) {
  instalacion = fs.realpathSync(instalacion)
  directorioLocal(path.join(instalacion, 'server'))
  directorioLocal(path.join(instalacion, 'client'))
  const activa = rutaActiva(instalacion)
  if (modo === 'Recover') {
    exigir(existe(activa), 'No hay una actualización pendiente')
    const estado = JSON.parse(fs.readFileSync(activa, 'utf8'))
    exigir(estado.instalacion === instalacion && fs.realpathSync(path.dirname(estado.etapa)) === fs.realpathSync(path.dirname(instalacion))
      && path.basename(estado.etapa).startsWith('.adai-actualizacion-'), 'El diario no corresponde a esta instalación')
    exigir(confirmacion === estado.instalado, 'Recover requiere confirmar el hash anterior')
    try { reponer(estado, activa, path.join(estado.etapa, 'version')) }
    catch (err) {
      throw Error(err.code === 'SQLITE_BUSY' ? 'Detené normalmente la instancia ADAI registrada en el informe y repetí Recover' : err.message)
    }
    return { estado: 'revertida', directorio: estado.etapa }
  }
  const datos = consultar(instalacion, version)
  const info = { modo, instalado: datos.instalado, candidato: datos.candidato,
    cambios_locales: datos.sucio, configuracion_valida: datos.configurada,
    nodo: process.version, npm: versionNpm(), espacio_suficiente: datos.disponible >= datos.minimo,
    barrera_instalada: datos.barrera, base_local_disponible: datos.baseDisponible }
  if (modo === 'Check') {
    info.puerto_en_uso = datos.configurada ? await puertoEnUso(datos.puerto) : null
    info.snapshot = copia ? inspeccionarCopia(instalacion, copia) : null
    return info
  }
  exigir(info.espacio_suficiente, 'Espacio libre insuficiente')
  if (modo === 'Apply') {
    exigir(confirmacion === version, 'Apply requiere confirmar exactamente el hash candidato')
    exigir(datos.configurada && !datos.sucio && datos.instalado !== datos.candidato, 'Apply requiere otra versión, configuración válida y Git limpio')
    exigir(!copia, 'Apply genera su propio respaldo final')
    exigir(datos.baseDisponible, 'La base debe ser un archivo local de la instalación')
    exigir(datos.barrera,
      'La instalación de origen requiere adoptar primero el arranque con barrera de actualizaciones')
    for (const relativa of paquetes) directorioLocal(path.join(instalacion, relativa))
  }
  if (modo === 'DryRun') {
    exigir(copia && path.isAbsolute(copia), 'DryRun requiere la ruta absoluta de un snapshot autorizado')
    copia = validarCopia(instalacion, copia)
  }
  const etapa = fs.mkdtempSync(path.join(path.dirname(instalacion), '.adai-actualizacion-'))
  const archivoInforme = path.join(etapa, 'informe-actualizacion.json')
  const inicio = Date.now()
  const informe = { ...info, id: path.basename(etapa), inicio: new Date(inicio).toISOString(), fases: [] }
  const fase = (nombre, datos = {}) => {
    informe.fases.push({ nombre, ...datos, ms: Date.now() - inicio })
    guardar(archivoInforme, informe)
  }
  try {
    fase('requisitos verificados')
    const codigo = preparar(instalacion, etapa, datos.candidato)
    fase('dependencias, lint, build y pruebas aprobados')
    if (modo === 'DryRun') {
      const origen = validarCopia(instalacion, copia)
      const resultado = ensayo(codigo, origen, etapa)
      fase('conciliación evaluada', { ensayo: resultado.informe, estado: resultado.estado })
      exigir(['compatible', 'compatible_con_condiciones'].includes(resultado.estado) && resultado.rollback,
        'Ensayo SQLite rechazado; consultá la conciliación')
      informe.estado = resultado.estado
    } else {
      exigir(fs.readFileSync(path.join(codigo, 'server/index.js'), 'utf8').includes('ADAI_ACTUALIZACION_TOKEN'),
        'La candidata no implementa la barrera de actualizaciones')
      for (const [i, relativa] of paquetes.entries())
        fs.cpSync(path.join(codigo, relativa), path.join(etapa, 'preparada-' + i), { recursive: true, verbatimSymlinks: true })
      if (await puertoEnUso(datos.puerto) !== false) {
        console.error('Candidata preparada. Cerrá la caja y detené ADAI normalmente. Espera máxima: 5 minutos.')
        const limite = Date.now() + 300000
        while (Date.now() < limite && await puertoEnUso(datos.puerto) !== false) await esperar(1000)
        exigir(await puertoEnUso(datos.puerto) === false, 'El puerto sigue ocupado; no empezó la instalación')
      }
      await aplicar(instalacion, etapa, codigo, datos, fase)
      informe.estado = 'confirmada'
    }
  } catch (err) {
    informe.estado = 'fallida'
    informe.error = err.message
  }
  informe.duracion_ms = Date.now() - inicio
  guardar(archivoInforme, informe)
  return { estado: informe.estado, informe: archivoInforme }
}

module.exports = { ejecutar, aplicar }

if (require.main === module) {
  const [modo, instalacion, version, copia, confirmacion] = process.argv.slice(2)
  Promise.resolve().then(() => {
    exigir(['Check', 'DryRun', 'Apply', 'Recover'].includes(modo), 'Indicá Check, DryRun, Apply o Recover')
    return ejecutar(modo, instalacion || raiz, version, copia === '-' ? undefined : copia, confirmacion)
  }).then(resultado => {
    console.log(JSON.stringify(resultado, null, 2))
    if (resultado.estado === 'fallida') process.exitCode = 1
  }).catch(err => { console.error(err.message); process.exitCode = 1 })
}
