const router = require('express').Router()
const ctrl = require('../controllers/productos.controller')
const { verificarToken, permitir, soloAdmin } = require('../middlewares/auth.middleware')

router.use(verificarToken, permitir('catalogo.leer'))

router.get('/',                        ctrl.getAll)
router.get('/low-stock',               ctrl.getLowStock)
router.get('/barcode/:codigo',         ctrl.getByCodigoBarras)
router.get('/:id',                     ctrl.getById)
router.get('/inventario/valor',        soloAdmin, ctrl.getValorInventario)
router.post('/',             soloAdmin, ctrl.create)
router.post('/:id/reposiciones', soloAdmin, ctrl.reponer)
router.put('/:id',          soloAdmin, ctrl.update)
router.delete('/:id',       soloAdmin, ctrl.remove)
router.patch('/:id/activar', soloAdmin, ctrl.activar)
router.patch('/:id/codigo-barras', soloAdmin, ctrl.asignarCodigo)

module.exports = router
