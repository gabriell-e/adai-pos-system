const formato = new Intl.NumberFormat('es-PY', { maximumFractionDigits: 6 })

export const unidadInventario = producto => producto?.unidad || producto?.unidad_base || 'unidad'
export const contenido = presentacion => presentacion?.unidades_por_paquete ?? 1
export const cantidadesFraccionarias = producto => unidadInventario(producto) !== 'unidad'
export const formatoCantidad = numero => formato.format(numero)
export const stockCompartido = (cantidad, producto) => {
  const unidad = unidadInventario(producto)
  return formatoCantidad(cantidad) + ' ' + (unidad === 'unidad' && cantidad !== 1 ? 'unidades' : unidad)
}
export const completas = (stock, presentacion) => {
  const equivalencia = stock / contenido(presentacion)
  return Math.max(0, Math.floor(equivalencia + Math.abs(equivalencia) * Number.EPSILON * 4))
}
export const faltaStock = (pedido, stock) => pedido - stock > Math.max(pedido, stock) * Number.EPSILON * 4
export const opcionPresentacion = (presentacion, producto) =>
  presentacion.nombre + ' (' + stockCompartido(contenido(presentacion), producto) + ')'
