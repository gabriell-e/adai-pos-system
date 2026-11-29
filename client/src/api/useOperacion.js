import { useRef } from 'react'
import api from './axios'
import { useAuth } from '../context/AuthContext'

const uuid = () => {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

const canon = dato => {
  if (Array.isArray(dato)) return '[' + dato.map(canon).join(',') + ']'
  if (dato && typeof dato === 'object')
    return '{' + Object.keys(dato).sort().map(k => JSON.stringify(k) + ':' + canon(dato[k])).join(',') + '}'
  return JSON.stringify(dato)
}

const huella = async datos => {
  if (!globalThis.crypto.subtle) return ''
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canon(datos)))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

const leer = clave => {
  try { return sessionStorage.getItem(clave) } catch { return null }
}

const guardar = (clave, valor) => {
  try {
    if (valor) sessionStorage.setItem(clave, valor)
    else sessionStorage.removeItem(clave)
  } catch {
    // La misma pantalla conserva su clave en memoria si el navegador bloquea el almacenamiento.
  }
}

export default function useOperacion() {
  const { usuario } = useAuth()
  const intentos = useRef(new Map())
  return async (method, url, data) => {
    const firma = await huella(data)
    const slot = JSON.stringify(['adai-operacion-v1', usuario.id, method, url, firma])
    let operacion = intentos.current.get(slot)
    const guardada = leer(slot)
    const nueva = !operacion && !guardada
    if (!operacion) {
      operacion = { clave: guardada || uuid() }
      intentos.current.set(slot, operacion)
      guardar(slot, operacion.clave)
    }
    if (operacion.peticion) return operacion.peticion
    operacion.peticion = api.request({
      method, url, data, timeout: 15000, headers: { 'Idempotency-Key': operacion.clave }
    })
    try {
      const respuesta = await operacion.peticion
      guardar(slot, null)
      intentos.current.delete(slot)
      return respuesta
    } catch (err) {
      if (nueva && [400, 403, 404, 422].includes(err.response?.status)) {
        guardar(slot, null)
        intentos.current.delete(slot)
      }
      throw err
    } finally {
      operacion.peticion = null
    }
  }
}
