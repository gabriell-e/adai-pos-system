const fs = require('node:fs')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const Database = require('../server/node_modules/better-sqlite3')
const { init } = require('../server/db')
const { saldoFiado, saldoPendiente, evidenciaFiado } = require('../server/utils/fiado')
const { verificar } = require('../server/utils/recuperacion')

const huella = archivo => createHash('sha256').update(fs.readFileSync(archivo)).digest('hex')
const identificar = nombre => '"' + nombre.replaceAll('"', '""') + '"'
const stringify = valor => JSON.stringify(valor, (_, v) => typeof v === 'bigint' ? v + 'n' : v)
const lateralesPresentes = archivo => ['-wal', '-shm', '-journal'].some(ext => fs.existsSync(archivo + ext))

const instantanea = (db, previo) => {
  const esquema = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all()
  const tablas = esquema.filter(f => f.type === 'table').map(f => f.name)
  const existe = nombre => tablas.includes(nombre)
  const inventario = {}
  for (const tabla of tablas) {
    const info = db.prepare(`PRAGMA table_info(${identificar(tabla)})`).all()
    const columnas = previo?.[tabla]?.columnas.map(c => c.name) ?? info.map(c => c.name)
    if (columnas.some(nombre => !info.some(c => c.name === nombre))) throw Error('Columna original faltante en ' + tabla)
    const lista = columnas.map(identificar).join(',')
    const stmt = db.prepare(`SELECT ${lista} FROM ${identificar(tabla)} ORDER BY ${lista}`).safeIntegers()
    const hash = createHash('sha256')
    let cantidad = 0
    for (const fila of stmt.raw().iterate()) {
      hash.update(stringify(fila) + String.fromCharCode(10))
      cantidad++
    }
    inventario[tabla] = { cantidad, huella_original: hash.digest('hex'), columnas: info }
  }
  const agregado = (tabla, expr, where = '') => existe(tabla)
    ? db.prepare(`SELECT ${expr} AS n FROM ${tabla} ${where}`).pluck().get()
    : null
  const saldoLegacy = `CASE WHEN v.fiado_pagada = 1 OR v.estado = 'anulada' THEN 0
    WHEN COALESCE((${evidenciaFiado}), 0) THEN ${saldoFiado} END`
  const ventaCols = inventario.ventas?.columnas.map(c => c.name) ?? []
  const deudaCalculada = ventaCols.includes('pago_detalle') && ventaCols.includes('fiado_pagada')
    ? (existe('movimientos_caja') ? saldoPendiente : saldoLegacy) : null
  return {
    integridad: db.pragma('integrity_check', { simple: true }),
    referencias_invalidas: db.pragma('foreign_key_check').length,
    esquema, inventario,
    finanzas: {
      ventas_netas: agregado('ventas', 'COALESCE(SUM(total), 0)', "WHERE estado='completada'"),
      compras_vigentes: agregado('compras', 'COALESCE(SUM(total), 0)', "WHERE estado<>'anulada'"),
      gastos_vigentes: agregado('gastos', 'COALESCE(SUM(monto), 0)', "WHERE estado='registrado'"),
      deuda_registrada: agregado('clientes', 'COALESCE(SUM(deuda_total), 0)'),
      deuda_calculable: deudaCalculada
        ? db.prepare(`SELECT COALESCE(SUM(${deudaCalculada}), 0) FROM ventas v WHERE v.cliente_id IS NOT NULL`).pluck().get()
        : null,
      cajas_abiertas: agregado('caja', "COUNT(*) FILTER (WHERE estado='abierta')"),
      cajas_contado_historico: agregado('caja', 'COALESCE(SUM(monto_final), 0)', "WHERE estado='cerrada'"),
      saldo_stock_en_unidades_base: agregado('productos', 'COALESCE(SUM(stock), 0)')
    }
  }
}

const inspeccionar = (archivo, previo) => {
  const db = new Database(archivo, { readonly: true, fileMustExist: true })
  try {
    db.pragma('query_only=ON')
    return instantanea(db, previo)
  } finally { db.close() }
}

