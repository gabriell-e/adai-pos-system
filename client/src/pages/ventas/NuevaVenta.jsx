import { formatGs } from '../../utils/moneda'
import ReposicionVenta from './ReposicionVenta'
import AsignarCodigoVenta from './AsignarCodigoVenta'
import { contenido, completas, stockCompartido, faltaStock } from '../../utils/presentaciones'
import useOperacion from '../../api/useOperacion'
import Productos from '../productos/Productos'
import { useState, useEffect, useEffectEvent, useRef, useMemo } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import api from '../../api/axios'
import { useAuth } from '../../context/AuthContext'
import { buscarProductos, buscarTexto } from '../../utils/buscar'
import { numeroDecimal } from '../../utils/validar'


// Máximo de productos en el desplegable de resultados. Antes era 6, y con
// palabras como "leche" había productos que directamente nunca aparecían.
const MAX_RESULTADOS = 12
const presentacionVenta = producto => producto.presentaciones?.find(p => p.es_venta_defecto === 1)

const coincidenciasCodigo = (productos, codigo) => productos.flatMap(producto => {
  const presentaciones = (producto.presentaciones ?? []).filter(p => p.codigo_barras === codigo)
  const destinos = presentaciones.map(presentacion => ({ producto, presentacion }))
  if (producto.codigo_barras === codigo && !presentaciones.some(p => contenido(p) === 1))
    destinos.push({ producto, presentacion: presentacionVenta(producto) })
  return destinos
})

