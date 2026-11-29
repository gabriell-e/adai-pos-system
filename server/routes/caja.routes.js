const router = require('express').Router()
const ctrl = require('../controllers/caja.controller')
const { verificarToken, permitir, soloAdmin } = require('../middlewares/auth.middleware')

router.use(verificarToken, permitir('caja.operar'))

router.get('/',             ctrl.getAll)
router.get('/activa',       ctrl.getActiva)
router.get('/:id',          ctrl.getById)
router.post('/abrir',       ctrl.abrir)
router.patch('/:id/cerrar', ctrl.cerrar)

router.post('/:id/ajustes', soloAdmin, ctrl.ajustar)

module.exports = router