const historicos = archivo => {
  try {
    return JSON.parse(execFileSync(process.execPath, [
      path.join(__dirname, 'diagnosticar-historicos.js'), '--copia', archivo
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
  } catch {
    return { limitado: 'El esquema no permite ejecutar todas las consultas históricas' }
  }
}

async function ensayar(origen) {
  const fuente = fs.realpathSync(origen)
  const raiz = fs.realpathSync(path.join(__dirname, '..'))
  const operativa = path.join(raiz, 'server', 'adai.db')
  const st = fs.statSync(fuente, { bigint: true })
  if (!st.isFile() || path.dirname(fuente).toLowerCase() === path.dirname(operativa).toLowerCase())
    throw Error('Usá un snapshot autorizado fuera de server')
  if (fs.existsSync(operativa)) {
    const real = fs.statSync(operativa, { bigint: true })
    if (st.ino !== 0n && st.ino === real.ino && st.dev === real.dev) throw Error('El origen es la base operativa')
  }
  if (lateralesPresentes(fuente)) throw Error('El origen tiene archivos laterales. Generá un snapshot SQLite autocontenido.')
  const temp = fs.realpathSync(tmpdir())
  const relativa = path.relative(raiz, temp)
  if (!path.isAbsolute(relativa) && !relativa.startsWith('..' + path.sep))
    throw Error('El directorio temporal debe quedar fuera del repositorio')
  const salida = fs.mkdtempSync(path.join(temp, 'adai-ensayo-migracion-'))
  const original = path.join(salida, 'original.db')
  const migrada = path.join(salida, 'migrada.db')
  const informe = path.join(salida, 'informe.json')
  const resultado = { estado: 'incompleto', anteriores: null, posteriores: null,
    esperadas: [], inesperadas: [], bloqueos_operativos: [],
    rollback: 'Conservar original.db. En este ensayo descartar migrada.db y repetir desde original.db; en el local coordinar el procedimiento del HANDOFF.' }
  const guardar = () => fs.writeFileSync(informe, JSON.stringify(resultado, null, 2), { mode: 0o600 })
  try {
    const hashFuente = huella(fuente)
    fs.copyFileSync(fuente, original, fs.constants.COPYFILE_EXCL)
    if (lateralesPresentes(fuente) || huella(original) !== hashFuente || huella(fuente) !== hashFuente)
      throw Error('El origen cambió durante la copia')
    resultado.origen_verificado = true
    resultado.anteriores = inspeccionar(original)
    resultado.historicos_antes = historicos(original)
    verificar(original)
    const lectura = new Database(original, { readonly: true, fileMustExist: true })
    try { await lectura.backup(migrada) } finally { lectura.close() }
    const destino = new Database(migrada, { fileMustExist: true })
    try {
      destino.pragma('foreign_keys = ON')
      init(destino)
      const primero = instantanea(destino)
      init(destino)
      const segundo = instantanea(destino)
      if (JSON.stringify(primero) !== JSON.stringify(segundo)) resultado.inesperadas.push('La segunda inicialización cambió datos o esquema')
    } finally { destino.close() }
    verificar(migrada, { actual: true })
    resultado.posteriores = inspeccionar(migrada, resultado.anteriores.inventario)
    resultado.historicos_despues = historicos(migrada)
    for (const [tabla, antes] of Object.entries(resultado.anteriores.inventario)) {
      const despues = resultado.posteriores.inventario[tabla]
      if (!despues || antes.huella_original !== despues.huella_original) {
        if (tabla === 'configuracion_backup' && antes.cantidad === 0 && despues?.cantidad === 1)
          resultado.esperadas.push('Configuración inicial de respaldo insertada en tabla previamente vacía')
        else resultado.inesperadas.push('Cambió el contenido de ' + tabla)
      }
      if (despues) {
        for (const columna of antes.columnas) {
          const vigente = despues.columnas.find(c => c.name === columna.name)
          if (JSON.stringify(columna) !== JSON.stringify(vigente))
            resultado.inesperadas.push('Cambió la definición de ' + tabla + '.' + columna.name)
        }
        const agregadas = despues.columnas.filter(c => !antes.columnas.some(a => a.name === c.name))
        if (agregadas.length) resultado.esperadas.push(tabla + ' agrega ' + agregadas.map(c => c.name).join(', '))
      }
    }
    const nuevos = resultado.posteriores.esquema.filter(e => !resultado.anteriores.esquema.some(a => a.name === e.name))
    resultado.esperadas.push(...nuevos.map(e => 'Nuevo ' + e.type + ' ' + e.name))
    for (const tipo of ['view', 'trigger', 'index']) {
      for (const objeto of resultado.anteriores.esquema.filter(e => e.type === tipo)) {
        if (!resultado.posteriores.esquema.some(e => e.name === objeto.name && e.sql === objeto.sql))
          resultado.inesperadas.push('Se quitó o modificó ' + tipo + ' ' + objeto.name)
      }
    }
    for (const [indicador, antes] of Object.entries(resultado.anteriores.finanzas)) {
      const despues = resultado.posteriores.finanzas[indicador]
      if (antes !== null && antes !== despues) resultado.inesperadas.push('Cambió el indicador ' + indicador)
    }
    if (resultado.posteriores.finanzas.cajas_abiertas > 0)
      resultado.bloqueos_operativos.push('Cerrar las cajas abiertas con la versión de origen antes del cambio')
    if (huella(original) !== hashFuente || huella(fuente) !== hashFuente)
      resultado.inesperadas.push('El original o el snapshot de entrada cambió durante el ensayo')
    const pruebaRollback = path.join(salida, 'rollback-verificado.db')
    fs.copyFileSync(original, pruebaRollback, fs.constants.COPYFILE_EXCL)
    verificar(pruebaRollback)
    resultado.rollback_verificado = huella(pruebaRollback) === hashFuente
    if (!resultado.rollback_verificado) resultado.inesperadas.push('La copia para rollback difiere del original')
    resultado.estado = resultado.inesperadas.length ? 'incompatible'
      : resultado.bloqueos_operativos.length ? 'compatible_con_condiciones' : 'compatible'
  } catch (err) {
    resultado.estado = 'bloqueado'
    resultado.inesperadas.push(err.message)
  }
  guardar()
  return { informe, estado: resultado.estado, diferencias_inesperadas: resultado.inesperadas.length,
    bloqueos_operativos: resultado.bloqueos_operativos, rollback_verificado: resultado.rollback_verificado ?? false }
}

if (require.main === module) {
  const [opcion, ruta] = process.argv.slice(2)
  if (opcion !== '--copia' || !ruta || !path.isAbsolute(ruta)) {
    console.error('Uso: node scripts/ensayar-migracion.js --copia <ruta absoluta a un snapshot autorizado>')
    process.exitCode = 1
  } else {
    ensayar(ruta).then(resultado => {
      console.log(JSON.stringify(resultado, null, 2))
      if (!resultado.estado.startsWith('compatible')) process.exitCode = 1
    }).catch(err => { console.error('Ensayo detenido:', err.message); process.exitCode = 1 })
  }
}

module.exports = { ensayar }
