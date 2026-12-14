"use client";

import { useEffect, useState } from "react";
import type { Empleado } from "./almacen";

const ROLES_QUE_TOMAN_PEDIDOS: Empleado["rol"][] = ["mesero", "caja", "admin"];

/** Pantalla de entrada: tocar tu nombre y escribir tu PIN. */
export function Entrada({
  aviso,
  onEntrar,
  roles = ROLES_QUE_TOMAN_PEDIDOS,
  sinNadie = "No hay meseros dados de alta. En la computadora del local: npm run empleados -- agregar mesero 123456 Nombre",
}: {
  aviso?: string;
  onEntrar: (e: Empleado) => void;
  /** Quiénes aparecen en la lista. */
  roles?: Empleado["rol"][];
  /** Texto si nadie con esos roles está dado de alta. */
  sinNadie?: string;
}) {
  const [empleados, setEmpleados] = useState<Empleado[] | null>(null);
  const [errorLista, setErrorLista] = useState(false);
  const [elegido, setElegido] = useState<Empleado | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    fetch("/api/empleados", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { empleados: Empleado[] }) => {
        setEmpleados(j.empleados.filter((e) => roles.includes(e.rol)));
        setErrorLista(false);
      })
      .catch(() => setErrorLista(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `roles` es fijo por pantalla
  }, [intento]);

  async function entrar(pinCompleto: string) {
    if (!elegido || enviando) return;
    setEnviando(true);
    setError(null);
    try {
      const r = await fetch("/api/sesion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ empleadoId: elegido.id, pin: pinCompleto }),
        signal: AbortSignal.timeout(8_000),
      });
      const cuerpo = await r.json().catch(() => ({}));
      if (r.ok) return onEntrar(cuerpo.empleado);
      setError(cuerpo.error ?? "No se pudo entrar");
      setPin("");
    } catch {
      setError("Sin conexión con el servidor");
    } finally {
      setEnviando(false);
    }
  }

  const teclear = (d: string) => {
    if (enviando) return;
    setError(null);
    setPin((p) => {
      if (p.length >= 6) return p;
      const nuevo = p + d;
      // Al completar 6 (el máximo) entra solo: así nadie manda un PIN nuevo a medias
      // por tocar "Entrar" en cuanto se activa, a partir del 4º dígito (por los PIN viejos).
      if (nuevo.length === 6) void entrar(nuevo);
      return nuevo;
    });
  };

  return (
    <main className="relative flex flex-1 flex-col overflow-hidden p-4">
      <div className="absolute inset-0 -z-10 bg-cover bg-center" style={{ backgroundImage: "url(/fondo-entrada.webp)" }} />
      <div className="absolute inset-0 -z-10 bg-gradient-to-b from-stone-950/75 via-stone-950/65 to-stone-950/85" />

      {aviso && <p className="mb-4 rounded-xl bg-amber-100 p-3 text-sm font-medium text-amber-900">{aviso}</p>}

      {!elegido ? (
        <>
          <h1 className="text-2xl font-bold text-white">¿Quién eres?</h1>
          {errorLista ? (
            <div className="mt-6 text-center">
              <p className="text-stone-300">No se pudo cargar la lista. ¿Hay conexión?</p>
              <button onClick={() => setIntento((n) => n + 1)} className="mt-3 rounded-xl bg-stone-900 px-6 py-3 font-semibold text-white ring-1 ring-white/10">
                Reintentar
              </button>
            </div>
          ) : empleados === null ? (
            <p className="mt-6 text-stone-300">Cargando…</p>
          ) : empleados.length === 0 ? (
            <p className="mt-6 text-stone-300">{sinNadie}</p>
          ) : (
            <ul className="mt-4 grid grid-cols-2 gap-3">
              {empleados.map((e) => (
                <li key={e.id}>
                  <button
                    onClick={() => setElegido(e)}
                    className="h-20 w-full rounded-2xl bg-white text-lg font-semibold shadow-sm ring-1 ring-stone-200 active:bg-stone-100"
                  >
                    {e.nombre}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <div className="mx-auto flex w-full max-w-xs flex-1 flex-col">
          <button onClick={() => (setElegido(null), setPin(""), setError(null))} className="-ml-3 min-h-11 self-start rounded-lg px-3 text-stone-200 active:bg-white/10">
            ← Cambiar
          </button>
          <h1 className="mt-2 text-center text-2xl font-bold text-white">{elegido.nombre}</h1>
          <p className="text-center text-stone-300">Escribe tu PIN</p>
          <div className="my-5 flex justify-center gap-3" aria-label={`${pin.length} dígitos`}>
            {Array.from({ length: Math.max(6, pin.length) }, (_, i) => (
              <span key={i} className={`h-4 w-4 rounded-full ${i < pin.length ? "bg-white" : "bg-white/25"}`} />
            ))}
          </div>
          <p role="alert" className="min-h-6 text-center text-sm font-medium text-red-300">
            {error}
          </p>
          <div className="mt-2 grid grid-cols-3 gap-3">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
              <button key={d} onClick={() => teclear(d)} className="h-16 rounded-2xl bg-white text-2xl font-semibold shadow-sm ring-1 ring-stone-200 active:bg-stone-100">
                {d}
              </button>
            ))}
            <button onClick={() => setPin((p) => p.slice(0, -1))} className="h-16 rounded-2xl text-lg text-stone-200 active:bg-white/10" aria-label="Borrar">
              ⌫
            </button>
            <button onClick={() => teclear("0")} className="h-16 rounded-2xl bg-white text-2xl font-semibold shadow-sm ring-1 ring-stone-200 active:bg-stone-100">
              0
            </button>
            <button
              onClick={() => void entrar(pin)}
              disabled={pin.length < 4 || enviando}
              className="h-16 rounded-2xl bg-orange-700 text-lg font-semibold text-white active:bg-orange-800 disabled:bg-stone-300"
            >
              {enviando ? "…" : "Entrar"}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
