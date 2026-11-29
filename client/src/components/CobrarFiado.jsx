import { useState } from 'react'
import useOperacion from '../api/useOperacion'

export default function CobrarFiado({ ruta, saldo, onCobrado, method = 'PATCH' }) {
  const operar = useOperacion()
  const [abierto, setAbierto] = useState(false)
  const [monto, setMonto] = useState('')
  const [medio, setMedio] = useState('efectivo')
  const [pendiente, setPendiente] = useState(false)
  const [error, setError] = useState('')

  const cobrar = async event => {
    event.preventDefault()
    if (pendiente) return
    setError('')
    setPendiente(true)
    try {
      const { data } = await operar(method, ruta, { monto: Number(monto), medio })
      setAbierto(false)
      onCobrado(data)
    } catch (err) {
      setError(err.response?.data?.error || 'No se confirmó el cobro. Reintentá con el mismo importe y medio.')
    } finally {
      setPendiente(false)
    }
  }

  if (!abierto) return <button type="button" className="text-emerald-700 font-medium text-sm"
    onClick={() => { setMonto(String(saldo)); setAbierto(true) }}>Cobrar fiado</button>

  return <form onSubmit={cobrar} className="flex flex-wrap items-end gap-2 text-sm">
    <label>Importe en Gs.
      <input className="block border rounded p-1 w-32" type="number" step="1" min="1" max={saldo}
        value={monto} onChange={e => setMonto(e.target.value)} disabled={pendiente} required />
    </label>
    <label>Medio de pago
      <select className="block border rounded p-1" value={medio} onChange={e => setMedio(e.target.value)} disabled={pendiente}>
        <option value="efectivo">Efectivo</option>
        <option value="transferencia">Transferencia</option>
        <option value="qr">QR</option>
        <option value="debito">Débito</option>
      </select>
    </label>
    <button disabled={pendiente} className="text-emerald-700 font-medium">Registrar cobro</button>
    <button disabled={pendiente} type="button" onClick={() => { setAbierto(false); setError('') }}>Cancelar</button>
    {error && <p role="alert" className="w-full text-red-600">{error}</p>}
  </form>
}
