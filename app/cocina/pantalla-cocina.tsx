"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Comanda } from "@/lib/comandas";
import type { EstadoImpresora, EventoCambio, Impresion } from "@/lib/eventos-tipos";
import { useEventos } from "@/lib/cliente/use-eventos";

const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });

function Insignia({ impresion }: { impresion: Impresion | null }) {
  if (!impresion) return null;
  const estilos: Record<Impresion["estado"], [string, string]> = {
    "en-cola": ["bg-stone-200 text-stone-700", "En cola"],
    impreso: ["bg-green-100 text-green-800", "Impreso"],
    reintentando: ["bg-amber-100 text-amber-900", "Impresora con problema"],
    fallido: ["bg-red-100 text-red-800", "No se imprimió"],
  };
  const [clase, texto] = estilos[impresion.estado];
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${clase}`} title={impresion.error ?? undefined}>
      {texto}
    </span>
  );
}

/** Aplica un cambio a la lista (función pura). */
function aplicar(cs: Comanda[], e: EventoCambio): Comanda[] {
  if (e.tipo === "comanda.creada") return cs.some((c) => c.id === e.comanda.id) ? cs : [...cs, e.comanda];
  if (e.tipo === "impresion" && e.comandaId != null)
    return cs.map((c) => (c.id === e.comandaId ? { ...c, impresion: e.impresion } : c));
  return cs;
}

export default function PantallaCocina() {
  const [comandas, setComandas] = useState<Comanda[] | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [impresora, setImpresora] = useState<EstadoImpresora | null>(null);

  // Mientras se carga la lista completa, los cambios que llegan se guardan aquí;
  // al llegar la lista se aplican sólo los posteriores a ella (seq mayor).
  const cargando = useRef(false);
  const enEspera = useRef<EventoCambio[]>([]);
  const generacion = useRef(0);
  const timerRecarga = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const recargar = useCallback(function cargar() {
    clearTimeout(timerRecarga.current);
    const gen = ++generacion.current;
    cargando.current = true;
    enEspera.current = [];
    fetch("/api/comandas", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { comandas: Comanda[]; seq: number }) => {
        if (gen !== generacion.current) return; // ya hay una recarga más nueva
        let lista = j.comandas;
        for (const e of enEspera.current) if (e.seq > j.seq) lista = aplicar(lista, e);
        enEspera.current = [];
        cargando.current = false;
        setComandas(lista);
      })
      .catch(() => {
        if (gen === generacion.current) timerRecarga.current = setTimeout(cargar, 2_000);
      });
  }, []);

  useEffect(() => () => clearTimeout(timerRecarga.current), []);

  const conectado = useEventos((e) => {
    if (e.tipo === "hola" || e.tipo === "impresora") setImpresora(e.impresora);
    if (e.tipo === "hola") recargar();
    else if (cargando.current) enEspera.current.push(e);
    else setComandas((cs) => (cs ? aplicar(cs, e) : cs));
  });

  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  return (
    <main className="flex-1 bg-stone-900 p-4 text-stone-50">
      <header className="mb-4 flex items-center gap-3">
        <h1 className="text-2xl font-bold">Cocina</h1>
        <span className={`flex items-center gap-1.5 text-sm ${conectado ? "text-green-400" : "text-red-400"}`}>
          <span className={`h-2.5 w-2.5 rounded-full ${conectado ? "bg-green-400" : "animate-pulse bg-red-400"}`} />
          {conectado ? "En vivo" : "Sin conexión, reconectando…"}
        </span>
        {comandas && <span className="ml-auto text-sm text-stone-400">{comandas.length} abiertas</span>}
      </header>

      {impresora && !impresora.ok && (
        <div role="alert" className="mb-4 rounded-xl bg-amber-400 px-4 py-3 font-semibold text-amber-950">
          La impresora no está imprimiendo. Los tickets esperan y saldrán solos al arreglarla.
          {impresora.error && <span className="block text-sm font-normal">({impresora.error})</span>}
        </div>
      )}

      {comandas === null ? (
        <p className="text-stone-400">Cargando…</p>
      ) : comandas.length === 0 ? (
        <p className="mt-20 text-center text-xl text-stone-500">Sin comandas abiertas</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {comandas.map((c) => {
            const minutos = Math.max(0, Math.floor((ahora - Date.parse(c.creadaEn)) / 60_000));
            return (
              <li key={c.id} className="rounded-xl bg-stone-50 p-4 text-stone-900">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-2xl font-extrabold">{c.mesa}</h2>
                  <span className={`text-sm font-semibold ${minutos >= 20 ? "text-red-600" : "text-stone-500"}`}>
                    {minutos} min
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-2 text-sm text-stone-500">
                  #{c.id} · {hora(c.creadaEn)}
                  {c.mesero && <span className="font-medium text-stone-700">· {c.mesero}</span>}
                  <Insignia impresion={c.impresion} />
                </div>
                <ul className="mt-3 space-y-1.5 border-t border-dashed border-stone-300 pt-3">
                  {c.lineas.map((l) => (
                    <li key={l.id}>
                      <span className="text-lg font-bold">
                        {l.cantidad} × {l.nombre}
                      </span>
                      {l.opciones?.length > 0 && (
                        <span className="mt-0.5 flex flex-wrap gap-1">
                          {l.opciones.map((o, i) => (
                            <span key={i} className="rounded bg-orange-200 px-2 py-0.5 font-bold uppercase text-orange-950">
                              {o.nombre}
                            </span>
                          ))}
                        </span>
                      )}
                      {l.notas && (
                        <span className="mt-0.5 block rounded bg-stone-900 px-2 py-0.5 font-semibold text-white">
                          » {l.notas}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
