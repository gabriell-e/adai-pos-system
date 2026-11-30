const fs = require('node:fs')
const path = require('node:path')
const Database = require('better-sqlite3')
const { randomUUID } = require('node:crypto')

const LATERALES = ['-wal', '-shm', '-journal']
const carpetaActiva = ruta => path.join(path.dirname(ruta), 'recuperacion-activa')
const existe = fs.existsSync
const moverSiExiste = (desde, hasta) => {
  if (!existe(desde)) return
  if (existe(hasta)) throw new Error('Destino de recuperación ocupado')
  fs.renameSync(desde, hasta)
}

const sincronizar = archivo => {
  const fd = fs.openSync(archivo, 'r+')
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

const sincronizarDirectorio = directorio => {
  if (process.platform === 'win32') return
  const fd = fs.openSync(directorio, 'r')
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

const marcar = (carpeta, nombre) => {
  const archivo = path.join(carpeta, nombre)
  fs.writeFileSync(archivo, 'ADAI\n', { flag: 'wx', flush: true })
  sincronizarDirectorio(carpeta)
}

const archivar = (carpeta, estado) => {
  const padre = path.dirname(carpeta)
  const destino = path.join(padre, 'recuperacion-' + estado + '-' + randomUUID())
  fs.renameSync(carpeta, destino)
  sincronizarDirectorio(padre)
  return destino
}

const verificar = (archivo, { actual = false } = {}) => {
  const conexion = new Database(archivo, { readonly: true, fileMustExist: true })
  try {
    if (conexion.pragma('integrity_check', { simple: true }) !== 'ok' || conexion.pragma('foreign_key_check').length)
      throw new Error('La copia no pasó los controles de integridad y referencias')
    const columnas = { ventas: ['id', 'total', 'estado'], usuarios: ['id', 'rol', 'password_hash'],
      caja: ['id', 'estado', 'monto_inicial'], productos: ['id', 'stock', 'precio_venta'],
      clientes: ['id', 'nombre'], categorias: ['id', 'nombre'], proveedores: ['id', 'nombre'],
      configuracion: ['id', 'timbrado', 'factura_desde'],
      compras: ['id', 'total', 'estado'], detalle_compra: ['id', 'compra_id', 'producto_id', 'cantidad'],
      detalle_venta: ['id', 'venta_id', 'producto_id', 'cantidad'],
      movimientos_stock: ['id', 'producto_id', 'referencia_tipo', 'referencia_id', 'cantidad'],
      consumo_propio: ['id', 'producto_id', 'cantidad'], gastos: ['id', 'monto', 'estado']
    }
    if (actual) {
      columnas.ventas.push('caja_id')
      columnas.caja.push('cierre_json')
      columnas.movimientos_caja = ['id', 'caja_id', 'monto']
      columnas.operaciones_idempotentes = ['clave', 'huella', 'resultado']
    }
    for (const [tabla, nombres] of Object.entries(columnas)) {
      const tiene = new Set(conexion.pragma(`table_info(${tabla})`).map(c => c.name))
      if (nombres.some(nombre => !tiene.has(nombre))) throw new Error('Esquema ADAI incompatible en ' + tabla)
    }
  } finally {
    conexion.close()
  }
}

const recuperarPendiente = (ruta, { actual = true } = {}) => {
  const carpeta = carpetaActiva(ruta)
  if (!existe(carpeta)) return
  const original = path.join(carpeta, 'original.db')
  const fase = nombre => existe(path.join(carpeta, nombre))
  if (fase('confirmada')) {
    verificar(ruta, { actual })
    return archivar(carpeta, 'confirmada')
  }
  if (existe(original)) {
    if (fase('original-preservado') && !fase('reponiendo')) {
      for (const sufijo of ['', ...LATERALES]) moverSiExiste(ruta + sufijo, path.join(carpeta, 'candidata-fallida.db') + sufijo)
      marcar(carpeta, 'reponiendo')
    }
    for (const sufijo of LATERALES) moverSiExiste(original + sufijo, ruta + sufijo)
    moverSiExiste(original, ruta)
    sincronizarDirectorio(path.dirname(ruta))
    sincronizarDirectorio(carpeta)
  }
  if (!existe(ruta)) throw new Error('Recuperación detenida. No se encuentra la base original')
  verificar(ruta)
  return archivar(carpeta, 'revertida')
}

const instalar = (ruta, paso = () => {}, { actual = true } = {}) => {
  const carpeta = carpetaActiva(ruta)
  const original = path.join(carpeta, 'original.db')
  const candidata = path.join(carpeta, 'candidata.db')
  marcar(carpeta, 'aplicando')
  fs.renameSync(ruta, original)
  paso('base-original-preservada')
  for (const sufijo of LATERALES) moverSiExiste(ruta + sufijo, original + sufijo)
  sincronizarDirectorio(path.dirname(ruta))
  sincronizarDirectorio(carpeta)
  marcar(carpeta, 'original-preservado')
  fs.renameSync(candidata, ruta)
  sincronizarDirectorio(path.dirname(ruta))
  sincronizarDirectorio(carpeta)
  paso('candidata-instalada')
  verificar(ruta, { actual })
  marcar(carpeta, 'confirmada')
  try { return archivar(carpeta, 'confirmada') } catch (err) {
    console.error('Restauración confirmada. El diario se archivará al reiniciar:', err.message)
    return carpeta
  }
}

module.exports = { archivoCandidato: ruta => path.join(carpetaActiva(ruta), 'candidata.db'),
  carpetaActiva, instalar, recuperarPendiente, sincronizar, verificar }
