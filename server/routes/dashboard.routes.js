const router = require('express').Router()
const { verificarToken, permitir } = require('../middlewares/auth.middleware')
const { esAdmin } = require('../utils/permisos')
const { ahora } = require('../utils/fecha')
const { resumenFinanciero } = require('../utils/finanzas')
const { consumoVisualPorDia, totalesVisuales } = require('../utils/dashboard-visual')
const { cajaActiva } = require('../utils/monetario')

router.get('/', verificarToken, permitir('dashboard'), (req, res) => {
  const hoy = ahora().slice(0, 10)
  const admin = esAdmin(req.usuario)
  const f = resumenFinanciero({ desde: hoy, hasta: hoy, usuarioId: admin ? undefined : req.usuario.id })
  const { ventas_netas, cantidad_ventas, deuda_pendiente, cobros_por_medio, total_cobrado, cobros_incompletos } = f
  res.json({
    hoy,
    caja_activa: Boolean(cajaActiva(req.usuario)),
    ...(admin && { visual: totalesVisuales(f, hoy, hoy, consumoVisualPorDia(hoy, hoy)) }),
    resumen: admin ? f : { ventas_netas, cantidad_ventas, deuda_pendiente, cobros_por_medio, total_cobrado, cobros_incompletos }
  })
})

module.exports = router
