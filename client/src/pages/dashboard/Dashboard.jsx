import { useAuth } from '../../context/AuthContext'
import { useState, useEffect, lazy, Suspense } from 'react'
import { Link } from 'react-router-dom'
import api from '../../api/axios'

// recharts pesa ~430 kB, se carga aparte para no frenar el arranque
const Graficas = lazy(() => import('./Graficas'))

const formatGs    = n => `Gs. ${Number(n || 0).toLocaleString('es-PY')}`
const montoVisible = n => n == null ? '—' : formatGs(n)
const colorResultado = n => n == null ? 'text-gray-800' : n >= 0 ? 'text-emerald-600' : 'text-red-600'
const formatFecha = f => new Date(f).toLocaleString('es-PY', { dateStyle: 'short', timeStyle: 'short' })

// `grande` agranda el número para los montos que se leen de un vistazo. Sin
// él queda igual que los otros cuadros, con el mismo tamaño de fuente.
// El monto grande baja un escalón en pantallas chicas y puede partirse, porque
// en guaraníes un total de siete u ocho dígitos no entra en un solo renglón.
const Stat = ({ label, valor, sub, color = 'text-gray-800', grande = false }) => (
  <div className="bg-white rounded-xl shadow-sm p-5">
    <p className="text-sm text-gray-500 mb-1">{label}</p>
    <p className={`font-bold break-words ${grande ? 'text-3xl sm:text-4xl leading-tight' : 'text-2xl'} ${color}`}>{valor}</p>
    {sub && <p className="text-xs text-gray-400 mt-1">{sub}</p>}
  </div>
)

