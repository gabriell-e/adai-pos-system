import { formatGs } from '../utils/moneda'
const indicadores = [
  ['ventas_netas', 'Ventas netas'],
  ['costo_mercaderia', 'Costo histórico vendido'],
  ['ganancia_bruta_simplificada', 'Ganancia bruta simplificada'],
  ['gastos_operativos', 'Gastos operativos'],
  ['resultado_operativo_simplificado', 'Resultado operativo simplificado'],
  ['costo_consumo_propio', 'Costo del consumo propio'],
  ['resultado_despues_consumo', 'Resultado después del consumo']
]

function AdvertenciasFinancieras({ datos }) {
  return <>
    {(datos.lineas_costo_indeterminado > 0 || datos.consumos_costo_indeterminado > 0) &&
      <p className="text-sm text-amber-700">Faltan costos históricos. Los resultados afectados quedan indeterminados.</p>}
    {datos.deudas_indeterminadas > 0 && <p className="text-sm text-amber-700">Algunas deudas históricas requieren conciliación.</p>}
    {datos.cobros_incompletos && <p className="text-sm text-amber-700">El período incluye ventas anteriores al registro monetario. Los cobros por medio muestran los movimientos comprobables.</p>}
  </>
}

export function DetallesCierre({ datos, legado }) {
  if (!legado && !(datos?.lineas_costo_indeterminado > 0 || datos?.consumos_costo_indeterminado > 0 ||
    datos?.deudas_indeterminadas > 0 || datos?.cobros_incompletos)) return null

  return <details className="text-xs text-gray-600">
    <summary className="cursor-pointer">Ver detalles</summary>
    <div className="mt-2 space-y-1">
      {legado && <p>Este cierre es anterior al registro monetario por sesión.</p>}
      {datos && <AdvertenciasFinancieras datos={datos} />}
    </div>
  </details>
}

export default function IndicadoresFinancieros({ datos, cierre = false }) {
  return <section className="bg-white rounded-xl p-4 shadow-sm space-y-3" aria-label="Indicadores financieros">
    <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {indicadores.map(([campo, etiqueta]) => <div key={campo}>
        <dt className="text-xs text-gray-500">{etiqueta}</dt>
        <dd className="font-semibold text-gray-800">
          {datos[campo] == null ? '—' : formatGs(datos[campo])}
        </dd>
      </div>)}
    </dl>
    <p className="text-xs text-gray-500">Indicadores operativos simplificados con IVA incluido.</p>
    {datos.periodo_segmentado && <p className="text-xs text-gray-500">Los gastos y consumos corresponden al período completo.</p>}
    {cierre ? <DetallesCierre datos={datos} /> : <AdvertenciasFinancieras datos={datos} />}
  </section>
}
