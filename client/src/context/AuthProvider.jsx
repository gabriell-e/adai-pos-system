import { useEffect, useState } from 'react'
import api from '../api/axios'
import { AuthContext } from './AuthContext'

export const AuthProvider = ({ children }) => {
  const [usuario, setUsuario] = useState(() => {
    const stored = localStorage.getItem('usuario')
    if (!stored || !localStorage.getItem('token')) return null
    try {
      return JSON.parse(stored)
    } catch {
      return null
    }
  })

  useEffect(() => {
    const token = localStorage.getItem('token')
    if (!token) return
    const controller = new AbortController()
    api.get('/usuarios/me', { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted || localStorage.getItem('token') !== token) return
      localStorage.setItem('usuario', JSON.stringify(data))
      setUsuario(data)
    }).catch(err => {
      if (err.response?.status === 401 && !localStorage.getItem('token')) setUsuario(null)
    })
    return () => controller.abort()
  }, [])

  const login = async (email, password) => {
    const { data } = await api.post('/usuarios/login', { email, password })
    localStorage.setItem('token', data.token)
    localStorage.setItem('usuario', JSON.stringify(data.usuario))
    setUsuario(data.usuario)
    return data.usuario
  }

  const logout = () => {
    localStorage.removeItem('token')
    localStorage.removeItem('usuario')
    setUsuario(null)
  }

  return (
    <AuthContext.Provider value={{ usuario, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}
