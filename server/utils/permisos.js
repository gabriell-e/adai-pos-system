const CAJERO = Object.freeze([
  'dashboard', 'ventas.leer', 'ventas.crear', 'catalogo.leer', 'clientes.gestionar',
  'fiado.cobrar', 'caja.operar', 'gastos.registrar'
])

const esAdmin = usuario => usuario?.rol === 'admin'
const permisos = usuario => esAdmin(usuario) ? ['*'] : usuario?.rol === 'cajero' ? CAJERO : []
const tienePermiso = (usuario, permiso) => esAdmin(usuario) || permisos(usuario).includes(permiso)
const puedeVerPropio = (usuario, registro) => esAdmin(usuario) || registro.usuario_id === usuario.id

module.exports = { esAdmin, permisos, tienePermiso, puedeVerPropio }
