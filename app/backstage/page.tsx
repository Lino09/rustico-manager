"use client";

import dynamic from "next/dynamic";

const AppBackstage = dynamic(() => import("./app-backstage"), {
  ssr: false,
  loading: () => <p className="p-6 text-stone-500">Cargando…</p>,
});

export default function PaginaBackstage() {
  return <AppBackstage />;
}
