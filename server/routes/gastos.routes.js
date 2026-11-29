const router = require('express').Router()
const ctrl = require('../controllers/gastos.controller')
const { verificarToken, permitir, soloAdmin } = require('../middlewares/auth.middleware')

router.use(verificarToken)
router.get('/', permitir('gastos.registrar'), ctrl.getAll)
router.get('/resumen', soloAdmin, ctrl.getResumen)
router.post('/', permitir('gastos.registrar'), ctrl.crear)
router.patch('/:id/anular', soloAdmin, ctrl.anular)
router.post('/:id/reintegrar', soloAdmin, ctrl.devolver)

module.exports = router
