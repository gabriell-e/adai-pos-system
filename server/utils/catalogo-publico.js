const { esAdmin } = require('./permisos')

const CAMPOS = ['id', 'producto_id', 'nombre', 'producto_nombre', 'codigo_barras', 'precio_venta',
  'producto_precio_venta', 'stock', 'stock_minimo', 'categoria_id', 'categoria_nombre', 'tasa_iva',
  'unidad', 'unidad_base', 'activo', 'unidades_por_paquete', 'es_venta_defecto', 'es_presentacion']

const publico = item => ({
  ...Object.fromEntries(CAMPOS.filter(campo => Object.hasOwn(item, campo)).map(campo => [campo, item[campo]])),
  ...(item.presentaciones ? { presentaciones: item.presentaciones.map(publico) } : {})
})

const paraUsuario = (usuario, datos) => esAdmin(usuario) ? datos :
  Array.isArray(datos) ? datos.map(publico) : publico(datos)

module.exports = { paraUsuario }
