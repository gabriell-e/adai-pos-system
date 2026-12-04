import { useRef, useState } from 'react'
import api from '../../api/axios'
import Modal from '../../components/Modal'
import { buscarProductos } from '../../utils/buscar'
import { opcionPresentacion } from '../../utils/presentaciones'

const AsignarCodigoVenta = ({ productos, seleccion, onCerrar, onAsignado, onGestion }) => {
  const [busqueda, setBusqueda] = useState('')
  const [productoId, setProductoId] = useState(seleccion.productoId ?? null)
  const [destinoElegido, setDestino] = useState(null)
  const [codigo, setCodigo] = useState(seleccion.codigo ?? '')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const enCurso = useRef(false)
  const producto = productos.find(p => p.id === productoId)
  const destino = destinoElegido ?? (producto && !producto.codigo_barras ? 'producto' : '')
  const resultados = busqueda.trim() ? buscarProductos(productos, busqueda).slice(0, 12) : []

  const guardar = async () => {
    if (enCurso.current || !producto || !destino || !codigo.trim()) return
    enCurso.current = true
    setGuardando(true)
    setError('')
    try {
      const { data } = await api.patch(`/productos/${producto.id}/codigo-barras`, {
        codigo_barras: codigo.trim(),
        presentacion_id: destino === 'producto' ? null : Number(destino)
      })
      onAsignado(data, codigo.trim())
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo guardar el código')
      enCurso.current = false
      setGuardando(false)
    }
  }

  return (
    <Modal titulo={seleccion.codigo ? 'Asociar código desconocido' : 'Asignar código de barras'}
      onCerrar={onCerrar} ocupado={guardando}>
      <div className="space-y-4">
        {seleccion.codigo ? <p className="font-mono break-all">{seleccion.codigo}</p> :
          <label className="block text-sm">
            Código de barras
            <input autoFocus value={codigo} disabled={guardando} onChange={e => setCodigo(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}
              className="mt-1 w-full rounded-lg border px-3 py-2" />
          </label>}
        {!seleccion.productoId && <label className="block text-sm">
          Buscar producto existente
          <input autoFocus value={busqueda} disabled={guardando} onChange={e => setBusqueda(e.target.value)}
            className="mt-1 w-full rounded-lg border px-3 py-2" />
        </label>}
        {!seleccion.productoId && resultados.length > 0 && (
          <ul className="max-h-40 overflow-y-auto rounded-lg border">
            {resultados.map(p => <li key={p.id}>
              <button type="button" disabled={guardando} aria-pressed={p.id === productoId}
                className="w-full px-3 py-2 text-left text-sm aria-pressed:bg-emerald-100"
                onClick={() => { setProductoId(p.id); setDestino(null); setError('') }}>{p.nombre}</button>
            </li>)}
          </ul>
        )}
        {producto && <label className="block text-sm">
          Asignar código a
          <select value={destino} disabled={guardando} onChange={e => { setDestino(e.target.value); setError('') }}
            className="mt-1 w-full rounded-lg border px-3 py-2">
            <option value="" disabled>Elegí una presentación</option>
            {!producto.codigo_barras && <option value="producto">Producto (unidad)</option>}
            {producto.presentaciones?.filter(p => !p.codigo_barras).map(p =>
              <option key={p.id} value={p.id}>Presentación · {opcionPresentacion(p, producto)}</option>
            )}
          </select>
        </label>}
        {seleccion.codigo && <div className="flex flex-wrap gap-3 text-sm text-emerald-700">
          <button type="button" disabled={guardando} onClick={() => onGestion({ codigo })}>Crear producto</button>
          {producto && <>
            <button type="button" disabled={guardando} onClick={() => onGestion({ codigo, producto })}>Editar producto</button>
            <button type="button" disabled={guardando} onClick={() => onGestion({ codigo, producto, presentaciones: true })}>Gestionar presentaciones</button>
          </>}
        </div>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={guardando} onClick={onCerrar} className="px-3 py-2 text-sm">Cancelar</button>
          <button type="button" disabled={guardando || !destino || !codigo.trim()} onClick={guardar}
            className="rounded-lg bg-emerald-600 px-3 py-2 text-sm text-white disabled:opacity-50">
            {guardando ? 'Guardando…' : 'Guardar código'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default AsignarCodigoVenta
