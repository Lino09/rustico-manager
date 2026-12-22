"use client";

import { useCallback, useEffect, useState } from "react";
import type { EstadoBackstage } from "@/lib/backstage-tipos";
import { useEventos } from "@/lib/cliente/use-eventos";
import { Entrada } from "../mesero/entrada";
import type { Empleado } from "../mesero/almacen";
import { claseBotonPrincipal } from "../admin/ui";
import { Consultas } from "./consultas";
import { Avisos, type EnviarAviso } from "./avisos";

/** /backstage: consultas de sólo lectura a la base, con visores, y avisos a pantallas e impresoras. Sólo admin. */
export default function AppBackstage() {
  const [estado, setEstado] = useState<EstadoBackstage | null>(null);
  /** undefined = revisando; null = hay que entrar con PIN. */
  const [yo, setYo] = useState<Empleado | null | undefined>(undefined);
  const [noPuede, setNoPuede] = useState(false);
  const [errorCarga, setErrorCarga] = useState(false);
  const [pestana, setPestana] = useState<"consultas" | "avisos">("consultas");

  const cargar = useCallback(() => {
    fetch("/api/backstage", { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401) return setYo(null);
        if (r.status === 403) return setNoPuede(true);
        if (!r.ok) throw new Error();
        const j: { estado: EstadoBackstage; yo: Empleado } = await r.json();
        setEstado(j.estado);
        setYo(j.yo);
        setNoPuede(false);
        setErrorCarga(false);
      })
      .catch(() => setErrorCarga(true));
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Cuando alguien da "Enterado", la lista de avisos se actualiza sola.
  const conectado = useEventos((e) => {
    if (e.tipo === "avisos" || e.tipo === "hola") cargar();
  }, !!yo);

  const sinSesion = useCallback(() => setYo(null), []);

  const enviarAviso: EnviarAviso = async (a) => {
    try {
      const r = await fetch("/api/backstage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "aviso.enviar", ...a }),
        signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) setYo(null);
      if (!r.ok) return j.error ?? `Error ${r.status}`;
      setEstado(j.estado);
      return null;
    } catch {
      return "Sin conexión con el servidor; no se envió";
    }
  };

  const salir = async () => {
    await fetch("/api/sesion", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
    setNoPuede(false);
    setEstado(null);
    setYo(null);
  };

  if (errorCarga && !estado) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-stone-600">No se pudo conectar con el servidor.</p>
        <button onClick={() => cargar()} className={claseBotonPrincipal}>
          Reintentar
        </button>
      </main>
    );
  }
  if (noPuede) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-lg font-semibold">Backstage es sólo para administradores.</p>
        <button onClick={() => void salir()} className={claseBotonPrincipal}>
          Entrar con otro usuario
        </button>
      </main>
    );
  }
  if (yo === null) {
    return <Entrada roles={["admin"]} sinNadie="No hay administradores. En la computadora del local: npm run empleados -- agregar admin 123456 Nombre" onEntrar={() => cargar()} />;
  }
  if (!estado || !yo) return <p className="p-6 text-stone-500">Cargando…</p>;

  const sinLeer = estado.avisos.filter((a) => a.destinos.some((d) => !d.leidoEn)).length;

  return (
    <main className="flex flex-1 flex-col">
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-stone-50/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 pt-3">
          <span className="firma-neon text-4xl leading-none" aria-hidden>
            Rústico
          </span>
          <h1 className="flex-1">
            <span className="rounded-full bg-violet-300 px-2 py-0.5 font-sans text-xs font-bold uppercase tracking-widest text-[#15110f]">Backstage</span>
          </h1>
          <span className={`hidden items-center gap-1.5 text-sm sm:flex ${conectado ? "text-green-500" : "text-red-400"}`}>
            <span className={`h-2.5 w-2.5 rounded-full ${conectado ? "bg-green-500" : "animate-pulse bg-red-500"}`} />
            {conectado ? "En vivo" : "Reconectando…"}
          </span>
          <span className="text-sm text-stone-800">{yo.nombre}</span>
          <button onClick={() => void salir()} className="min-h-11 rounded-xl px-4 text-sm font-semibold ring-1 ring-stone-300 active:bg-stone-200">
            Salir
          </button>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 px-2 pt-3" role="tablist">
          {(
            [
              ["consultas", "Consultas"],
              ["avisos", sinLeer ? `Avisos (${sinLeer} sin leer)` : "Avisos"],
            ] as const
          ).map(([id, nombre]) => (
            <button
              key={id}
              role="tab"
              aria-selected={pestana === id}
              onClick={() => setPestana(id)}
              className={`min-h-11 shrink-0 border-b-[3px] px-4 font-semibold ${pestana === id ? "border-violet-400 text-stone-900" : "border-transparent text-stone-500"}`}
            >
              {nombre}
            </button>
          ))}
        </nav>
      </header>
      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-5">
        {pestana === "consultas" ? <Consultas estado={estado} onSinSesion={sinSesion} /> : <Avisos estado={estado} enviar={enviarAviso} />}
      </div>
    </main>
  );
}
