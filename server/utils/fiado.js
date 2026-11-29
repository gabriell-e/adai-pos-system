const saldoFiado = `
  CASE v.tipo_pago
    WHEN 'fiado' THEN v.total
    WHEN 'mixto' THEN COALESCE((
      SELECT SUM(CAST(json_extract(j.value, '$.monto') AS REAL))
      FROM json_each(CASE WHEN json_valid(v.pago_detalle) THEN v.pago_detalle ELSE '[]' END) j
      WHERE CASE WHEN j.type = 'object' THEN json_extract(j.value, '$.tipo') END = 'fiado'
        AND CAST(json_extract(CASE WHEN j.type = 'object' THEN j.value END, '$.monto') AS REAL) > 0
    ), 0)
    ELSE 0
  END
`

const evidenciaFiado = `
  CASE
    WHEN v.tipo_pago NOT IN ('fiado', 'mixto') THEN 1
    WHEN v.total < 0 OR v.total > 9007199254740991 OR CAST(v.total AS INTEGER) <> v.total THEN 0
    WHEN v.tipo_pago = 'fiado' THEN v.cliente_id IS NOT NULL
    WHEN NOT COALESCE(json_valid(v.pago_detalle), 0) THEN 0
    WHEN json_type(v.pago_detalle) <> 'array' THEN 0
    ELSE (
      SELECT COALESCE(SUM(CAST(json_extract(j.value, '$.monto') AS REAL)), 0) = v.total
        AND COUNT(*) FILTER (WHERE
          COALESCE(json_type(j.value, '$.monto'), '') <> 'integer'
          OR json_extract(j.value, '$.monto') <= 0
          OR COALESCE(json_extract(j.value, '$.tipo'), '') NOT IN ('fiado','efectivo','transferencia','qr','debito')
          OR (json_extract(j.value, '$.tipo') = 'fiado' AND v.cliente_id IS NULL)
        ) = 0
      FROM json_each(v.pago_detalle) j
      WHERE j.type = 'object'
      HAVING COUNT(*) = (SELECT COUNT(*) FROM json_each(v.pago_detalle))
    )
  END
`

const saldoPendiente = `
  CASE WHEN v.tipo_pago NOT IN ('fiado', 'mixto') OR v.fiado_pagada = 1 OR v.estado = 'anulada' THEN 0
  WHEN NOT COALESCE((${evidenciaFiado}), 0) THEN NULL
  ELSE MAX(0, (${saldoFiado}) - COALESCE((
    SELECT SUM(m.monto) FROM movimientos_caja m
    WHERE m.venta_id = v.id AND m.tipo = 'fiado'
      AND NOT EXISTS (SELECT 1 FROM movimientos_caja r WHERE r.compensa_id = m.id)
  ), 0)) END
`

const actualizarDeuda = (db, clienteId) => {
  if (clienteId == null) return
  db.prepare(`
    UPDATE clientes SET deuda_total = COALESCE((
      SELECT SUM(${saldoPendiente}) FROM ventas v WHERE v.cliente_id = clientes.id
    ), 0) WHERE id = ?
  `).run(clienteId)
}

module.exports = { saldoFiado, saldoPendiente, evidenciaFiado, actualizarDeuda }
