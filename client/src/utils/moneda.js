const guaranies = new Intl.NumberFormat('es-PY', { useGrouping: 'always', maximumFractionDigits: 0 })

export const numeroGs = monto => guaranies.format(Number(monto ?? 0))
export const formatGs = monto => monto == null ? '—' : 'Gs. ' + numeroGs(monto)
