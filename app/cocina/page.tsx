"use client";

import dynamic from "next/dynamic";

// Sólo en el cliente: muestra minutos transcurridos con la hora del dispositivo.
const PantallaCocina = dynamic(() => import("./pantalla-cocina"), {
  ssr: false,
  loading: () => <p className="p-6 text-stone-500">Cargando…</p>,
});

export default function PaginaCocina() {
  return <PantallaCocina />;
}
