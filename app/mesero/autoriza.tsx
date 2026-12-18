"use client";

import { useEffect, useState } from "react";
import type { Empleado } from "./almacen";

export const SUPERVISORES: Empleado["rol"][] = ["caja", "admin"];

export type Autorizacion = { empleadoId: number | null; pin: string };
export const autorizacionLista = (a: Autorizacion) => a.empleadoId != null && /^\d{4,6}$/.test(a.pin);

/** Un supervisor (caja o admin) elige su nombre y escribe su PIN en el teléfono del mesero. */
export function Autoriza({ valor, onCambio, texto }: { valor: Autorizacion; onCambio: (a: Autorizacion) => void; texto: string }) {
  const [supervisores, setSupervisores] = useState<Empleado[] | null>(null);

  useEffect(() => {
    let vivo = true;
    fetch("/api/empleados", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { empleados: Empleado[] }) => {
        if (!vivo) return;
        const s = j.empleados.filter((e) => SUPERVISORES.includes(e.rol));
        setSupervisores(s);
        if (s.length === 1) onCambio({ empleadoId: s[0].id, pin: "" });
      })
      .catch(() => vivo && setSupervisores([]));
    return () => {
      vivo = false;
    };
    // Sólo al abrir: onCambio cambia en cada render del padre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
      <p className="mb-2 text-sm font-semibold text-amber-900">{texto}</p>
      {supervisores === null ? (
        <p className="text-sm text-stone-500">Cargando…</p>
      ) : supervisores.length === 0 ? (
        <p className="text-sm text-red-700">No hay nadie de caja o administrador dado de alta.</p>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap gap-2">
            {supervisores.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onCambio({ ...valor, empleadoId: s.id })}
                aria-pressed={valor.empleadoId === s.id}
                className={`rounded-xl px-4 py-2 font-semibold ring-1 ${valor.empleadoId === s.id ? "bg-stone-900 text-stone-50 ring-stone-900" : "bg-superficie ring-stone-300"}`}
              >
                {s.nombre}
              </button>
            ))}
          </div>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={valor.pin}
            onChange={(e) => onCambio({ ...valor, pin: e.target.value.replace(/\D/g, "").slice(0, 6) })}
            placeholder="PIN"
            aria-label="PIN de quien autoriza"
            className="w-full rounded-xl border border-stone-300 bg-superficie px-3 py-3 text-center text-xl tracking-[0.5em] focus:border-orange-500 focus:outline-none"
          />
        </>
      )}
    </div>
  );
}
