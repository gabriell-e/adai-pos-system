const router = require('express').Router()
const ctrl = require('../controllers/ventas.controller')
const { verificarToken, permitir, soloAdmin } = require('../middlewares/auth.middleware')

router.use(verificarToken, permitir('ventas.leer'))

router.get('/',                  ctrl.getAll)
router.get('/hoy',               ctrl.getResumenHoy)
router.get('/documentacion', (req, res) => res.json({ preimpreso: process.env.ADAI_REGIMEN_DOCUMENTAL === 'preimpreso' }))
router.get('/:id',               ctrl.getById)
router.post('/',                 permitir('ventas.crear'), ctrl.crear)
router.patch('/:id/cobrar', permitir('fiado.cobrar'), ctrl.cobrar)
router.post('/:id/comprobante', soloAdmin, ctrl.asociarComprobante)
router.patch('/:id/anular', soloAdmin, ctrl.anular)

router.post('/:id/reembolsar', soloAdmin, ctrl.reembolsar)

router.post('/:id/cobros/:cobroId/revertir', soloAdmin, ctrl.revertirCobro)

module.exports = router