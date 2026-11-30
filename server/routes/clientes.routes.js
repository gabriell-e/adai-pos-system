const router = require('express').Router()
const ctrl = require('../controllers/clientes.controller')
const { verificarToken, permitir, soloAdmin } = require('../middlewares/auth.middleware')

router.use(verificarToken, permitir('clientes.gestionar'))

router.get('/',               ctrl.getAll)
router.get('/:id',            ctrl.getById)
router.get('/:id/historial',  ctrl.getHistorial)
router.get('/:id/fiado/:ventaId', permitir('fiado.cobrar'), ctrl.getDetalleFiado)
router.post('/',              ctrl.create)
router.put('/:id',            ctrl.update)
router.delete('/:id', soloAdmin, ctrl.remove)

router.post('/:id/fiado/:ventaId/cobrar', permitir('fiado.cobrar'), require('../controllers/ventas.controller').cobrar)

router.post('/:id/fiado/cobrar', permitir('fiado.cobrar'), ctrl.cobrarSaldo)

module.exports = router
