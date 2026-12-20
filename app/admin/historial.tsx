"use client";

import { useEffect, useState } from "react";
import type { CuentaDelDia, CuentaHistorial, DiaHistorial, Renglon, TicketHistorial } from "@/lib/historial-tipos";
import { pesos } from "../mesero/almacen";
import { claseInput, Hoja } from "./ui";

/** Hora en la zona del restaurante (la de los tickets), aunque el dispositivo tenga otra. */
const hora = (iso: string, zona: string | undefined) =>
  new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: zona });

/** Las fechas son días del restaurante ("AAAA-MM-DD"); se muestran sin cambiar de zona. */
const textoFecha = (f: string) =>
  new Date(`${f}T12:00:00Z`).toLocaleDateString("es-MX", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });

function sumarDias(f: string, n: number): string {
  const d = new Date(`${f}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function useJson<T>(url: string | null, onSinSesion: () => void): { datos: T | null; error: string | null; cargando: boolean } {
  const [r, setR] = useState<{ url: string; datos: T | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let vigente = true;
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) return onSinSesion();
        const j = await res.json().catch(() => ({}));
        if (!vigente) return;
        setR(res.ok ? { url, datos: j as T, error: null } : { url, datos: null, error: j.error ?? `Error ${res.status}` });
      })
      .catch(() => vigente && setR({ url, datos: null, error: "Sin conexión con el servidor" }));
    return () => {
      vigente = false;
    };
  }, [url, onSinSesion]);
  const vigente = r?.url === url;
  return { datos: vigente ? r.datos : null, error: vigente ? r.error : null, cargando: !!url && !vigente };
}

// ---------- El papel ----------

/** Un ticket dibujado como sale de la impresora: 48 caracteres por renglón, 24 en letra grande. */
export function Papel({ renglones, etiqueta }: { renglones: Renglon[]; etiqueta: string }) {
  return (
    <div
      role="img"
      aria-label={etiqueta}
      className="mx-auto w-fit overflow-x-auto rounded-sm bg-[#fbf8f1] px-3 py-4 font-mono text-[10.5px] leading-[1.35] text-[#141210] shadow-md ring-1 ring-black/10 sm:text-[12px]"
    >
      <div style={{ width: "48ch" }} aria-hidden="true">
        {renglones.map((r, i) => (
          <div
            key={i}
            className={`whitespace-pre ${r.centrado ? "text-center" : ""} ${r.negrita ? "font-bold" : ""}`}
            style={r.grande ? { fontSize: "2em", lineHeight: 1.15 } : undefined}
          >
            {r.invertido ? <span className="bg-[#141210] text-[#fbf8f1]">{r.texto}</span> : r.texto || " "}
          </div>
        ))}
      </div>
      <pre className="sr-only">{renglones.map((r) => r.texto).join("\n")}</pre>
    </div>
  );
}

function EstadoTicket({ t, zona }: { t: TicketHistorial; zona: string | undefined }) {
  if (t.estado === "impreso")
    return (
      <span className="text-emerald-700">
        Impreso{t.impresoEn ? ` ${hora(t.impresoEn, zona)}` : ""} en {t.impresora}
      </span>
    );
  if (t.estado === "fallido") return <span className="text-red-700">No se imprimió{t.error ? `: ${t.error}` : ""}</span>;
  return <span className="text-amber-700">Sin imprimir todavía</span>;
}

function Ticket({ t, zona }: { t: TicketHistorial; zona: string | undefined }) {
  return (
    <section aria-label={`${t.titulo} de las ${hora(t.creadoEn, zona)}`} className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-bold tabular-nums">{hora(t.creadoEn, zona)}</span>
        <span className="font-semibold">{t.titulo}</span>
        <span className="text-xs">
          <EstadoTicket t={t} zona={zona} />
        </span>
      </div>
      <Papel renglones={t.renglones} etiqueta={t.titulo} />
    </section>
  );
}

// ---------- Una cuenta ----------

function estadoCuenta(c: CuentaDelDia): string {
  if (c.unidaA) return `Pasó a ${c.unidaA.nombre}`;
  if (c.estado === "abierta") return "Abierta";
  if (c.estado === "cancelada") return "Cancelada";
  return c.aPagarCentavos === 0 ? "Cortesía" : "Cobrada";
}

function DetalleCuenta({ id, onAbrir, onCerrar, onSinSesion }: { id: number; onAbrir: (id: number) => void; onCerrar: () => void; onSinSesion: () => void }) {
  const { datos, error, cargando } = useJson<CuentaHistorial>(`/api/historial?cuenta=${id}`, onSinSesion);
  const c = datos?.cuenta;
  const zona = datos?.zona;
  const tickets = datos?.linea.filter((x) => x.t === "ticket").length ?? 0;
  return (
    <Hoja titulo={c ? c.nombre : "Cuenta"} onCerrar={onCerrar}>
      {cargando && <p className="text-stone-500">Cargando…</p>}
      {error && <p className="text-red-700">{error}</p>}
      {c && datos && (
        <>
          <div className="rounded-2xl bg-stone-50 p-3 text-sm ring-1 ring-stone-200">
            <p>
              Abrió {hora(c.abiertaEn, zona)}
              {c.mesero ? ` · ${c.mesero}` : ""}
              {c.personas ? ` · ${c.personas} ${c.personas === 1 ? "persona" : "personas"}` : ""}
            </p>
            <p>
              {estadoCuenta(c)}
              {c.cerradaEn ? ` ${hora(c.cerradaEn, zona)}` : ""}
              {c.estado === "cerrada" && ` · ${pesos(c.pagadoCentavos)}`}
              {c.pagos.length > 0 && ` (${[...new Set(c.pagos.map((p) => p.metodo))].join(" + ")})`}
              {c.descuentoCentavos > 0 && ` · descuento ${pesos(c.descuentoCentavos)}`}
            </p>
            {c.unidaA && (
              <button onClick={() => onAbrir(c.unidaA!.id)} className="mt-1 font-semibold text-orange-700 underline">
                Ver {c.unidaA.nombre}
              </button>
            )}
          </div>
          <p className="text-sm text-stone-500">
            {tickets
              ? `${tickets} ${tickets === 1 ? "ticket" : "tickets"}, en el orden en que se mandaron a imprimir.`
              : "Esta cuenta no imprimió nada."}
          </p>
          {datos.linea.map((x) =>
            x.t === "ticket" ? (
              <Ticket key={`t${x.ticket.id}`} t={x.ticket} zona={datos.zona} />
            ) : (
              <div key={`m${x.movimiento.creadoEn}`} className="flex flex-wrap items-baseline gap-x-2 rounded-xl bg-stone-100 px-3 py-2 text-sm">
                <span className="font-bold tabular-nums">{hora(x.movimiento.creadoEn, zona)}</span>
                <span className="flex-1">
                  {x.movimiento.texto} <span className="text-stone-500">· {x.movimiento.empleado}</span>
                </span>
                {x.movimiento.otraCuentaId && (
                  <button onClick={() => onAbrir(x.movimiento.otraCuentaId!)} className="font-semibold text-orange-700 underline">
                    Ver
                  </button>
                )}
              </div>
            ),
          )}
        </>
      )}
    </Hoja>
  );
}

// ---------- El día ----------

export function Historial({ onSinSesion }: { onSinSesion: () => void }) {
  /** null = hoy (lo decide el servidor). */
  const [fecha, setFecha] = useState<string | null>(null);
  const [filtro, setFiltro] = useState("");
  const [cuenta, setCuenta] = useState<number | null>(null);
  const [corte, setCorte] = useState<TicketHistorial | null>(null);
  const { datos: dia, error, cargando } = useJson<DiaHistorial>(`/api/historial${fecha ? `?fecha=${fecha}` : ""}`, onSinSesion);

  const zona = dia?.zona;
  const q = filtro.trim().toLowerCase();
  const cuentas = (dia?.cuentas ?? []).filter((c) => !q || c.nombre.toLowerCase().includes(q) || (c.mesero ?? "").toLowerCase().includes(q));
  const actual = dia?.fecha ?? fecha;

  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-600">
        Las cuentas de un día y todo lo que imprimieron, tal como salió: comandas, bebidas, cancelaciones, cambios de mesa y la cuenta.
      </p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Día">
        <button
          aria-pressed={!!dia && dia.fecha === dia.hoy}
          onClick={() => setFecha(dia?.hoy ?? null)}
          className="rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-stone-300 aria-pressed:bg-stone-900 aria-pressed:text-stone-50 aria-pressed:ring-stone-900"
        >
          Hoy
        </button>
        <button
          aria-pressed={!!dia && dia.fecha === sumarDias(dia.hoy, -1)}
          disabled={!dia}
          onClick={() => dia && setFecha(sumarDias(dia.hoy, -1))}
          className="rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-stone-300 aria-pressed:bg-stone-900 aria-pressed:text-stone-50 aria-pressed:ring-stone-900"
        >
          Ayer
        </button>
        <input
          type="date"
          aria-label="Otro día"
          value={actual ?? ""}
          max={dia?.hoy}
          onChange={(e) => e.target.value && setFecha(e.target.value)}
          className="rounded-full border border-stone-300 bg-superficie px-4 py-1.5 text-sm"
        />
      </div>

      {actual && (
        <div className="flex items-center gap-2">
          <button onClick={() => setFecha(sumarDias(actual, -1))} aria-label="Día anterior" className="grid h-10 w-10 place-items-center rounded-full ring-1 ring-stone-300">
            ‹
          </button>
          <h2 className="flex-1 text-center font-bold first-letter:uppercase">{textoFecha(actual)}</h2>
          <button
            onClick={() => setFecha(sumarDias(actual, 1))}
            disabled={!dia || actual >= dia.hoy}
            aria-label="Día siguiente"
            className="grid h-10 w-10 place-items-center rounded-full ring-1 ring-stone-300 disabled:opacity-30"
          >
            ›
          </button>
        </div>
      )}

      <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar mesa, nombre o mesero…" aria-label="Buscar cuenta" className={claseInput} />

      {cargando && <p className="text-stone-500">Cargando…</p>}
      {error && <p className="text-red-700">{error}</p>}
      {dia && !cargando && (
        <>
          {cuentas.length === 0 ? (
            <p className="py-8 text-center text-stone-500">{q ? "Ninguna cuenta coincide" : "Ese día no se abrió ninguna cuenta"}</p>
          ) : (
            <ul className="divide-y divide-stone-100 rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200" aria-label="Cuentas del día">
              {cuentas.map((c) => (
                <li key={c.id}>
                  <button onClick={() => setCuenta(c.id)} aria-label={`Cuenta ${c.nombre} de las ${hora(c.abiertaEn, zona)}`} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-stone-50">
                    <span className="w-12 shrink-0 text-sm tabular-nums text-stone-500">{hora(c.abiertaEn, zona)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{c.nombre}</span>
                      <span className="block text-sm text-stone-500">
                        {c.mesero ?? "—"} · {estadoCuenta(c)}
                        {c.cerradaEn && !c.unidaA ? ` ${hora(c.cerradaEn, zona)}` : ""}
                      </span>
                    </span>
                    {!c.unidaA && c.estado !== "cancelada" && (
                      <span className="font-bold tabular-nums">{pesos(c.estado === "cerrada" ? c.pagadoCentavos : c.aPagarCentavos)}</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {dia.cortes.length > 0 && !q && (
            <section aria-label="Cortes de caja" className="space-y-2">
              <h3 className="text-sm font-bold tracking-wide text-stone-500 uppercase">Cortes de caja</h3>
              {dia.cortes.map((t) => (
                <button key={t.id} onClick={() => setCorte(t)} className="flex w-full items-center gap-3 rounded-2xl bg-superficie px-4 py-3 text-left shadow-sm ring-1 ring-stone-200">
                  <span className="w-12 shrink-0 text-sm tabular-nums text-stone-500">{hora(t.creadoEn, zona)}</span>
                  <span className="flex-1 font-semibold">{t.titulo}</span>
                </button>
              ))}
            </section>
          )}
        </>
      )}

      {cuenta != null && <DetalleCuenta key={cuenta} id={cuenta} onAbrir={setCuenta} onCerrar={() => setCuenta(null)} onSinSesion={onSinSesion} />}
      {corte && (
        <Hoja titulo={`Corte de caja · ${hora(corte.creadoEn, zona)}`} onCerrar={() => setCorte(null)}>
          <Ticket t={corte} zona={zona} />
        </Hoja>
      )}
    </div>
  );
}
