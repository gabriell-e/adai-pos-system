import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { AuthProvider } from './context/AuthProvider'
import PrivateRoute from './components/PrivateRoute'
import Layout from './components/Layout'
import Login from './pages/Login'
import Productos from './pages/productos/Productos'
import Clientes from './pages/clientes/Clientes'
import Categorias from './pages/categorias/Categorias'
import Proveedores from './pages/proveedores/Proveedores'
import NuevaVenta   from './pages/ventas/NuevaVenta'
import DetalleVenta from './pages/ventas/DetalleVenta'
import Consumo      from './pages/consumo/Consumo'
import Usuarios     from './pages/usuarios/Usuarios'
import Ventas   from './pages/ventas/Ventas'
import Compras  from './pages/compras/Compras'
import Caja     from './pages/caja/Caja'
import Dashboard      from './pages/dashboard/Dashboard'
import Reportes       from './pages/reportes/Reportes'
import Respaldos      from './pages/Respaldos'
import Gastos         from './pages/gastos/Gastos'

const Configuracion = lazy(() => import('./pages/configuracion/Configuracion'))

const App = () => (
  <BrowserRouter>
    <AuthProvider>
      <Routes>

        <Route path="/login" element={<Login />} />

        <Route path="/*" element={
          <PrivateRoute>
            <Layout>
              <Routes>
                <Route path="/"              element={<Dashboard />} />
                <Route path="/ventas"       element={<Ventas />} />
                <Route path="/ventas/nueva"  element={<NuevaVenta />} />
                <Route path="/ventas/:id"    element={<DetalleVenta />} />
                <Route path="/compras"      element={<PrivateRoute soloAdmin><Compras /></PrivateRoute>} />
                <Route path="/productos" element={<Productos />} />
                <Route path="/clientes" element={<Clientes />} />
                <Route path="/categorias" element={<PrivateRoute soloAdmin><Categorias /></PrivateRoute>} />
                <Route path="/proveedores" element={<PrivateRoute soloAdmin><Proveedores /></PrivateRoute>} />
                <Route path="/consumo"     element={<PrivateRoute soloAdmin><Consumo /></PrivateRoute>} />
                <Route path="/usuarios"    element={<PrivateRoute soloAdmin><Usuarios /></PrivateRoute>} />
                <Route path="/caja"         element={<Caja />} />
                <Route path="/reportes"    element={<PrivateRoute soloAdmin><Reportes /></PrivateRoute>} />
                <Route path="/configuracion" element={<PrivateRoute soloAdmin><Suspense fallback={<p role="status">Cargando configuración…</p>}><Configuracion /></Suspense></PrivateRoute>} />
                <Route path="/respaldos"    element={<PrivateRoute soloAdmin><Respaldos /></PrivateRoute>} />
                <Route path="/gastos"       element={<Gastos />} />
              </Routes>
            </Layout>
          </PrivateRoute>
        } />

      </Routes>
    </AuthProvider>
  </BrowserRouter>
)

export default App