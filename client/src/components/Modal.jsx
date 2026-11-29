import { useEffect, useRef } from 'react'

export default function Modal({ titulo, onCerrar, ocupado = false, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialogo = ref.current
    const origen = document.activeElement
    dialogo.showModal()
    return () => {
      dialogo.close()
      if (origen instanceof HTMLElement && origen.isConnected) origen.focus({ preventScroll: true })
    }
  }, [])

  return <dialog ref={ref} aria-label={titulo}
    onCancel={e => { e.preventDefault(); if (!ocupado) onCerrar() }}
    className="m-auto max-h-[90dvh] w-[calc(100%-1rem)] max-w-lg overflow-auto rounded-xl bg-white p-0 shadow-xl backdrop:bg-black/50">
    <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b bg-white p-4">
      <h2 className="text-lg font-semibold">{titulo}</h2>
      <button type="button" onClick={onCerrar} disabled={ocupado} aria-label="Cerrar" className="rounded px-2 py-1 text-gray-600">✕</button>
    </header>
    <div className="p-4">{children}</div>
  </dialog>
}
