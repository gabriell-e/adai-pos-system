import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../../api/axios'
import useOperacion from '../../api/useOperacion'
import Modal from '../../components/Modal'

const campo = 'block w-full rounded-lg border border-gray-300 bg-white px-3 py-2'
const moneda = valor => 'Gs. ' + Number(valor).toLocaleString('es-PY')
const correlativo = numero => String(Number(numero)).padStart(7, '0')

function AsociarComprobante({ venta, onAsociado, onCerrar }) {
  const operar = useOperacion()
  const pendiente = useRef(false)
  const [talonarios, setTalonarios] = useState(null)
  const [talonarioId, setTalonarioId] = useState('')
  const diaVenta = venta.creado_en?.slice(0, 10) || ''
  const [fecha, setFecha] = useState(diaVenta)
  const [numero, setNumero] = useState('')
  const [verificado, setVerificado] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    api.get('/configuracion/talonarios', { signal: controller.signal })
      .then(({ data }) => setTalonarios(data))
      .catch(() => {
        if (!controller.signal.aborted) setError('No se pudieron consultar los talonarios. Volvé a abrir el formulario.')
      })
    return () => controller.abort()
  }, [])

  const talonario = talonarios?.find(t => String(t.id) === talonarioId)
  const formatoValido = /^[0-9]{1,7}$/.test(numero) && Number(numero) > 0
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Asuncion' })
  const desde = talonario?.timbrado_inicio > diaVenta ? talonario.timbrado_inicio : diaVenta
  const hasta = talonario?.timbrado_vencimiento < hoy ? talonario.timbrado_vencimiento : hoy
  const fechaValida = Boolean(fecha && fecha >= desde && fecha <= hasta)
  const cambiar = (actualizar, valor) => {
    actualizar(valor)
    setVerificado(false)
    setError('')
  }

  const guardar = async e => {
    e.preventDefault()
    if (pendiente.current || !talonario || !formatoValido || !fechaValida || !verificado) return
    if (Number(numero) < talonario.factura_desde || Number(numero) > talonario.factura_hasta) {
      setError('El número está fuera del rango del talonario seleccionado.')
      return
    }
    pendiente.current = true
    setGuardando(true)
    setError('')
    try {
      const { data } = await operar('POST', '/ventas/' + venta.id + '/comprobante', {
        configuracion_id: talonario.id,
        numero: Number(numero),
        fecha_emision: fecha
      })
      onAsociado(data)
    } catch (err) {
      setError(err.response?.data?.error || 'No se recibió confirmación. Reintentá con los mismos datos.')
    } finally {
      pendiente.current = false
      setGuardando(false)
    }
  }

  return <Modal titulo="Asociar factura física" onCerrar={onCerrar} ocupado={guardando}>
    <p className="mb-3 text-sm text-gray-700">
      Copiá el número y la fecha del papel. El talonario también puede incluir números usados fuera de ADAI.
    </p>
    {!talonarios && !error && <p role="status" className="text-sm">Cargando talonarios…</p>}
    {talonarios?.length === 0 && <p className="text-sm">
      Confirmá el rango impreso del talonario en <Link to="/configuracion" className="underline">Configuración</Link>.
    </p>}
    {talonarios?.length > 0 && <form onSubmit={guardar} className="space-y-4 text-sm">
      <fieldset disabled={guardando} className="space-y-3">
        <label className="block">Talonario
          <select value={talonarioId} onChange={e => cambiar(setTalonarioId, e.target.value)} required className={campo}>
            <option value="">Elegí un talonario</option>
            {talonarios.map(t => <option key={t.id} value={t.id} disabled={t.disponibles === 0}>
              {t.timbrado} · {t.establecimiento}-{t.punto_expedicion} · {correlativo(t.factura_desde)}–{correlativo(t.factura_hasta)}
              {' · '}{t.timbrado_inicio} a {t.timbrado_vencimiento}{t.disponibles === 0 ? ' · Agotado en ADAI' : ''}
            </option>)}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Número impreso
            <input inputMode="numeric" pattern="[0-9]{1,7}" maxLength={7} required value={numero}
              onChange={e => cambiar(setNumero, e.target.value)} className={campo} />
          </label>
          <label>Fecha de emisión
            <input type="date" required min={desde || undefined} max={hasta} value={fecha}
              onChange={e => cambiar(setFecha, e.target.value)} className={campo} />
          </label>
        </div>
      </fieldset>
      {talonario && fecha && !fechaValida && <p className="text-amber-900">
        La fecha debe estar dentro de la vigencia del talonario, desde el día de la venta hasta hoy.
      </p>}
      {talonario && formatoValido && <p className="rounded-lg bg-gray-100 p-3">
        <strong>{talonario.establecimiento}-{talonario.punto_expedicion}-{correlativo(numero)}</strong>
        <span className="block">Timbrado {talonario.timbrado} · Venta {moneda(venta.total)}</span>
      </p>}
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={verificado} disabled={guardando || !talonario || !formatoValido || !fechaValida}
          onChange={e => setVerificado(e.target.checked)} required />
        <span>Verifiqué el número, la fecha y los importes en la factura física.</span>
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCerrar} disabled={guardando} className="rounded-lg border px-3 py-2">Cancelar</button>
        <button disabled={guardando || !talonario || !formatoValido || !fechaValida || !verificado}
          className="rounded-lg bg-emerald-700 px-3 py-2 font-medium text-white disabled:opacity-50">
          {guardando ? 'Guardando…' : 'Confirmar asociación'}
        </button>
      </div>
    </form>}
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
  </Modal>
}

export default function ComprobantePreimpreso({ venta, habilitado, onAsociado }) {
  const [abierto, setAbierto] = useState(false)
  const documento = venta.comprobante
  const numero = documento?.numero_factura || venta.numero_factura

  return <section className="mb-4 rounded-xl bg-white p-5 text-sm" aria-label="Factura física">
    <h2 className="mb-2 font-semibold text-gray-800">Factura física</h2>
    {numero ? <>
      <p className="font-mono font-semibold">{numero}</p>
      {(documento?.timbrado || venta.timbrado) && <p>Timbrado {documento?.timbrado || venta.timbrado}</p>}
      {documento && <>
        <p>Fecha de emisión {documento.fecha_emision} · {documento.condicion_venta}</p>
        <p>{documento.razon_social} · RUC {documento.ruc}</p>
        <p>Total {moneda(documento.total)} · IVA 10 % {moneda(documento.iva_10)} · IVA 5 % {moneda(documento.iva_5)}</p>
        <p>Gravado 10 % {moneda(documento.subtotal_gravado_10)} · Gravado 5 % {moneda(documento.subtotal_gravado_5)} · Exento {moneda(documento.subtotal_exento)}</p>
      </>}
      {venta.estado === 'anulada' && <p className="mt-2 text-amber-800">
        La venta está anulada en ADAI. Verificá el trámite fiscal de la factura física por separado.
      </p>}
    </> : <>
      <p className="text-gray-600">Sin factura física asociada.</p>
      {habilitado && venta.estado === 'completada' && <button type="button" onClick={() => setAbierto(true)}
        className="mt-3 rounded-lg border border-emerald-600 px-3 py-2 font-medium text-emerald-800">
        Asociar factura física
      </button>}
    </>}
    {abierto && <AsociarComprobante venta={venta} onCerrar={() => setAbierto(false)}
      onAsociado={respuesta => { setAbierto(false); onAsociado(respuesta) }} />}
  </section>
}
