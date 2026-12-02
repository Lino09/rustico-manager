"use client";

import dynamic from "next/dynamic";

const AppAdmin = dynamic(() => import("./app-admin"), {
  ssr: false,
  loading: () => <p className="p-6 text-stone-500">Cargando…</p>,
});

export default function PaginaAdmin() {
  return <AppAdmin />;
}
