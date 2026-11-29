const assert = require('node:assert/strict')
const { test } = require('node:test')
const { normalizarTexto, normalizarSql } = require('../utils/texto')

test('la entrada decimal conserva el signo y admite punto o coma', async () => {
  const { numeroDecimal } = await import('../../client/src/utils/validar.js')
  assert.equal(numeroDecimal('1,5'), '1.5')
  assert.equal(numeroDecimal('1.50'), '1.50')
  assert.equal(numeroDecimal('-2,5'), '-2.5')
  assert.equal(numeroDecimal(' −2,5'), '-2.5')
  assert.equal(numeroDecimal(''), '')
})

test('normalización de búsquedas con acentos y campos ausentes', () => {
  assert.equal(normalizarTexto('JABÓN'), 'jabon')
  assert.equal(normalizarTexto('José'), 'jose')
  assert.equal(normalizarSql(null), '')
})
