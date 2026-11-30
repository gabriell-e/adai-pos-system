import { useEffect, useState } from 'react'
import api from '../../api/axios'
import useOperacion from '../../api/useOperacion'
import Modal from '../../components/Modal'

const gs = n => 'Gs. ' + Number(n).toLocaleString('es-PY')
const campo = 'mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2'

function DetalleFiado({ ruta, fila }) {
  const [abierto, setAbierto] = useState(false)
  const [detalle, setDetalle] = useState(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!abierto) return
    const control = new AbortController()
    api.get(`${ruta}/fiado/${fila.id}`, { signal: control.signal })
      .then(({ data }) => { setDetalle(data); setError(false) })
      .catch(() => { if (!control.signal.aborted) setError(true) })
    return () => control.abort()
  }, [abierto, ruta, fila.id])
  return <details className="rounded-lg border px-3 py-2" onToggle={e => setAbierto(e.currentTarget.open)}>
    <summary className="cursor-pointer text-emerald-800">{fila.numero_factura || `Venta #${fila.id}`} · {gs(fila.monto_fiado)}</summary>
    {abierto && (error ? <p role="alert">No se pudo consultar el detalle. Cerrá y volvé a abrir la venta.</p> :
      !detalle ? <p role="status">Consultando productos…</p> : !detalle.length ? <p>Esta venta no tiene detalle disponible.</p> :
        <ul className="mt-2 space-y-1">
          {detalle.map(item => <li key={item.id} className="flex justify-between gap-2">
            <span>{item.cantidad} × {item.producto}{item.presentacion && ` · ${item.presentacion}`}</span>
            <span className="shrink-0">{gs(item.subtotal)}</span>
          </li>)}
        </ul>)}
  </details>
}

export default function CobroCliente({ cliente, onCerrar, onActualizada }) {
  const operar = useOperacion()
  const [datos, setDatos] = useState(null)
  const [venta, setVenta] = useState('')
  const [monto, setMonto] = useState('')
  const [medio, setMedio] = useState('efectivo')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState(null)
  const [recarga, setRecarga] = useState(0)
  const ruta = `/clientes/${cliente.id}`

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([api.get(ruta, { signal: controller.signal }), api.get(ruta + '/historial', { signal: controller.signal })])
      .then(([ficha, historial]) => {
        setDatos({ ficha: ficha.data, filas: historial.data })
        setError('')
      }).catch(() => { if (!controller.signal.aborted) setError('No se pudo verificar la deuda del cliente.') })
    return () => controller.abort()
  }, [ruta, recarga])

  const saldo = datos?.ficha.deuda_total ?? cliente.deuda_total
  const seleccionada = datos?.filas.find(fila => String(fila.id) === venta)
  const limite = seleccionada?.monto_fiado ?? saldo
  const valor = Number(monto)
  const cobrable = Boolean(datos && limite > 0 && (seleccionada || !datos.ficha.deuda_indeterminada))
  const montoValido = Number.isSafeInteger(valor) && valor > 0 && valor <= limite

  const cobrar = async e => {
    e.preventDefault()
    if (ocupado || !cobrable || !montoValido) return
    setOcupado(true)
    setError('')
    try {
      const destino = seleccionada ? `${ruta}/fiado/${seleccionada.id}/cobrar` : ruta + '/fiado/cobrar'
      await operar('POST', destino, { monto: valor, medio })
    } catch (err) {
      setError(err.response?.data?.error || 'No se recibió confirmación. Reintentá con los mismos datos.')
      setOcupado(false)
      return
    }
    setAviso(`Cobro registrado por ${gs(valor)}.`)
    setMonto('')
    setVenta('')
    setDatos(null)
    onActualizada(cliente.id, saldo - valor)
    setRecarga(n => n + 1)
    setOcupado(false)
  }

  const saldoLista = datos?.ficha.deuda_total

  return <Modal titulo={`Cobrar fiado a ${cliente.nombre}`} onCerrar={onCerrar} ocupado={ocupado}>
    <form onSubmit={cobrar} className="space-y-4 text-sm">
      <p className="rounded-lg bg-amber-50 p-3 font-medium">Deuda pendiente verificada: {gs(saldo)}</p>
      {aviso && <p role="status" className="text-emerald-800">{aviso}</p>}
      {datos?.ficha.deuda_indeterminada === 1 && <p className="text-amber-800">
        Parte de la deuda requiere conciliación. Podés cobrar una de las ventas con saldo verificado.
      </p>}
      {!datos && !error && <p role="status">Consultando saldos…</p>}
      {datos && !saldoLista && <p>No hay saldos verificados pendientes.</p>}
      {datos && saldoLista > 0 && <fieldset disabled={ocupado} className="space-y-3">
        <label className="block">Aplicar a
          <select className={campo} value={venta} onChange={e => { setVenta(e.target.value); setMonto('') }}>
            <option value="">{datos.ficha.deuda_indeterminada ? 'Elegí una venta' : 'Todas las ventas, de la más antigua a la más nueva'}</option>
            {datos.filas.map(fila => <option key={fila.id} value={fila.id}>
              {(fila.numero_factura || 'Venta #' + fila.id)} · {fila.creado_en.slice(0, 10)} · {gs(fila.monto_fiado)}
            </option>)}
          </select>
        </label>
        <div className="space-y-1">
          <p className="font-medium">Productos de las ventas pendientes</p>
          {datos.filas.map(fila => <DetalleFiado key={fila.id} ruta={ruta} fila={fila} />)}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label>Monto a cobrar (Gs.)
            <input className={campo} type="number" inputMode="numeric" step="1" min="1" max={limite}
              value={monto} onChange={e => setMonto(e.target.value)} disabled={!cobrable} required />
          </label>
          <label>Medio de pago
            <select className={campo} value={medio} onChange={e => setMedio(e.target.value)}>
              <option value="efectivo">Efectivo</option>
              <option value="transferencia">Transferencia</option>
              <option value="qr">QR</option>
              <option value="debito">Débito</option>
            </select>
          </label>
        </div>
        <button type="button" disabled={!cobrable} className="font-medium text-emerald-700 disabled:opacity-50"
          onClick={() => setMonto(String(limite))}>Cobrar la totalidad {seleccionada ? 'de esta venta' : ''}</button>
        <p className="font-medium">Saldo restante previsto: {montoValido && cobrable ? gs(saldo - valor) : '—'}</p>
      </fieldset>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {!datos && error && <button type="button" className="rounded-lg border px-3 py-2"
          onClick={() => { setError(''); setRecarga(n => n + 1) }}>Actualizar deuda</button>}
        <button type="button" disabled={ocupado} className="rounded-lg border px-3 py-2" onClick={onCerrar}>
          {aviso ? 'Cerrar' : 'Cancelar'}
        </button>
        <button disabled={ocupado || !cobrable || !montoValido}
          className="rounded-lg bg-emerald-700 px-3 py-2 font-medium text-white disabled:opacity-50">
          {ocupado ? 'Registrando…' : 'Confirmar cobro'}
        </button>
      </div>
    </form>
  </Modal>
}
