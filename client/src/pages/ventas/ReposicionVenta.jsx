import { useEffect, useState } from 'react'
import Modal from '../../components/Modal'
import api from '../../api/axios'
import useOperacion from '../../api/useOperacion'
import { numeroDecimal } from '../../utils/validar'
import { contenido, cantidadesFraccionarias, opcionPresentacion, stockCompartido, formatoCantidad } from '../../utils/presentaciones'

const campo = 'mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2'
const formatoGs = new Intl.NumberFormat('es-PY', { maximumFractionDigits: 4 })

export default function ReposicionVenta({ productos, seleccion, onCerrar, onRegistrada }) {
  const operar = useOperacion()
  const [productoId, setProductoId] = useState(seleccion.producto_id)
  const [presentacionId, setPresentacionId] = useState(seleccion.presentation_id ?? '')
  const [cantidad, setCantidad] = useState('')
  const [origen, setOrigen] = useState('existente')
  const [motivo, setMotivo] = useState('')
  const [costo, setCosto] = useState('')
  const [proveedor, setProveedor] = useState('')
  const [proveedores, setProveedores] = useState([])
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  const [errorProveedores, setErrorProveedores] = useState('')

  useEffect(() => {
    if (origen !== 'compra') return
    const controller = new AbortController()
    api.get('/proveedores', { signal: controller.signal }).then(({ data }) => {
      setProveedores(data.filter(p => p.activo))
      setErrorProveedores('')
    }).catch(() => { if (!controller.signal.aborted) setErrorProveedores('No se pudieron cargar los proveedores') })
    return () => controller.abort()
  }, [origen])

  const producto = productos.find(p => p.id === Number(productoId))
  const presentacion = producto?.presentaciones?.find(p => p.id === Number(presentacionId))
  const valor = Number(cantidad)
  const base = valor * contenido(presentacion)
  const puedeFraccionar = cantidadesFraccionarias(producto) && contenido(presentacion) === 1

  const guardar = async e => {
    e.preventDefault()
    if (ocupado) return
    setError('')
    if (!producto || !Number.isFinite(valor) || valor <= 0 || (!puedeFraccionar && !Number.isInteger(valor)))
      return setError('Elegí un producto y una cantidad válida para esa presentación.')
    if (origen !== 'existente' && !motivo.trim()) return setError('Ingresá una observación.')
    if (origen === 'compra' && !(Number(costo) > 0 && Number.isFinite(Number(costo))))
      return setError('Ingresá el importe efectivamente pagado por cada presentación.')
    setOcupado(true)
    let data
    try {
      const item = { cantidad: valor, presentation_id: presentacion?.id ?? null, contenido_esperado: contenido(presentacion) }
      const respuesta = origen === 'compra' ? await operar('POST', '/compras', {
        proveedor_id: proveedor ? Number(proveedor) : null,
        motivo_reposicion: motivo.trim(),
        items: [{ ...item, producto_id: producto.id, unidad_inventario: !presentacion, precio_unitario: Number(costo) }]
      }) : await operar('POST', `/productos/${producto.id}/reposiciones`, { ...item, origen, motivo: motivo.trim() })
      data = respuesta.data
    } catch (err) {
      setError(err.response?.data?.error || 'No se recibió confirmación. Reintentá con los mismos datos.')
      setOcupado(false)
      return
    }
    onRegistrada(producto.id, data)
  }

  return <Modal titulo="Reponer stock" onCerrar={onCerrar} ocupado={ocupado}>
    <form onSubmit={guardar} className="space-y-3 text-sm">
      <fieldset disabled={ocupado} className="space-y-3">
        <label className="block">Producto
          <select className={campo} value={productoId} onChange={e => {
            setProductoId(Number(e.target.value)); setPresentacionId(''); setCosto('')
          }}>
            {productos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-[2fr_1fr] gap-3">
          <label className="min-w-0">Presentación
            <select className={campo} value={presentacionId} onChange={e => { setPresentacionId(e.target.value); setCosto('') }}>
              <option value="">Unidad de inventario ({stockCompartido(1, producto)})</option>
              {producto?.presentaciones?.map(p => <option key={p.id} value={p.id}>{opcionPresentacion(p, producto)}</option>)}
            </select>
          </label>
          <label>Cantidad
            <input className={campo} inputMode={puedeFraccionar ? 'decimal' : 'numeric'} value={cantidad} required
              onChange={e => setCantidad(numeroDecimal(e.target.value))} />
          </label>
        </div>
        <p className="text-gray-600">
          Disponible {stockCompartido(producto?.stock ?? 0, producto)}. Ingreso {stockCompartido(Number.isFinite(base) ? base : 0, producto)}.
        </p>
        <label className="block">Origen
          <select className={campo} value={origen} onChange={e => setOrigen(e.target.value)}>
            <option value="existente">Mercadería existente sin registrar</option>
            <option value="ajuste">Otro (ajuste de inventario)</option>
            <option value="compra">Compra nueva</option>
          </select>
        </label>
        {origen === 'compra' && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label>Costo por presentación (Gs.)
            <input className={campo} inputMode="decimal" value={costo} required onChange={e => setCosto(numeroDecimal(e.target.value))} />
          </label>
          <label>Proveedor
            <select className={campo} value={proveedor} onChange={e => setProveedor(e.target.value)}>
              <option value="">Opcional</option>
              {proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select>
          </label>
          {errorProveedores && <p role="status" className="text-amber-700">{errorProveedores}</p>}
          {Number(costo) > 0 && valor > 0 && <p className="sm:col-span-2 text-gray-600">
            Total Gs. {formatoGs.format(valor * Number(costo))} · Gs. {formatoCantidad(Number(costo) / contenido(presentacion))} por unidad de inventario
          </p>}
        </div>}
        <label className="block">Observación {origen === 'existente' && '(opcional)'}
          <input className={campo} maxLength={180} value={motivo} required={origen !== 'existente'} onChange={e => setMotivo(e.target.value)} />
        </label>
      </fieldset>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCerrar} disabled={ocupado} className="rounded-lg border px-3 py-2">Cancelar</button>
        <button disabled={ocupado} className="rounded-lg bg-emerald-700 px-3 py-2 font-medium text-white disabled:opacity-50">
          {ocupado ? 'Registrando…' : 'Confirmar ingreso'}
        </button>
      </div>
    </form>
  </Modal>
}
