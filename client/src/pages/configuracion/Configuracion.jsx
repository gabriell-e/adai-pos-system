import { useState, useEffect, useCallback } from 'react'
import api from '../../api/axios'
import useFormValidacion from '../../utils/useFormValidacion'
import { soloTelefono, limpiar } from '../../utils/validar'

const valoresIniciales = {
  razon_social:         '',
  ruc:                  '',
  direccion:            '',
  telefono:             '',
  timbrado:             '',
  timbrado_inicio:      '',
  timbrado_vencimiento: '',
  factura_desde:        '',
  factura_hasta:        '',
  punto_expedicion:     '001',
  establecimiento:      '001'
}

const reglas = {
  razon_social: { label: 'La razón social', requerido: true,  maxLength: 100 },
  ruc:          { label: 'El RUC',          requerido: true,  maxLength: 20  },
  timbrado:     { label: 'El timbrado',     requerido: true,  maxLength: 20  },
  timbrado_inicio: { label: 'El inicio del timbrado', requerido: true },
  timbrado_vencimiento: { label: 'El vencimiento del timbrado', requerido: true },
  telefono: {
    label:     'Teléfono',
    requerido: false,
    validador: soloTelefono,
    mensaje:   'Solo números, +, espacios y guiones'
  }
}

const Configuracion = () => {
  const [cargando, setCargando]   = useState(true)
  const [talonarios, setTalonarios] = useState([])
  const [rangoPorConfirmar, setRangoPorConfirmar] = useState(false)
  const [errorTalonarios, setErrorTalonarios] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [exito, setExito]         = useState(false)
  const [errorApi, setErrorApi]   = useState('')

  const { form, errores, handleChange, validar, resetear } =
    useFormValidacion(valoresIniciales, reglas)

  const consultarTalonarios = useCallback((signal) => {
    return api.get('/configuracion/talonarios', { signal })
      .then(({ data }) => {
        setTalonarios(data)
        setErrorTalonarios('')
      })
      .catch(() => {
        if (!signal?.aborted) setErrorTalonarios('No se pudo consultar el historial de talonarios.')
      })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    consultarTalonarios(controller.signal)
    api.get('/configuracion', { signal: controller.signal })
      .then(res => {
        const c = res.data
        setRangoPorConfirmar(!c.talonario_confirmado)
        resetear({
          razon_social:         c.razon_social         || '',
          ruc:                  c.ruc                  || '',
          direccion:            c.direccion             || '',
          telefono:             c.telefono              || '',
          timbrado:             c.timbrado              || '',
          timbrado_inicio:      c.timbrado_inicio?.slice(0, 10) || '',
          timbrado_vencimiento: c.timbrado_vencimiento?.slice(0, 10) || '',
          factura_desde:        c.talonario_confirmado ? String(c.factura_desde) : '',
          factura_hasta:        c.talonario_confirmado ? String(c.factura_hasta) : '',
          punto_expedicion:     c.punto_expedicion      || '001',
          establecimiento:      c.establecimiento       || '001'
        })
      })
      .catch(err => { if (!controller.signal.aborted && err.response?.status !== 404) setErrorApi('No se pudo cargar la configuración') }) // Si no existe config aún, formulario vacío
      .finally(() => { if (!controller.signal.aborted) setCargando(false) })
    return () => controller.abort()
  }, [consultarTalonarios, resetear])

  const handleSubmit = async (e) => {
    e.preventDefault()
    setErrorApi('')
    setExito(false)
    if (!validar()) return

    setGuardando(true)
    try {
      await api.post('/configuracion', {
        razon_social:         limpiar(form.razon_social),
        ruc:                  form.ruc.trim(),
        direccion:            form.direccion  || null,
        telefono:             form.telefono   || null,
        timbrado:             form.timbrado.trim(),
        timbrado_inicio:      form.timbrado_inicio,
        timbrado_vencimiento: form.timbrado_vencimiento || null,
        factura_desde:        Number(form.factura_desde),
        factura_hasta:        form.factura_hasta ? Number(form.factura_hasta) : null,
        punto_expedicion:     form.punto_expedicion || '001',
        establecimiento:      form.establecimiento  || '001'
      })
      setRangoPorConfirmar(false)
      await consultarTalonarios()
      setExito(true)
      setTimeout(() => setExito(false), 3000)
    } catch (err) {
      setErrorApi(err.response?.data?.error || 'Error al guardar')
    } finally {
      setGuardando(false)
    }
  }

  if (cargando) return (
    <div className="flex justify-center items-center h-64">
      <p className="text-gray-400">Cargando configuración...</p>
    </div>
  )

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-800">Configuración</h1>
        <p className="text-sm text-gray-500 mt-0.5">Datos del negocio y facturación</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">

        {/* Datos del negocio */}
        <div className="bg-white rounded-xl shadow-sm p-6 space-y-4">
          <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
            Datos del negocio
          </h2>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Razón social <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={form.razon_social}
              onChange={e => handleChange('razon_social', e.target.value)}
              placeholder="Ej: Despensa Adai"
              className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2
                ${errores.razon_social ? 'border-red-400 focus:ring-red-400' : 'border-gray-300 focus:ring-emerald-500'}`}
            />
            {errores.razon_social && <p className="text-red-500 text-xs mt-1">{errores.razon_social}</p>}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                RUC <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={form.ruc}
                onChange={e => handleChange('ruc', e.target.value)}
                placeholder="Ej: 1234567-8"
                className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2
                  ${errores.ruc ? 'border-red-400 focus:ring-red-400' : 'border-gray-300 focus:ring-emerald-500'}`}
              />
              {errores.ruc && <p className="text-red-500 text-xs mt-1">{errores.ruc}</p>}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Teléfono</label>
              <input
                type="text"
                value={form.telefono}
                onChange={e => handleChange('telefono', e.target.value)}
                placeholder="Ej: 0981000000"
                className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2
                  ${errores.telefono ? 'border-red-400 focus:ring-red-400' : 'border-gray-300 focus:ring-emerald-500'}`}
              />
              {errores.telefono && <p className="text-red-500 text-xs mt-1">{errores.telefono}</p>}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Dirección</label>
            <input
              type="text"
              value={form.direccion}
              onChange={e => handleChange('direccion', e.target.value)}
              placeholder="Ej: Lambaré, Central, Paraguay"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        {/* Datos de facturación */}
        <div className="bg-white rounded-xl shadow-sm p-6 space-y-4">
          <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
            Talonario de facturas físicas
          </h2>

          {rangoPorConfirmar && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Confirmá el primer y el último número impresos del talonario. Los números de la configuración anterior podían ser el siguiente correlativo.
          </p>}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Establecimiento
              </label>
              <input
                type="text"
                value={form.establecimiento}
                onChange={e => handleChange('establecimiento', e.target.value)}
                placeholder="001"
                maxLength={3}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Punto de expedición
              </label>
              <input
                type="text"
                value={form.punto_expedicion}
                onChange={e => handleChange('punto_expedicion', e.target.value)}
                placeholder="001"
                maxLength={3}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Timbrado <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={form.timbrado}
              onChange={e => handleChange('timbrado', e.target.value)}
              placeholder="Ej: 12345678"
              className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2
                ${errores.timbrado ? 'border-red-400 focus:ring-red-400' : 'border-gray-300 focus:ring-emerald-500'}`}
            />
            {errores.timbrado && <p className="text-red-500 text-xs mt-1">{errores.timbrado}</p>}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Inicio timbrado <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                value={form.timbrado_inicio}
                onChange={e => handleChange('timbrado_inicio', e.target.value)}
                className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2
                  ${errores.timbrado_inicio ? 'border-red-400 focus:ring-red-400' : 'border-gray-300 focus:ring-emerald-500'}`}
              />
              {errores.timbrado_inicio && <p className="text-red-500 text-xs mt-1">{errores.timbrado_inicio}</p>}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Vencimiento timbrado <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                required
                value={form.timbrado_vencimiento}
                onChange={e => handleChange('timbrado_vencimiento', e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-gray-700">
              Primer número del talonario
              <input type="number" required min="1" max="9999999" step="1" value={form.factura_desde}
                onChange={e => handleChange('factura_desde', e.target.value)}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
            </label>
            <label className="block text-sm font-medium text-gray-700">
              Último número del talonario
              <input type="number" required min="1" max="9999999" step="1" value={form.factura_hasta}
                onChange={e => handleChange('factura_hasta', e.target.value)}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
            </label>
          </div>
          <p className="text-xs text-gray-600">
            Cargá el rango impreso. Al cambiar de talonario, los anteriores quedan disponibles para registrar facturas históricas.
          </p>
        </div>

        {errorApi && (
          <p className="text-red-500 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {errorApi}
          </p>
        )}

        {exito && (
          <p className="text-emerald-600 text-sm bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            ✅ Configuración guardada correctamente
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={guardando}
            className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
          >
            {guardando ? 'Guardando...' : 'Guardar configuración'}
          </button>
        </div>

      </form>
      <section className="mt-6 rounded-xl bg-white p-6 text-sm shadow-sm">
        <h2 className="mb-3 font-semibold text-gray-800">Historial de talonarios</h2>
        {errorTalonarios ? <p role="alert" className="text-red-700">{errorTalonarios}</p> :
          talonarios.length === 0 ? <p className="text-gray-600">Aún no hay rangos confirmados.</p> :
            <ul className="divide-y divide-gray-100">
              {talonarios.map(t => <li key={t.id} className="py-2">
                <span className="font-medium">Timbrado {t.timbrado} · {t.establecimiento}-{t.punto_expedicion}</span>
                <span className="block text-gray-600">
                  {String(t.factura_desde).padStart(7, '0')} a {String(t.factura_hasta).padStart(7, '0')} · {t.timbrado_inicio} a {t.timbrado_vencimiento}
                </span>
              </li>)}
            </ul>}
      </section>
    </div>
  )
}

export default Configuracion