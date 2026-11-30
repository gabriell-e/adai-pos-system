const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Database = require('better-sqlite3')
const { init } = require('../db')

test('El diagnóstico distingue costo ausente, cero ambiguo y ausencia de evidencia por renglón', t => {
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'adai-diagnostico-test-'))
  t.after(() => fs.rmSync(temporal, { recursive: true, force: true }))
  const copia = path.join(temporal, 'copia.db')
  const db = new Database(copia)
  try {
    init(db)
    db.exec(`
      INSERT INTO productos (id,nombre,precio_compra,precio_venta) VALUES (1,'Sintético',0,300);
      INSERT INTO presentaciones_producto (id,producto_id,nombre,unidades_por_paquete)
        VALUES (1,1,'Pack sintético',6);
      INSERT INTO ventas (id, estado,total,creado_en) VALUES
        (1,'completada',300,'2024-01-03'), (2,'anulada',500,'2024-02-05'),
        (3,'completada',700,'2024-02-07'), (4,'completada',100,'2024-02-08');
      INSERT INTO detalle_venta (venta_id,producto_id,presentacion_id,cantidad,precio_unitario,tasa_iva,monto_iva,
        subtotal,precio_compra_unitario,cantidad_base) VALUES
        (1,1,NULL,1,100,0,0,100,0,NULL), (1,1,NULL,2,100,0,0,200,NULL,NULL),
        (2,1,NULL,1,500,0,0,500,-10,1), (3,1,1,1,700,0,0,700,300,NULL),
        (4,1,1,1,100,0,0,100,17,NULL);
      INSERT INTO movimientos_stock (producto_id,tipo,cantidad,referencia_tipo,referencia_id) VALUES
        (1,'salida',6,'venta',3), (1,'salida',6,'venta',4), (1,'salida',12,'venta',4);
      INSERT INTO consumo_propio (producto_id,cantidad,precio_compra_unitario,creado_en)
        VALUES (1,1,NULL,'2024-02-20'), (1,1,0,'2024-02-21'), (1,1,12,'2024-02-22');
    `)
  } finally { db.close() }

  const huella = () => createHash('sha256').update(fs.readFileSync(copia)).digest('hex')
  const antes = huella()
  const cmd = path.join(__dirname, '..', '..', 'scripts', 'diagnosticar-historicos.js')
  const ejecutar = () => JSON.parse(execFileSync(process.execPath, [cmd, '--copia', copia], { encoding: 'utf8' }))
  const resultado = ejecutar()
  assert.deepEqual(ejecutar(), resultado)
  assert.equal(huella(), antes)
  assert.equal(resultado.integridad, 'ok')
  assert.equal(resultado.referencias_invalidas, 0)
  assert.equal(resultado.costos_historicos.ventas.afectadas, 3)
  assert.equal(resultado.costos_historicos.ventas.completadas_afectadas, 2)
  assert.equal(resultado.costos_historicos.ventas.monto_completadas_afectadas, 400)
  assert.deepEqual(resultado.costos_historicos.detalles_venta, {
    total: 5, conocido_positivo: 2, sin_dato: 1, cero_sin_evidencia: 1, invalido: 1,
    porcentaje_costo_indeterminado: 60, con_costo_conocido_y_cantidad_indeterminada: 1
  })
  assert.equal(resultado.costos_historicos.consumo_propio.sin_dato, 1)
  assert.equal(resultado.costos_historicos.consumo_propio.cero_sin_evidencia, 1)
  assert.deepEqual(resultado.costos_historicos.por_producto, [{
    producto_id: 1, detalles_venta_sin_costo: 3, detalles_venta_sin_cantidad: 1,
    consumos_sin_costo: 2, nombre: 'Sintético'
  }])
  assert.equal(resultado.cantidades_base.ventas.recuperables_de_cantidad_directa, 2)
  assert.equal(resultado.cantidades_base.ventas.recuperables_de_movimiento_unico, 1)
  assert.equal(resultado.cantidades_base.ventas.sin_cantidad_base_indeterminadas, 1)
  assert.equal(resultado.catalogo_actual.activos_sin_costo_base_positivo, 1)
})
