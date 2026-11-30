const assert = require('node:assert/strict')
const { test } = require('node:test')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { ejecutar } = require('./actualizar-produccion')

test('Preflight, lockfile y build fallidos preservan la instalación y la base sintética', async () => {
  const temp = fs.mkdtempSync(join(tmpdir(), 'adai-preflight-'))
  const local = join(temp, 'local')
  fs.mkdirSync(local)
  const git = (...args) => execFileSync('git', ['-C', local, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const guardar = (path, datos) => fs.writeFileSync(join(local, path), datos)
  const confirmar = () => {
    git('add', '--all')
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--quiet', '-m', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  try {
    git('init', '--quiet')
    for (const carpeta of ['server', 'client', 'scripts']) fs.mkdirSync(join(local, carpeta))
    guardar('.gitignore', 'server/adai.db\n')
    const paquete = { name: 'fixture-actualizador', version: '1.0.0',
      scripts: { lint: 'node -e ""', build: 'node -e "process.exit(15)"', test: 'node -e ""' } }
    const lock = { name: paquete.name, version: paquete.version, lockfileVersion: 3,
      packages: { '': { name: paquete.name, version: paquete.version } } }
    for (const carpeta of ['server', 'client']) {
      guardar(carpeta + '/package.json', JSON.stringify(paquete))
      guardar(carpeta + '/package-lock.json', JSON.stringify(lock))
    }
    const sinEnsayo = confirmar()
    guardar('scripts/ensayar-migracion.js', "throw Error('El build debe fallar primero')\n")
    const fallaBuild = confirmar()
    guardar('client/package-lock.json', '{')
    const fallaDependencias = confirmar()
    const copia = join(temp, 'respaldo-invalido.db')
    fs.writeFileSync(copia, 'archivo de prueba que no es SQLite')
    guardar('server/adai.db', 'base sintética intocable')
    const previo = fs.readFileSync(join(local, 'server', 'adai.db'))
    const errorEnInforme = async (candidato, patron) => {
      const resultado = await ejecutar('DryRun', local, candidato, copia)
      assert.equal(resultado.estado, 'fallida')
      const informe = JSON.parse(fs.readFileSync(resultado.informe, 'utf8'))
      assert.match(informe.error, patron)
      assert.equal(informe.fases.some(f => f.nombre === 'escrituras bloqueadas'), false)
      assert.deepEqual(fs.readFileSync(join(local, 'server', 'adai.db')), previo)
      assert.equal(git('rev-parse', 'HEAD'), fallaDependencias)
    }
    const statfs = fs.statfsSync
    try {
      fs.statfsSync = () => ({ bsize: 1n, bavail: 0n })
      await assert.rejects(ejecutar('DryRun', local, fallaBuild, copia), /Espacio libre insuficiente/)
    } finally { fs.statfsSync = statfs }
    await assert.rejects(ejecutar('Check', local, fallaBuild, copia), /not a database|integridad|inválido/i)
    await errorEnInforme(sinEnsayo, /no incluye el ensayo/)
    await errorEnInforme(fallaDependencias, /client ci/)
    await errorEnInforme(fallaBuild, /client run build/)
  } finally {
    assert.equal(require('node:path').dirname(temp), tmpdir())
    await require('node:fs/promises').rm(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  }
})
