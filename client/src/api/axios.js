import axios from 'axios'

const api = axios.create({
  baseURL: '/api'
})

// Adjunta el token automáticamente en cada request
api.interceptors.request.use(config => {
  const token = localStorage.getItem('token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Si el token expira, redirige al login
api.interceptors.response.use(
  res => res,
  err => {
    if (err.response?.status === 401 && err.config?.headers?.Authorization && err.config.url !== '/usuarios/login') {
      localStorage.removeItem('token')
      localStorage.removeItem('usuario')
      window.location.href = '/login'
    }
    return Promise.reject(err)
  }
)

export const descargarArchivo = async (ruta, nombre, params) => {
  const { data, headers } = await api.get(ruta, { params, responseType: 'blob' })
  const url = URL.createObjectURL(data)
  const enlace = document.createElement('a')
  enlace.href = url
  enlace.download = /filename="([^"]+)"/i.exec(headers['content-disposition'] || '')?.[1] || nombre
  document.body.append(enlace)
  enlace.click()
  enlace.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default api