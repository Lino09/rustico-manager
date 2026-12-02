"use client";

import dynamic from "next/dynamic";

const AppCaja = dynamic(() => import("./app-caja"), {
  ssr: false,
  loading: () => <p className="p-6 text-stone-500">Cargando…</p>,
});

export default function PaginaCaja() {
  return <AppCaja />;
}