const NuevaVenta = () => {
  const operar = useOperacion()
  const { usuario } = useAuth()
  const puedeReponer = usuario?.rol === 'admin'
  const [reposicion, setReposicion] = useState(null)
  const [faltanteServidor, setFaltanteServidor] = useState(null)
  const [pendienteActualizar, setPendienteActualizar] = useState(null)
  const [aviso, setAviso] = useState('')
  const navigate    = useNavigate()

  const [gestionProducto, setGestionProducto] = useState(null)
  const [productos, setProductos]     = useState([])
  const [catalogoCargado, setCatalogoCargado] = useState(false)
  const [clientes, setClientes]       = useState([])
  const [carrito, setCarrito]         = useState([])
  const [cajaAbierta, setCajaAbierta] = useState(null)

  // Búsqueda producto
  const [busqueda, setBusqueda]       = useState('')
  const [asignacionCodigo, setAsignacionCodigo] = useState(null)
  // cuántos productos coinciden en total, para avisar cuántos se quedaron
  // fuera del desplegable
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const busquedaRef                   = useRef()
  const clienteRef                    = useRef()

  // Edición de cantidad (raw string para permitir "0." "0.5" etc.)
  const [cantidades, setCantidades] = useState({})
  const cartInputRefs = useRef({})

  // Selector de presentación
  const [showPresSelector, setShowPresSelector] = useState(false)
  const [productoParaPres, setProductoParaPres] = useState(null)

  // Búsqueda cliente
  const [busquedaCliente, setBusquedaCliente] = useState('')
  const [clienteSeleccionado, setClienteSeleccionado] = useState(null)
  const [mostrarDropdownCliente, setMostrarDropdownCliente] = useState(false)
  const [mostrarModalCliente, setMostrarModalCliente] = useState(false)
  const [nuevoCliente, setNuevoCliente] = useState({ nombre: '', ruc_ci: '', telefono: '' })
  const [errorCliente, setErrorCliente] = useState('')

  // Pago
  const [tipoPago, setTipoPago]       = useState('efectivo')
  const [montoPagado, setMontoPagado] = useState('')
  const [descuento, setDescuento]     = useState(0)
  const [error, setError]             = useState('')
  const [cargando, setCargando]       = useState(false)
  const guardando = useRef(false)

  // Pago mixto
  const [pagoDetalle, setPagoDetalle] = useState([])
  const [nuevoPagoTipo, setNuevoPagoTipo] = useState('efectivo')
  const [nuevoPagoMonto, setNuevoPagoMonto] = useState('')
  // Al agregar el monto queda el foco en el campo, para cargar el segundo medio
  // de pago sin tener que volver a hacer clic
  const pagoMontoRef = useRef(null)

  useEffect(() => {
    const cargarDatos = async () => {
      const [prodRes, cliRes, cajaRes] = await Promise.all([
        api.get('/productos'),
        api.get('/clientes'),
        api.get('/caja/activa').catch(() => ({ data: null }))
      ])
      setProductos(prodRes.data.filter(p => p.activo === 1))
      setCatalogoCargado(true)
      setClientes(cliRes.data)
      setCajaAbierta(cajaRes.data)
    }
    cargarDatos().catch(() => setError('No se pudieron cargar los datos de la venta'))
  }, [])

  // ── Búsqueda de productos ────────────────────────────────────────────
  // Con prioridad: al escribir "leche" salen primero los que se llaman
  // "Leche", después los que dicen "Leche entera", y al final "Crema de
  // leche" o "Desodorante para piso leche". Antes no había orden (era el
  // orden de la lista) y se cortaba en 6, así que algunos nunca aparecían.
  const coincidencias = useMemo(() => busqueda.trim() ? buscarProductos(productos, busqueda) : [], [productos, busqueda])
  const resultados = coincidencias.slice(0, MAX_RESULTADOS)
  const totalResultados = coincidencias.length

  const procesarCodigo = codigo => {
    if (guardando.current) return
    const destinos = coincidenciasCodigo(productos, codigo)
    if (destinos.length === 1) {
      const { producto, presentacion } = destinos[0]
      agregarAlCarrito(producto, presentacion, true)
    } else if (destinos.length > 1) {
      setError('El código corresponde a más de un artículo. Revisá el catálogo.')
    } else if (!catalogoCargado) {
      setError('Esperá a que se cargue el catálogo')
    } else if (puedeReponer) {
      setAsignacionCodigo({ codigo })
    } else {
      setError('Código desconocido. Pedí a un administrador que lo asigne.')
    }
  }

  const handleProductoKeyDown = (e) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (e.repeat || guardando.current || asignacionCodigo) return
      const codigo = e.currentTarget.value.trim()
      if (!codigo) return

      if (!coincidenciasCodigo(productos, codigo).length && resultados[selectedIndex]) {
        const producto = resultados[selectedIndex]
        if (producto.presentaciones?.length > 1) mostrarSelectorPres(producto)
        else agregarAlCarrito(producto, presentacionVenta(producto))
        return
      }
      procesarCodigo(codigo)
      setBusqueda('')
      setSelectedIndex(-1)
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      if (carrito.length > 0) {
        const firstKey = carrito[0]._key
        cartInputRefs.current[firstKey]?.focus()
        cartInputRefs.current[firstKey]?.select()
      } else {
        clienteRef.current?.focus()
      }
      return
    }
    if (resultados.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIndex(prev => prev < resultados.length - 1 ? prev + 1 : 0)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIndex(prev => prev > 0 ? prev - 1 : resultados.length - 1)
    }
  }

  // ── Búsqueda de clientes ─────────────────────────────────────────────
  const resultadosCliente = busquedaCliente.trim() ? buscarTexto(clientes, busquedaCliente, [
    { campo: 'nombre', peso: 100 },
    { campo: 'ruc_ci', peso: 80 }
  ]).slice(0, 5) : []

  const seleccionarCliente = (cliente) => {
    setClienteSeleccionado(cliente)
    setBusquedaCliente(cliente.nombre)
    setMostrarDropdownCliente(false)
  }

  const limpiarCliente = () => {
    setClienteSeleccionado(null)
    setBusquedaCliente('')
  }

  const crearCliente = async () => {
    setErrorCliente('')
    if (!nuevoCliente.nombre.trim()) return setErrorCliente('El nombre es obligatorio')
    try {
      const { data } = await api.post('/clientes', {
        nombre:   nuevoCliente.nombre.trim(),
        ruc_ci:   nuevoCliente.ruc_ci   || null,
        telefono: nuevoCliente.telefono || null
      })
      const clienteCreado = { ...data, nombre: nuevoCliente.nombre.trim() }
      setClientes(prev => [...prev, clienteCreado])
      seleccionarCliente(clienteCreado)
      setMostrarModalCliente(false)
      setNuevoCliente({ nombre: '', ruc_ci: '', telefono: '' })
    } catch (err) {
      setErrorCliente(err.response?.data?.error || 'Error al crear cliente')
    }
  }

  // ── Carrito ──────────────────────────────────────────────────────────
  const agregarAlCarrito = (producto, presentacion = null, porEscaneo = false) => {
    const pres = presentacion || presentacionVenta(producto)

    const key = pres ? `pres_${pres.id}` : `prod_${producto.id}`
    const existe = carrito.find(i => i._key === key)
    const unidad = producto.unidad || producto.unidad_base || 'unidad'
    const fraccionable = esUnidadPeso(unidad) && contenido(pres) === 1
    const incremento = fraccionable && !porEscaneo ? 0.1 : 1
    const cantidad = existe ? Math.round((existe.cantidad + incremento) * 100) / 100 : 1
    if (cantidad > 999) return setError('Cantidad máxima: 999')
    const linea = {
      _key: key, producto_id: producto.id, presentation_id: pres?.id ?? null, nombre: producto.nombre,
      presentacion_nombre: pres?.nombre ?? null, precio_unitario: pres?.precio_venta || producto.precio_venta,
      tasa_iva: producto.tasa_iva, unidades_por_paquete: contenido(pres), unidad, fraccionable, cantidad
    }
    const pedido = (pedidoBase.get(producto.id) ?? 0) - (existe ? existe.cantidad * contenido(existe) : 0)
    if (porEscaneo && faltaStock(pedido + cantidad * contenido(linea), producto.stock))
      return setError(`Stock insuficiente para ${producto.nombre}. Revisá el stock compartido.`)
    setCarrito(prev => existe ? prev.map(i => i._key === key ? linea : i) : [...prev, linea])
    setCantidades(prev => ({ ...prev, [key]: String(cantidad) }))
    setFaltanteServidor(null)
    setBusqueda('')
    setSelectedIndex(-1)
    setError('')
    setShowPresSelector(false)
    setProductoParaPres(null)
    busquedaRef.current?.focus()
  }

  const cerrarAsignacionCodigo = () => {
    setAsignacionCodigo(null)
    setBusqueda('')
    setSelectedIndex(-1)
    requestAnimationFrame(() => busquedaRef.current?.focus())
  }

  const codigoAsignado = (producto, codigo) => {
    setProductos(prev => prev.map(p => p.id === producto.id ? producto : p))
    if (asignacionCodigo.codigo) {
      const [destino] = coincidenciasCodigo([producto], codigo)
      agregarAlCarrito(producto, destino?.presentacion, true)
    }
    setAviso(`Código ${codigo} guardado para ${producto.nombre}.`)
    cerrarAsignacionCodigo()
  }

  const mostrarSelectorPres = (producto) => {
    setProductoParaPres(producto)
    setShowPresSelector(true)
  }

  // ── Cantidad: escritura libre ────────────────────────────────────────
  const esUnidadPeso = (unidad) => unidad === 'kg' || unidad === 'gramo' || unidad === 'litro'

  const cantidadValida = (item, valor) => Number.isFinite(valor) && valor > 0 && valor <= 999 &&
    (item.fraccionable || Number.isInteger(valor))

  const handleCantidadChange = (item, raw) => {
    setCantidades(prev => ({ ...prev, [item._key]: raw }))
    // Normalizar coma y punto conservando el texto que se está escribiendo.
    const valor = Number(numeroDecimal(raw))
    if (!cantidadValida(item, valor)) return
    setCarrito(prev => prev.map(i => i._key === item._key ? { ...i, cantidad: valor } : i))
    setFaltanteServidor(null)
    setError('')
  }

  const handleCantidadBlur = (key) => {
    const item = carrito.find(i => i._key === key)
    if (!item) return
    const raw = cantidades[key]
    const valor = Number(numeroDecimal(raw))
    if (raw && !cantidadValida(item, valor)) {
      setError(valor > 999 ? 'Cantidad máxima: 999' : `"${item.nombre}": ingresá una cantidad válida para esta presentación`)
      return
    }
    setCantidades(prev => ({ ...prev, [key]: String(item.cantidad) }))
  }

  const handleCantidadKeyDown = (e, key, idx) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (idx < carrito.length - 1) {
        const nextKey = carrito[idx + 1]._key
        cartInputRefs.current[nextKey]?.focus()
        cartInputRefs.current[nextKey]?.select()
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (idx > 0) {
        const prevKey = carrito[idx - 1]._key
        cartInputRefs.current[prevKey]?.focus()
        cartInputRefs.current[prevKey]?.select()
      } else {
        busquedaRef.current?.focus()
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      handleCantidadBlur(key)
      if (idx < carrito.length - 1) {
        const nextKey = carrito[idx + 1]._key
        cartInputRefs.current[nextKey]?.focus()
        cartInputRefs.current[nextKey]?.select()
      }
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault()
      handleCantidadBlur(key)
      if (idx < carrito.length - 1) {
        const nextKey = carrito[idx + 1]._key
        cartInputRefs.current[nextKey]?.focus()
        cartInputRefs.current[nextKey]?.select()
      } else {
        clienteRef.current?.focus()
      }
    } else if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault()
      handleCantidadBlur(key)
      if (idx > 0) {
        const prevKey = carrito[idx - 1]._key
        cartInputRefs.current[prevKey]?.focus()
        cartInputRefs.current[prevKey]?.select()
      } else {
        busquedaRef.current?.focus()
      }
    }
  }

  const quitarDelCarrito = key => {
    setCarrito(prev => prev.filter(i => i._key !== key))
    setCantidades(prev => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setFaltanteServidor(null)
  }

  const catalogo = new Map(productos.map(p => [p.id, p]))
  const pedidoBase = new Map()
  for (const item of carrito)
    pedidoBase.set(item.producto_id, (pedidoBase.get(item.producto_id) ?? 0) + item.cantidad * contenido(item))
  const faltante = carrito.find(item =>
    item.producto_id === faltanteServidor || faltaStock(pedidoBase.get(item.producto_id), catalogo.get(item.producto_id)?.stock ?? 0)
  )

  const recargarProducto = async id => {
    const { data } = await api.get(`/productos/${id}`)
    setProductos(prev => prev.map(p => p.id === id ? data : p))
  }

  const reposicionRegistrada = async (id, datos) => {
    if (datos.stock != null) setProductos(prev => prev.map(p => p.id === id ? { ...p, stock: datos.stock } : p))
    setReposicion(null)
    setError('')
    setFaltanteServidor(null)
    setAviso('Reposición registrada. El carrito se mantuvo.')
    actualizarStock(id)
  }

  const actualizarStock = async id => {
    try {
      await recargarProducto(id)
      setFaltanteServidor(prev => prev === id ? null : prev)
      setPendienteActualizar(prev => prev === id ? null : prev)
    } catch {
      setPendienteActualizar(id)
    }
  }

  // ── Cálculos ─────────────────────────────────────────────────────────
  const subtotalBruto = carrito.reduce((acc, i) => acc + i.precio_unitario * i.cantidad, 0)
  const totalFinal    = Math.round(Math.max(0, subtotalBruto - Number(descuento)))
  const vuelto        = tipoPago === 'efectivo' && montoPagado
    ? Math.max(0, Math.round(Number(montoPagado) - totalFinal))
    : 0

  // Pago mixto helpers
  const totalMixtoPagado = pagoDetalle.reduce((a, p) => a + p.monto, 0)
  const faltanteMixto    = totalFinal - totalMixtoPagado
  const fiadoMixto       = pagoDetalle.filter(p => p.tipo === 'fiado').reduce((a, p) => a + p.monto, 0)

  const agregarPagoMixto = (montoAUsar, tipoAUsar) => {
    const monto = Math.round(Number(montoAUsar))
    if (!monto || monto <= 0) return
    if (totalMixtoPagado + monto > totalFinal) {
      setError('El monto excede el total de la venta')
      return
    }

    // Si el medio ya está en la lista, se suma en vez de repetir la fila: 5000
    // en efectivo dos veces es una sola línea por 10.000
    const yaExiste = pagoDetalle.findIndex(p => p.tipo === (tipoAUsar ?? nuevoPagoTipo))
    if (yaExiste >= 0) {
      setPagoDetalle(prev => prev.map((p, i) =>
        i === yaExiste ? { ...p, monto: p.monto + monto } : p
      ))
    } else {
      setPagoDetalle(prev => [...prev, { tipo: tipoAUsar ?? nuevoPagoTipo, monto }])
    }

    setNuevoPagoMonto('')
    setError('')
    // Foco de vuelta en el monto, ya con lo que falta
    requestAnimationFrame(() => {
      pagoMontoRef.current?.focus()
      pagoMontoRef.current?.select()
    })
  }

  // Enter en el monto: agrega el pago. Antes el campo no tenía nada
  // escuchando al teclado, y había que tocar el botón "+" con el mouse
  const handlePagoMontoKeyDown = e => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    agregarPagoMixto(nuevoPagoMonto)
  }

  const completarConResto = () => {
    if (faltanteMixto <= 0) return
    agregarPagoMixto(faltanteMixto)
  }

  const quitarPagoMixto = (index) =>
    setPagoDetalle(prev => prev.filter((_, i) => i !== index))

  // Resetear pagoDetalle al cambiar tipo de pago
  const cambiarTipoPago = tipo => {
    setTipoPago(tipo)
    if (tipo !== 'mixto') {
      setPagoDetalle([])
      setNuevoPagoMonto('')
    }
  }

  // condición se deriva del tipo de pago
  const condicion = tipoPago === 'fiado' ? 'credito' : 'contado'

  // ── Confirmar venta ──────────────────────────────────────────────────
  const handleSubmit = async () => {
    if (guardando.current || !cajaAbierta) return
    if (faltante) return setError('El stock compartido no alcanza para los artículos del carrito.')
    setError('')
    if (carrito.length === 0)   return setError('Agregá al menos un producto')
    if (!tipoPago)              return setError('Seleccioná un tipo de pago')
    if (tipoPago === 'fiado' && !clienteSeleccionado)
      return setError('Venta fiada requiere un cliente')
    if (tipoPago === 'efectivo' && montoPagado && Number(montoPagado) < totalFinal)
      return setError('El monto recibido es menor al total')
    if (tipoPago === 'mixto' && totalMixtoPagado < totalFinal)
      return setError(`Faltan ${formatGs(totalFinal - totalMixtoPagado)} para completar el total`)
    if (tipoPago === 'mixto' && totalMixtoPagado > totalFinal)
      return setError('El reparto excede el total de la venta')
    if (tipoPago === 'mixto' && fiadoMixto > 0 && !clienteSeleccionado)
      return setError('Venta mixta con fiado requiere un cliente')

    for (const item of carrito) {
      const cantidad = Number(numeroDecimal(cantidades[item._key] ?? item.cantidad))
      if (!cantidadValida(item, cantidad))
        return setError(`"${item.nombre}": revisá la cantidad ingresada antes de confirmar`)

    }

    guardando.current = true
    setCargando(true)
    try {
      const payload = {
        usuario_id:      usuario.id,
        cliente_id:      clienteSeleccionado?.id || null,
        condicion_venta: condicion,
        tipo_pago:       tipoPago,
        descuento:       Number(descuento) || 0,
        monto_pagado:    tipoPago === 'mixto' ? totalMixtoPagado : Number(montoPagado) || totalFinal,
        items:           carrito.map(i => ({
          producto_id:     i.producto_id,
          presentation_id: i.presentation_id,
          cantidad:        i.cantidad,
          contenido_esperado: contenido(i),
          precio_unitario: i.precio_unitario
        }))
      }
      if (tipoPago === 'mixto') {
        payload.pago_detalle = pagoDetalle
      }
      const { data } = await operar('POST', '/ventas', payload)
      navigate(`/ventas/${data.venta_id}`)
    } catch (err) {
      setError(err.response?.data?.error || 'Error al registrar la venta')
      if (err.response?.data?.producto_id) setFaltanteServidor(err.response.data.producto_id)
      guardando.current = false
      setCargando(false)
    }
  }

  const recibirEscaneo = useEffectEvent(procesarCodigo)
  const dialogoActivo = Boolean(asignacionCodigo || gestionProducto || reposicion || mostrarModalCliente || showPresSelector)
  useEffect(() => {
    if (dialogoActivo) return
    let codigo = ''
    let ultimo = -Infinity
    const leer = e => {
      const ahora = performance.now()
      if (e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.altKey || e.metaKey ||
          e.target.closest?.('input, textarea, select, [contenteditable], [role="dialog"]')) {
        codigo = ''
        return
      }
      if (ahora - ultimo > 45) codigo = ''
      ultimo = ahora
      if (e.key === 'Shift') return
      if (e.key === 'Enter') {
        const lectura = codigo
        codigo = ''
        if (lectura.length < 3) return
        e.preventDefault()
        e.stopPropagation()
        recibirEscaneo(lectura)
      } else if (/^[!-~]$/.test(e.key)) {
        codigo += e.key
      } else {
        codigo = ''
      }
    }
    window.addEventListener('keydown', leer, true)
    return () => window.removeEventListener('keydown', leer, true)
  }, [dialogoActivo])

  return (
    <div className="flex flex-col gap-6 xl:h-full xl:flex-row">

      {/* ── Columna izquierda ── */}
      <div className="min-w-0 flex-1 flex flex-col gap-4">

        {!cajaAbierta && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-xl px-4 py-3 text-sm text-yellow-700">
            ⚠️ No hay caja abierta. Dirigite a <Link to="/caja" className="font-medium text-yellow-800 underline">Caja</Link> para abrirla antes de vender.
          </div>
        )}

        <div>
          <h1 className="text-2xl font-bold text-gray-800">Nueva Venta</h1>
          <p className="text-sm text-gray-500 mt-0.5">Escaneá un código o buscá por nombre</p>
        </div>

        {/* Buscador productos */}
        <div className="relative">
          <input
            ref={busquedaRef}
            type="text"
            placeholder="🔍  Nombre o código de barras..."
            value={busqueda}
            onChange={e => { setBusqueda(e.target.value); setSelectedIndex(-1) }}
            onKeyDown={handleProductoKeyDown}
            className="w-full border border-gray-300 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm"
            autoFocus
          />
          {resultados.length > 0 && (
            <div className="absolute top-full left-0 right-0 bg-white border border-gray-200 rounded-xl shadow-lg z-20 mt-1 overflow-hidden">
              {/* Con 12 resultados la lista es más alta que la pantalla */}
              <div className="max-h-80 overflow-y-auto">
              {resultados.map((p, idx) => {
                const presCount = p.presentaciones?.length || 0
                const presDefecto = p.presentaciones?.find(pr => pr.es_venta_defecto === 1)
                const isSelected = idx === selectedIndex
                const falta = faltaStock((pedidoBase.get(p.id) ?? 0) + contenido(presDefecto), p.stock)
                return (
                  <div key={p.id} className={`border-b last:border-0 ${isSelected ? 'bg-emerald-50' : ''}`}>
                    <div className="flex items-center justify-between px-4 py-3">
                      <div className="flex-1">
                        <p className="text-sm font-medium text-gray-800">{p.nombre}</p>
                        <div className="flex items-center gap-3 mt-1">
                          <span className={`text-xs font-bold ${p.stock > 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                            Stock compartido: {stockCompartido(p.stock, p)}
                          </span>
                          <span className="text-sm font-bold text-emerald-700">
                            {formatGs(presDefecto?.precio_venta || p.precio_venta)}
                          </span>
                          {p.codigo_barras && (
                            <span className="text-xs text-gray-400">{p.codigo_barras}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {puedeReponer && (!p.codigo_barras || p.presentaciones?.some(pr => !pr.codigo_barras)) &&
                          <button type="button" className="text-xs font-medium text-emerald-800"
                            onClick={() => setAsignacionCodigo({ productoId: p.id })}>Asignar código</button>}
                        {puedeReponer && falta && <button type="button"
                          className="text-xs font-medium text-amber-800"
                          onClick={() => setReposicion({ producto_id: p.id, presentation_id: presDefecto?.id })}>Reponer</button>}
                        {presCount > 1 ? (
                          <button
                            onClick={() => mostrarSelectorPres(p)}
                            className="text-xs bg-purple-100 text-purple-700 hover:bg-purple-200 px-2 py-1 rounded font-medium"
                          >
                            Elegir presentación
                          </button>
                        ) : (
                          <button
                            onClick={() => agregarAlCarrito(p, presDefecto)}
                            className="text-xs bg-emerald-100 text-emerald-700 hover:bg-emerald-200 px-3 py-1 rounded font-medium"
                          >
                            Agregar
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
              </div>
              {totalResultados > resultados.length && (
                <p className="px-4 py-2 text-xs text-gray-500 bg-gray-50 border-t">
                  {totalResultados} productos coinciden. Se muestran los {resultados.length} mejor&nbsp;parados;
                  seguí escribiendo para afinar la búsqueda.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Carrito */}
        <div className="bg-white rounded-xl shadow-sm overflow-hidden flex-1">
          {carrito.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-gray-300">
              <p className="text-5xl mb-3">🛒</p>
              <p className="text-sm">El carrito está vacío</p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 uppercase text-xs">
                <tr>
                  <th className="px-4 py-3 text-left">Producto</th>
                  <th className="px-4 py-3 text-center w-32">Cantidad</th>
                  <th className="px-4 py-3 text-right w-36">Precio unit.</th>
                  <th className="px-4 py-3 text-right w-36">Subtotal</th>
                  <th className="px-4 py-3 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                  {carrito.map((item, idx) => (
                  <tr key={item._key} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-800">{item.nombre}</p>
                      <p className="text-xs text-gray-400">
                        {item.presentacion_nombre && <span className="text-purple-600 font-medium">{item.presentacion_nombre}</span>}
                        {item.presentacion_nombre && <span> · </span>}
                        IVA {item.tasa_iva}% · Por presentación: {stockCompartido(contenido(item), item)}
                      </p>
                      <p className="text-xs text-gray-600">
                        Compartido: {stockCompartido(catalogo.get(item.producto_id)?.stock ?? 0, item)} ·
                        En carrito: {stockCompartido(pedidoBase.get(item.producto_id), item)}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-center">
      <input
        ref={el => { cartInputRefs.current[item._key] = el }}
        type="text"
        inputMode={item.fraccionable ? 'decimal' : 'numeric'}
        aria-label={`Cantidad de ${item.nombre} ${item.presentacion_nombre ?? ''}`}
        value={cantidades[item._key] ?? String(item.cantidad)}
        onChange={e => handleCantidadChange(item, e.target.value)}
        onBlur={() => handleCantidadBlur(item._key)}
        onKeyDown={e => handleCantidadKeyDown(e, item._key, idx)}
        className="w-20 border border-gray-300 rounded-lg px-2 py-1 text-center text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
      />
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-gray-700">
                      {formatGs(item.precio_unitario)}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-gray-800">
                      {formatGs(item.precio_unitario * item.cantidad)}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button
                        onClick={() => quitarDelCarrito(item._key)}
                        className="text-gray-300 hover:text-red-500 transition-colors text-lg leading-none"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ── Columna derecha ── */}
      <div className="w-full flex flex-col gap-4 xl:w-80">

        {/* Búsqueda cliente */}
        <div className="bg-white rounded-xl shadow-sm p-4">
          <label className="block text-sm font-medium text-gray-700 mb-2">Cliente</label>

          {clienteSeleccionado ? (
            <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              <div>
                <p className="text-sm font-medium text-emerald-800">{clienteSeleccionado.nombre}</p>
                {clienteSeleccionado.ruc_ci && (
                  <p className="text-xs text-emerald-600">{clienteSeleccionado.ruc_ci}</p>
                )}
                {clienteSeleccionado.deuda_total > 0 && (
                  <p className="text-xs text-amber-600 font-medium">Deuda: {formatGs(clienteSeleccionado.deuda_total)}</p>
                )}
              </div>
              <button onClick={limpiarCliente} className="text-emerald-400 hover:text-emerald-600 text-lg">✕</button>
            </div>
          ) : (
            <div className="relative">
              <input
                ref={clienteRef}
                type="text"
                placeholder="Buscar por nombre o CI..."
                value={busquedaCliente}
                onChange={e => {
                  setBusquedaCliente(e.target.value)
                  setMostrarDropdownCliente(true)
                }}
                onFocus={() => setMostrarDropdownCliente(true)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              {mostrarDropdownCliente && busquedaCliente.trim() && (
                <div className="absolute top-full left-0 right-0 bg-white border border-gray-200 rounded-xl shadow-lg z-20 mt-1 overflow-hidden">
                  {resultadosCliente.map(c => (
                    <button
                      key={c.id}
                      onClick={() => seleccionarCliente(c)}
                      className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-emerald-50 text-left border-b last:border-0"
                    >
                      <div>
                        <p className="text-sm font-medium text-gray-800">{c.nombre}</p>
                        {c.ruc_ci && <p className="text-xs text-gray-400">{c.ruc_ci}</p>}
                      </div>
                      {c.deuda_total > 0 && (
                        <span className="text-xs font-medium text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full">
                          Deuda: {formatGs(c.deuda_total)}
                        </span>
                      )}
                    </button>
                  ))}
                  {/* Opción crear si no hay resultados */}
                  <button
                    onClick={() => {
                      setNuevoCliente({ nombre: busquedaCliente, ruc_ci: '', telefono: '' })
                      setMostrarModalCliente(true)
                      setMostrarDropdownCliente(false)
                    }}
                    className="w-full px-3 py-2.5 text-left text-sm text-emerald-600 hover:bg-emerald-50 font-medium border-t"
                  >
                    + Crear "{busquedaCliente}"
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Tipo de pago */}
        <div className="bg-white rounded-xl shadow-sm p-4 space-y-3">
          <p className="text-sm font-medium text-gray-700">Tipo de pago</p>
          <div className="grid grid-cols-3 gap-2">
            {[
              { valor: 'efectivo',      icono: '💵', label: 'Efectivo'  },
              { valor: 'transferencia', icono: '🏦', label: 'Transfer.' },
              { valor: 'qr',            icono: '📱', label: 'QR'        },
              { valor: 'debito',        icono: '💳', label: 'Débito'    },
              { valor: 'mixto',         icono: '🔀', label: 'Mixto'     },
              { valor: 'fiado',         icono: '📋', label: 'Fiado'     },
            ].map(op => (
              <button
                key={op.valor}
                onClick={() => cambiarTipoPago(op.valor)}
                className={`
                  flex flex-col items-center py-2 rounded-lg border text-xs font-medium transition-colors
                  ${tipoPago === op.valor
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                    : 'border-gray-200 text-gray-600 hover:border-gray-300'}
                `}
              >
                <span className="text-lg mb-0.5">{op.icono}</span>
                {op.label}
              </button>
            ))}
          </div>

          {/* Condición derivada — solo informativa */}
          <p className="text-xs text-gray-400">
            Condición: <span className="font-medium text-gray-600 capitalize">{condicion}</span>
          </p>

          {tipoPago === 'efectivo' && (
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Monto recibido</label>
              <input
                type="text"
                inputMode="decimal"
                value={montoPagado}
                onChange={e => setMontoPagado(numeroDecimal(e.target.value))}
                placeholder={String(totalFinal)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          )}

            {tipoPago === 'mixto' && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-gray-600">
                  Medios de pago <span className="text-gray-400">(Enter agrega el monto)</span>
                </p>

                {pagoDetalle.length > 0 && (
                  <div className="space-y-1.5">
                    {pagoDetalle.map((p, i) => (
                      <div key={i} className="flex items-center justify-between bg-gray-50 rounded-lg px-3 py-2 text-sm">
                        <span className="capitalize text-gray-700">{p.tipo}</span>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{formatGs(p.monto)}</span>
                          <button
                            type="button"
                            onClick={() => quitarPagoMixto(i)}
                            className="text-gray-400 hover:text-red-500 text-xs"
                          >✕</button>
                        </div>
                      </div>
                    ))}

                    {(totalMixtoPagado > 0 || fiadoMixto > 0) && (
                      <div className="mt-1 space-y-0.5 border-t pt-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-gray-500">Pagado</span>
                          <span className="font-medium text-emerald-700">{formatGs(totalMixtoPagado - fiadoMixto)}</span>
                        </div>
                        {fiadoMixto > 0 && (
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-gray-500">Fiado</span>
                            <span className="font-medium text-amber-600">{formatGs(fiadoMixto)}</span>
                          </div>
                        )}
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-gray-500">Total repartido</span>
                          <span className="font-medium text-gray-700">{formatGs(totalMixtoPagado)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex gap-2 items-end">
                  <select value={nuevoPagoTipo} onChange={e => setNuevoPagoTipo(e.target.value)}
                    className="border border-gray-300 rounded-lg px-2 py-2 text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none">
                    <option value="efectivo">Efectivo</option>
                    <option value="transferencia">Transferencia</option>
                    <option value="qr">QR</option>
                    <option value="debito">Débito</option>
                    <option value="fiado">Fiado</option>
                  </select>
                  <input
                    ref={pagoMontoRef}
                    type="text"
                    inputMode="decimal"
                    value={nuevoPagoMonto}
                    onChange={e => setNuevoPagoMonto(numeroDecimal(e.target.value))}
                    onKeyDown={handlePagoMontoKeyDown}
                    placeholder={faltanteMixto > 0 ? String(Math.round(faltanteMixto)) : '0'}
                    className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
                  <button
                    type="button"
                    onClick={() => agregarPagoMixto(nuevoPagoMonto)}
                    disabled={!nuevoPagoMonto || Number(nuevoPagoMonto) <= 0}
                    className="bg-emerald-100 hover:bg-emerald-200 disabled:opacity-40 disabled:hover:bg-emerald-100 text-emerald-700 text-sm font-medium px-3 py-2 rounded-lg transition-colors"
                  >+</button>
                </div>

                {/* Atajo del caso más común: el resto en efectivo */}
                {faltanteMixto > 0 && (
                  <button
                    type="button"
                    onClick={completarConResto}
                    className="w-full text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg py-2 transition-colors"
                  >
                    Completar con {formatGs(faltanteMixto)} en {nuevoPagoTipo === 'fiado' ? 'fiado' : nuevoPagoTipo}
                  </button>
                )}

                <div className="flex justify-between text-xs text-gray-500">
                  <span>Pagado: <span className="font-medium text-emerald-600">{formatGs(totalMixtoPagado - fiadoMixto)}</span></span>
                  <span>Fiado: <span className="font-medium text-amber-600">{formatGs(fiadoMixto)}</span></span>
                  <span>Falta: <span className={`font-medium ${faltanteMixto > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{formatGs(Math.max(0, faltanteMixto))}</span></span>
                </div>
              </div>
            )}

          <div>
            <label htmlFor="venta-descuento" className="block text-xs font-medium text-gray-600 mb-1">Descuento (Gs.)</label>
            <input
              type="text"
              inputMode="decimal"
              id="venta-descuento"
              value={descuento}
              onChange={e => setDescuento(numeroDecimal(e.target.value))}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        {/* Total */}
        <div className="bg-white rounded-xl shadow-sm p-4 space-y-2 text-sm">
          {descuento > 0 && (
            <div className="flex justify-between text-orange-500">
              <span>Descuento</span>
              <span>- {formatGs(descuento)}</span>
            </div>
          )}
          <div className="flex justify-between font-bold text-base text-gray-800">
            <span>TOTAL</span>
            <span className="text-emerald-600">{formatGs(totalFinal)}</span>
          </div>
          {tipoPago === 'efectivo' && montoPagado && (
            <div className="flex justify-between text-blue-600 font-medium">
              <span>Vuelto</span>
              <span>{formatGs(vuelto)}</span>
            </div>
          )}
          {tipoPago === 'mixto' && totalMixtoPagado >= totalFinal && (
            <div className="flex justify-between text-blue-600 font-medium">
              <span>Vuelto</span>
              <span>{formatGs(totalMixtoPagado - totalFinal)}</span>
            </div>
          )}
        </div>

        {error && (
          <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        {aviso && <p role="status" className="text-sm text-emerald-800">{aviso}</p>}
        {faltante && <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p>Stock insuficiente para {faltante.nombre}. Revisá las cantidades del carrito.</p>
          {puedeReponer && <button type="button" className="block font-semibold underline"
            onClick={() => setReposicion(faltante)}>Reponer {faltante.nombre}</button>}
          {pendienteActualizar !== faltante.producto_id && <button type="button" className="block underline"
            onClick={() => actualizarStock(faltante.producto_id)}>Actualizar stock</button>}
        </div>}
        {pendienteActualizar !== null && <p role="status" className="text-sm text-amber-900">
          No se pudo consultar el stock actual. <button type="button" className="underline"
            onClick={() => actualizarStock(pendienteActualizar)}>Actualizar stock</button>
        </p>}
        <button
          type="button"
          onClick={handleSubmit}
          onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}
          disabled={cargando || carrito.length === 0 || !cajaAbierta}
          className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-4 rounded-xl transition-colors text-base shadow-sm"
        >
          {cargando ? 'Registrando...' : !cajaAbierta ? 'Abrí la caja primero' : `Confirmar · ${formatGs(totalFinal)}`}
        </button>

      </div>

      {/* ── Modal crear cliente rápido ── */}
      {mostrarModalCliente && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm">
            <div className="flex items-center justify-between px-6 py-4 border-b">
              <h2 className="text-lg font-semibold text-gray-800">Nuevo cliente</h2>
              <button
                onClick={() => setMostrarModalCliente(false)}
                className="text-gray-400 hover:text-gray-600 text-xl"
              >✕</button>
            </div>
            <div className="px-6 py-4 space-y-3">
              {[
                { campo: 'nombre',   label: 'Nombre *',  placeholder: 'Ej: Juan Pérez'   },
                { campo: 'ruc_ci',   label: 'RUC / CI',  placeholder: 'Ej: 1234567-8'    },
                { campo: 'telefono', label: 'Teléfono',  placeholder: 'Ej: 0981000000'   },
              ].map(({ campo, label, placeholder }) => (
                <div key={campo}>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
                  <input
                    type="text"
                    value={nuevoCliente[campo]}
                    onChange={e => setNuevoCliente(prev => ({ ...prev, [campo]: e.target.value }))}
                    placeholder={placeholder}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              ))}
              {errorCliente && (
                <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {errorCliente}
                </p>
              )}
              <div className="flex justify-end gap-3 pt-2">
                <button
                  onClick={() => setMostrarModalCliente(false)}
                  className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800 font-medium"
                >
                  Cancelar
                </button>
                <button
                  onClick={crearCliente}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium rounded-lg transition-colors"
                >
                  Crear y seleccionar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal selector de presentación */}
      {showPresSelector && productoParaPres && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm">
            <div className="flex items-center justify-between px-6 py-4 border-b">
              <h2 className="text-lg font-semibold text-gray-800">
                {productoParaPres.nombre}
              </h2>
              <button
                onClick={() => { setShowPresSelector(false); setProductoParaPres(null) }}
                className="text-gray-400 hover:text-gray-600 text-xl"
              >✕</button>
            </div>
            <div className="px-6 py-4 space-y-2">
              <p className="text-sm text-gray-500 mb-2">Seleccioná una presentación:</p>
              {productoParaPres.presentaciones?.map(pres => (
                <button
                  key={pres.id}
                  onClick={() => agregarAlCarrito(productoParaPres, pres)}
                  className="w-full flex items-center justify-between border border-gray-200 rounded-xl px-4 py-3 hover:border-emerald-400 hover:bg-emerald-50 transition-colors text-left"
                >
                  <div>
                    <p className="font-medium text-gray-800">{pres.nombre}</p>
                    <p className="text-xs text-gray-400">
                      Contiene {stockCompartido(contenido(pres), productoParaPres)}. {contenido(pres) !== 1 &&
                        `Equivale a ${completas(productoParaPres.stock, pres)} completas del stock compartido.`}
                    </p>
                  </div>
                  <p className="text-sm font-semibold text-emerald-600">{formatGs(pres.precio_venta)}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {reposicion && <ReposicionVenta productos={productos} seleccion={reposicion}
        onCerrar={() => setReposicion(null)} onRegistrada={reposicionRegistrada} />}
      {asignacionCodigo && <AsignarCodigoVenta productos={productos} seleccion={asignacionCodigo}
        onCerrar={cerrarAsignacionCodigo} onAsignado={codigoAsignado}
        onGestion={gestion => { setAsignacionCodigo(null); setGestionProducto(gestion) }} />}
      {gestionProducto && <Productos gestion={gestionProducto}
        onCerrar={() => setGestionProducto(null)}
        onGuardado={async id => {
          const { data } = await api.get(`/productos/${id}`)
          setProductos(prev => [...prev.filter(p => p.id !== id), data])
          setGestionProducto(null)
        }} />}
    </div>
  )
}

export default NuevaVenta