// Desglose de cómo se cobró el día. El local pidió ver efectivo, transferencia
// y deuda por separado, con la suma y el total.
//
// "Otros" solo aparece si hay algo: las ventas pueden pagarse con QR, débito o
// tarjeta, y si se omitieran el total de abajo no cerraría con "Ventas hoy".
//
// El mismo cuadro se reutiliza para la ganancia neta: cambian los rubros y la
// cuenta. Ahí las líneas que se restan van en negativo, para que se vea la
// cuenta completa y no solo el resultado.
const StatDesglose = ({ titulo, lineas, total, vacio = 'Sin datos', totalClase = 'text-gray-800' }) => {
  const conDatos = lineas.filter(l => l.monto !== 0)
  return (
    <div className="bg-white rounded-xl shadow-sm p-5">
      <p className="text-sm text-gray-500 mb-2">{titulo}</p>
      <div className="space-y-1">
        {conDatos.length === 0 ? (
          <p className="text-sm text-gray-400">{vacio}</p>
        ) : conDatos.map(l => (
          <div key={l.clave} className="flex items-center justify-between text-sm">
            <span className="text-gray-600">{l.etiqueta}</span>
            <span className={`font-medium ${l.clase}`}>{montoVisible(l.monto)}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between border-t mt-2 pt-2">
        <span className="text-sm text-gray-500">Total</span>
        <span className={`font-bold ${totalClase}`}>{montoVisible(total)}</span>
      </div>
    </div>
  )
}

const StatPagos = ({ lineas, total }) => (
  <StatDesglose
    titulo="Cobrado hoy por medio"
    lineas={lineas}
    total={total}
    vacio="Sin ventas hoy"
  />
)

const rubro = (clave, etiqueta, monto, clase) => ({ clave, etiqueta, monto, clase })
const deducir = monto => monto == null ? null : -monto

const DetallesPeriodo = ({ datos }) => {
  const incompleto = datos.lineas_costo_indeterminado > 0 || datos.consumos_costo_indeterminado > 0 ||
    datos.cobros_incompletos || datos.deudas_indeterminadas > 0
  return <details className="text-xs text-gray-600">
    <summary className={`cursor-pointer ${incompleto ? 'text-amber-800' : ''}`}>
      {incompleto ? 'Período incompleto' : 'Período completo'} · Ver detalles
    </summary>
    <div className="mt-2 space-y-1">
      <p>Ganancia bruta: {montoVisible(datos.ganancia_bruta_simplificada)} · Resultado operativo: {montoVisible(datos.resultado_operativo_simplificado)}</p>
      <p>Resultado final = ventas netas menos costo histórico vendido, gastos y consumo propio. Importes con IVA incluido.</p>
      {datos.lineas_costo_indeterminado > 0 && <p>Líneas de venta con costo indeterminado: {datos.lineas_costo_indeterminado}.</p>}
      {datos.consumos_costo_indeterminado > 0 && <p>Consumos con costo indeterminado: {datos.consumos_costo_indeterminado}. Si hay una estimación visible, usa el costo vigente del catálogo para las cantidades registradas sin costo histórico.</p>}
      {datos.deudas_indeterminadas > 0 && <p>Algunas deudas históricas requieren conciliación.</p>}
      {datos.cobros_incompletos && <p>Los cobros por medio incluyen los movimientos comprobables.</p>}
    </div>
  </details>
}

const Dashboard = () => {
  const { usuario } = useAuth()
  const esAdmin = usuario?.permisos?.includes('*') ?? usuario?.rol === 'admin'
  const [resumen, setResumen] = useState(null)
  const [ventas, setVentas]           = useState([])
  const [lowStock, setLowStock]       = useState([])
  const [cajaActiva, setCajaActiva]   = useState(null)
  const [cargando, setCargando]       = useState(true)
  const [errorCarga, setErrorCarga]   = useState('')

  // El local pidió ver el mes en curso, no una ventana de días.
  const [periodo, setPeriodo]         = useState('mes')
  const [graf, setGraf]               = useState(null)
  const [cargandoGraf, setCargandoGraf] = useState(true)

  // 'monto' muestra el total de ventas grande y la cantidad abajo (lo que
  // pidió el local). 'cantidad' es el orden anterior: cantidad grande, total
  // abajo, con el ticket promedio al lado.
  const [ordenVentas, setOrdenVentas] = useState('monto')


  useEffect(() => {
    const cargar = async () => {
      const [ventasHoyRes, stockRes, cajaRes, resumenRes] = await Promise.all([
        api.get('/ventas/hoy'),
        api.get('/productos/low-stock'),
        api.get('/caja/activa').catch(() => ({ data: null })),
        api.get('/dashboard')
      ])
      setVentas(ventasHoyRes.data)
      setLowStock(stockRes.data)
      setCajaActiva(cajaRes.data)
      setResumen(resumenRes.data.resumen)
    }
    cargar()
      .catch(() => setErrorCarga('No se pudieron cargar los datos del día'))
      .finally(() => setCargando(false))
  }, [])

  useEffect(() => {
    if (!esAdmin) return
    const controller = new AbortController()
    api.get('/reportes/graficas', { params: { periodo }, signal: controller.signal })
      .then(({ data }) => setGraf(data))
      .catch(() => { if (!controller.signal.aborted) setGraf(null) })
      .finally(() => { if (!controller.signal.aborted) setCargandoGraf(false) })
    return () => controller.abort()
  }, [periodo, esAdmin])

  const seleccionarPeriodo = valor => {
    if (valor === periodo) return
    setCargandoGraf(true)
    setPeriodo(valor)
  }

  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Asuncion' })
  const ventasHoy = ventas.filter(v => v.creado_en?.slice(0, 10) === hoy && v.estado === 'completada')
  const totalHoy = resumen?.ventas_netas ?? 0
  const fiadoPendiente = resumen?.deuda_pendiente ?? 0
  const coloresPago = { efectivo: 'text-emerald-600', transferencia: 'text-blue-600' }
  const pagos = Object.entries(resumen?.cobros_por_medio ?? {}).map(([medio, monto]) => ({
    clave: medio, etiqueta: medio, monto, clase: `${coloresPago[medio] ?? 'text-purple-600'} capitalize`
  }))
  const resultadoHoy = resumen?.resultado_despues_consumo
  const diasConsumo = graf?.consumo_por_dia ?? []
  const estimacionConsumo = graf?.resumen.costo_consumo_propio == null && diasConsumo.length &&
    diasConsumo.every(d => d.monto != null || d.estimacion_visual != null)
    ? diasConsumo.reduce((suma, d) => suma + (d.monto ?? d.estimacion_visual), 0) : null

  // Ventas y gastos por día, juntos para poder comparar
  //
  // El backend solo devuelve los días que tienen movimiento, así que se arma la
  // serie completa desde el inicio del período hasta hoy, con cero en los días
  // sin ventas. Si no, un día con una venta y un día con cien quedan a la misma
  // distancia en el eje, y el gráfico no dice nada.
  const serieDiaria = (() => {
    if (!graf) return []
    const ventas = new Map(graf.por_dia.map(d => [d.dia, d.monto]))
    const gastos = new Map(graf.gastos_por_dia.map(g => [g.dia, g.monto]))
    const consumo = new Map(graf.consumo_por_dia.map(c => [c.dia, c]))

    // 'AAAA-MM-DD' -> 'DD/MM'. Antes se recortaba con slice(5) y quedaba
    // 'MM-DD' (formato americano), y al ordenar por esa etiqueta los meses
    // quedaban mezclados.
    const etiqueta = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`

    const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Asuncion' })
    const serie = []
    let dia = graf.desde
    // Tope de seguridad por si 'desde' viniera mal y el bucle no termine
    for (let i = 0; i <= 400 && dia <= hoy; i++) {
      serie.push({
        dia: etiqueta(dia),
        fecha: dia,
        ventas: ventas.get(dia) || 0,
        gastos: gastos.get(dia) || 0,
        consumo: consumo.has(dia) ? consumo.get(dia).monto : 0,
        consumoEstimado: consumo.get(dia)?.estimacion_visual ?? null
      })
      // Mediodía en UTC para que el cambio de día no se corra por la zona
      const f = new Date(`${dia}T12:00:00Z`)
      f.setUTCDate(f.getUTCDate() + 1)
      dia = f.toISOString().slice(0, 10)
    }
    return serie
  })()

  const datosGraficas = graf && {
    serieDiaria,
    periodo: graf.periodo,
    datosPago:   Object.entries(graf.resumen.cobros_por_medio).map(([medio, monto]) => ({ name: medio, value: monto })),
    datosHora:   graf.por_hora.map(h => ({ hora: `${h.hora}h`, monto: h.monto })),
    datosProductos: graf.top_productos.map(p => ({
      nombre: p.nombre.length > 18 ? `${p.nombre.slice(0, 18)}…` : p.nombre,
      monto: p.monto
    }))
  }

  if (errorCarga) return <p role="alert" className="text-red-600">{errorCarga}</p>

  if (cargando) return (
    <div className="flex justify-center items-center h-64">
      <p className="text-gray-400">Cargando dashboard...</p>
    </div>
  )

  return (
    <div className="space-y-6">

      <div>
        <h1 className="text-2xl font-bold text-gray-800">Dashboard</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          {new Date().toLocaleDateString('es-PY', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
        </p>
      </div>

      {/* Estado de caja */}
      <div className={`rounded-xl px-4 py-3 flex items-center justify-between text-sm
        ${cajaActiva
          ? 'bg-emerald-50 border border-emerald-200'
          : 'bg-yellow-50 border border-yellow-200'}`}
      >
        <div className="flex items-center gap-2">
          <span className={`w-2.5 h-2.5 rounded-full ${cajaActiva ? 'bg-emerald-500 animate-pulse' : 'bg-yellow-400'}`}></span>
          <span className={cajaActiva ? 'text-emerald-700' : 'text-yellow-700'}>
            {cajaActiva
              ? `Caja abierta desde ${formatFecha(cajaActiva.abierta_en)}`
              : 'No hay caja abierta hoy'}
          </span>
        </div>
        <Link
          to="/caja"
          className={`text-xs font-medium ${cajaActiva ? 'text-emerald-600 hover:text-emerald-800' : 'text-yellow-600 hover:text-yellow-800'}`}
        >
          {cajaActiva ? 'Ver caja →' : 'Abrir caja →'}
        </Link>
      </div>

      {/* Stats del día */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* El local prefiere ver el monto en grande y la cantidad de ventas
            abajo, al revés de como estaba. Con el switch se vuelve al orden
            anterior sin tocar el código. */}
        <Stat
          label="Ventas hoy"
          valor={ordenVentas === 'monto' ? formatGs(totalHoy) : (resumen?.cantidad_ventas ?? 0)}
          sub={ordenVentas === 'monto'
            ? `${(resumen?.cantidad_ventas ?? 0)} ventas`
            : `Total: ${formatGs(totalHoy)}`}
          color="text-emerald-600"
          grande={ordenVentas === 'monto'}
        />
        <StatPagos lineas={pagos} total={resumen?.total_cobrado ?? 0} />
        <Stat label="Deuda de ventas de hoy" valor={formatGs(fiadoPendiente)}
          color={fiadoPendiente > 0 ? 'text-amber-600' : 'text-gray-800'} />
        {esAdmin && resumen && <StatDesglose titulo="Resultado de hoy" total={resultadoHoy}
          totalClase={colorResultado(resultadoHoy)} vacio="Sin movimientos hoy" lineas={[
            rubro('ventas', 'Ventas', resumen.ventas_netas, 'text-emerald-600'),
            rubro('costos', '(-) Costos', deducir(resumen.costo_mercaderia), 'text-red-600'),
            rubro('gastos', '(-) Gastos', deducir(resumen.gastos_operativos), 'text-red-600'),
            rubro('consumo', '(-) Consumo propio', deducir(resumen.costo_consumo_propio), 'text-red-600')
          ]} />}
      </div>
      {esAdmin && resumen && <DetallesPeriodo datos={resumen} />}
      {esAdmin && <>
      {/* Gráficas */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h2 className="text-base font-semibold text-gray-800">Gráficas</h2>
        <div className="flex items-center gap-2">
          {/* Switch del orden de "Ventas hoy" */}
          <button
            onClick={() => setOrdenVentas(o => (o === 'monto' ? 'cantidad' : 'monto'))}
            className="text-xs text-gray-500 hover:text-emerald-700 font-medium px-2 py-1.5 rounded-lg hover:bg-gray-100 transition-colors"
            title="Cambiar entre total grande y cantidad de ventas"
          >
            {ordenVentas === 'monto' ? 'Ver cantidad de ventas' : 'Ver total de ventas'}
          </button>
          <select
            value={periodo}
            onChange={e => seleccionarPeriodo(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <option value="hoy">Hoy</option>
            <option value="7dias">Últimos 7 días</option>
            <option value="30dias">Últimos 30 días</option>
            <option value="mes">Mes actual</option>
          </select>
        </div>
      </div>

      {cargandoGraf ? (
        <div className="bg-white rounded-xl shadow-sm h-80 flex items-center justify-center">
          <p className="text-gray-400 text-sm">Cargando gráficas...</p>
        </div>
      ) : !graf || serieDiaria.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm p-8 text-center text-gray-400 text-sm">
          No hay ventas en este período
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat label="Ventas del período" valor={formatGs(graf.resumen.ventas_netas)}
              sub={`${graf.resumen.cantidad_ventas} ventas`} color="text-emerald-600" />
            <Stat label="Consumo propio" valor={montoVisible(graf.resumen.costo_consumo_propio)}
              sub={estimacionConsumo != null ? `Estimación visual: ${formatGs(estimacionConsumo)}` :
                graf.resumen.unidades_consumo > 0 ? `${graf.resumen.unidades_consumo} unidades registradas` : 'Sin consumo en el período'}
              color="text-purple-600" />
            <Stat label="Gastos operativos" valor={formatGs(graf.resumen.gastos_operativos)} sub="Del período" color="text-red-500" />
            <Stat label="Tras gastos y consumo" valor={montoVisible(graf.resumen.resultado_despues_consumo)}
              sub="Ventas − costos − gastos − consumo" color={colorResultado(graf.resumen.resultado_despues_consumo)} />
          </div>
          <DetallesPeriodo datos={graf.resumen} />

          <Suspense fallback={
            <div className="bg-white rounded-xl shadow-sm h-80 flex items-center justify-center">
              <p className="text-gray-400 text-sm">Cargando gráficas...</p>
            </div>
          }>
            <Graficas datos={datosGraficas} />
          </Suspense>
        </>
      )}

      </>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        {/* Últimas ventas */}
        <div className="lg:col-span-2 bg-white rounded-xl shadow-sm overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b">
            <p className="font-medium text-gray-700 text-sm">Últimas ventas</p>
            <Link to="/ventas" className="text-xs text-emerald-600 hover:text-emerald-800 font-medium">Ver todas →</Link>
          </div>
          {(resumen?.cantidad_ventas ?? 0) === 0 ? (
            <div className="px-4 py-8 text-center text-gray-400 text-sm">Sin ventas registradas</div>
          ) : (
            <div className="divide-y">
              {ventasHoy.slice(0, 8).map(v => (
                <Link key={v.id} to={`/ventas/${v.id}`} className="flex items-center justify-between px-4 py-3 hover:bg-gray-50 transition-colors">
                  <div>
                    <p className="text-sm font-medium text-gray-800">{v.cliente_nombre || 'Consumidor final'}</p>
                    <p className="text-xs text-gray-400">{v.numero_factura || `#${v.id}`} · {formatFecha(v.creado_en)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold text-emerald-600">{formatGs(v.total)}</p>
                    <p className="text-xs text-gray-400 capitalize">{v.tipo_pago}</p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Stock bajo */}
        <div className="bg-white rounded-xl shadow-sm overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b">
            <p className="font-medium text-gray-700 text-sm">
              Stock bajo
              {lowStock.length > 0 && (
                <span className="ml-2 bg-red-100 text-red-600 text-xs font-semibold px-2 py-0.5 rounded-full">
                  {lowStock.length}
                </span>
              )}
            </p>
            <Link to="/productos" className="text-xs text-emerald-600 hover:text-emerald-800 font-medium">Ver →</Link>
          </div>
          {lowStock.length === 0 ? (
            <div className="px-4 py-8 text-center text-gray-400 text-sm">✅ Todo con stock suficiente</div>
          ) : (
            <div className="divide-y max-h-80 overflow-y-auto">
              {lowStock.slice(0, 9).map(p => (
                <div key={p.id} className="flex items-center justify-between px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-800 truncate">{p.nombre}</p>
                    <p className="text-xs text-gray-400">{p.categoria_nombre || '—'}</p>
                  </div>
                  <span className="inline-block bg-red-100 text-red-600 text-xs font-semibold px-2 py-0.5 rounded-full ml-2 flex-shrink-0">
                    {p.stock} {p.unidad || 'u'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

      </div>
    </div>
  )
}

export default Dashboard
