"use client";

import dynamic from "next/dynamic";

// Solo en el cliente: la app lee del almacenamiento local del teléfono desde el
// primer render (pedido en curso, envío sin confirmar).
const AppMesero = dynamic(() => import("./app-mesero"), {
  ssr: false,
  loading: () => <p className="p-6 text-stone-500">Cargando…</p>,
});

export default function PaginaMesero() {
  return <AppMesero />;
}
