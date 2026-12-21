"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ColumnaConsulta, EstadoBackstage, ResultadoConsulta } from "@/lib/backstage-tipos";
import type { TicketHistorial } from "@/lib/historial-tipos";
import { pesos } from "@/lib/formato";
import { claseBotonPrincipal, claseBotonSecundario, Hoja } from "../admin/ui";
import { DetalleCuenta, Ticket } from "../admin/historial";
import { ATAJOS } from "./atajos";

const CLAVE_RECIENTES = "backstage.recientes.v1";
const MAX_RECIENTES = 15;

type Visor = { tipo: "comanda" | "cuenta" | "ticket"; id: number } | { tipo: "texto"; titulo: string; texto: string };
type Enlace = "comanda" | "cuenta" | "ticket";

/** Minutos de diferencia de la zona del restaurante con UTC, ahora (México: -360). */
function desfaseMinutos(zona: string): number {
  const ahora = new Date();
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(ahora)
      .map((x) => [x.type, x.value]),
  );
  const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return Math.round((local - ahora.getTime()) / 60_000);
}

/** ¿Esta columna es el número de una comanda, cuenta o ticket? Por su tabla y columna de origen; si es un cálculo, por su nombre. */
export function enlaceDe(c: ColumnaConsulta): Enlace | null {
  const { tabla, columna } = c;
  if (columna === "id") {
    if (tabla === "comandas") return "comanda";
    if (tabla === "cuentas") return "cuenta";
    if (tabla === "trabajos_impresion") return "ticket";
    return null;
  }
  const nombre = columna ?? c.nombre.toLowerCase();
  if (nombre === "comanda_id" || nombre === "origen_comanda_id") return "comanda";
  if (/^cuenta(_origen|_destino)?_id$/.test(nombre) || (tabla === "cuentas" && columna === "unida_a")) return "cuenta";
  if (!columna && nombre === "ticket_id") return "ticket";
  return null;
}

const esCentavos = (c: ColumnaConsulta) => /_centavos$/i.test(c.columna ?? c.nombre);
const ES_FECHA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
const pareceJson = (s: string) => (s.startsWith("{") && s.endsWith("}")) || (s.startsWith("[") && s.endsWith("]"));

function fechaHora(iso: string, zona: string) {
  return new Date(iso).toLocaleString("es-MX", { timeZone: zona, day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

function textoCsv(r: ResultadoConsulta): string {
  const celda = (v: unknown) => {
    if (v == null) return "";
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [r.columnas.map((c) => celda(c.nombre)).join(","), ...r.filas.map((f) => f.map(celda).join(","))].join("\r\n");
}

function descargar(nombre: string, texto: string) {
  const url = URL.createObjectURL(new Blob(["\uFEFF" + texto], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Gráfica: una barra por fila (etiqueta = primera columna de texto) ----------

function columnasGraficables(r: ResultadoConsulta) {
  if (r.filas.length < 2 || r.filas.length > 60) return null;
  const numericas: number[] = [];
  let etiqueta = -1;
  r.columnas.forEach((_, i) => {
    const valores = r.filas.map((f) => f[i]).filter((v) => v != null);
    if (valores.length && valores.every((v) => typeof v === "number")) numericas.push(i);
    else if (etiqueta < 0 && valores.length && enlaceDe(r.columnas[i]) == null) etiqueta = i;
  });
  // Sin columna de texto, la primera numérica hace de etiqueta (p. ej. "mesa_id, total").
  if (etiqueta < 0 && numericas.length >= 2) etiqueta = numericas.shift()!;
  return etiqueta >= 0 && numericas.length ? { etiqueta, numericas } : null;
}

function Grafica({ r, valor, etiqueta }: { r: ResultadoConsulta; valor: number; etiqueta: number }) {
  const col = r.columnas[valor];
  const formato = (v: number) => (esCentavos(col) ? pesos(v) : v.toLocaleString("es-MX"));
  const max = Math.max(...r.filas.map((f) => Math.abs(Number(f[valor]) || 0)), 1);
  return (
    <figure className="space-y-1.5 rounded-2xl bg-superficie p-4 ring-1 ring-stone-200">
      <figcaption className="pb-1 text-sm text-stone-600">
        {col.nombre} por {r.columnas[etiqueta].nombre}
      </figcaption>
      {r.filas.map((f, i) => {
        const v = Number(f[valor]) || 0;
        const nombre = f[etiqueta] == null ? "(vacío)" : String(f[etiqueta]);
        return (
          <div key={i} className="group grid grid-cols-[minmax(6rem,12rem)_1fr_auto] items-center gap-3 text-sm" title={`${nombre}: ${formato(v)}`}>
            <span className="truncate text-stone-700">{nombre}</span>
            <span className="h-4 rounded-r bg-stone-100">
              <span
                className="block h-4 rounded-r-[4px] bg-orange-500 transition-[filter] group-hover:brightness-125"
                style={{ width: `${(Math.abs(v) / max) * 100}%` }}
              />
            </span>
            <span className="tabular-nums text-stone-800">{formato(v)}</span>
          </div>
        );
      })}
    </figure>
  );
}

// ---------- La tabla de resultados ----------

function Celda({ v, col, zona, crudo, abrir }: { v: unknown; col: ColumnaConsulta; zona: string; crudo: boolean; abrir: (x: Visor) => void }) {
  if (v == null) return <span className="text-stone-400">NULL</span>;
  const enlace = enlaceDe(col);
  if (enlace && typeof v === "number") {
    return (
      <button onClick={() => abrir({ tipo: enlace, id: v })} className="font-semibold text-orange-700 underline decoration-dotted underline-offset-2" title={`Ver ${enlace} ${v}`}>
        {v}
      </button>
    );
  }
  if (crudo) return <>{String(v)}</>;
  if (typeof v === "number" && esCentavos(col)) return <span className="tabular-nums">{pesos(v)}</span>;
  if (typeof v === "string" && ES_FECHA.test(v)) return <span title={v}>{fechaHora(v, zona)}</span>;
  if (typeof v === "string" && pareceJson(v)) {
    let texto = v;
    try {
      texto = JSON.stringify(JSON.parse(v), null, 2);
    } catch {}
    return (
      <button onClick={() => abrir({ tipo: "texto", titulo: col.nombre, texto })} className="max-w-[18rem] truncate font-mono text-xs text-orange-700 underline decoration-dotted">
        {v.slice(0, 40)}…
      </button>
    );
  }
  const s = String(v);
  if (s.length > 80) {
    return (
      <button onClick={() => abrir({ tipo: "texto", titulo: col.nombre, texto: s })} className="text-left" title="Ver completo">
        {s.slice(0, 80)}…
      </button>
    );
  }
  return <>{s}</>;
}

function Tabla({ r, zona, crudo, abrir }: { r: ResultadoConsulta; zona: string; crudo: boolean; abrir: (x: Visor) => void }) {
  return (
    <div className="max-h-[70dvh] overflow-auto rounded-2xl bg-superficie ring-1 ring-stone-200">
      <table className="min-w-full text-sm">
        <thead className="sticky top-0 z-10 bg-stone-100 text-left">
          <tr>
            {r.columnas.map((c, i) => (
              <th key={i} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold" title={c.tabla ? `${c.tabla}.${c.columna}` : "calculada"}>
                {c.nombre}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {r.filas.map((f, i) => (
            <tr key={i} className="align-top hover:bg-stone-50">
              {f.map((v, j) => (
                <td key={j} className={`whitespace-nowrap px-3 py-1.5 ${typeof v === "number" ? "text-right tabular-nums" : ""}`}>
                  <Celda v={v} col={r.columnas[j]} zona={zona} crudo={crudo} abrir={abrir} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Visores: comanda y ticket tal como se imprimieron, la cuenta completa, un texto ----------

function VisorTickets({ url, titulo, onCerrar, onSinSesion }: { url: string; titulo: string; onCerrar: () => void; onSinSesion: () => void }) {
  const [datos, setDatos] = useState<{ url: string; zona: string; tickets: TicketHistorial[] } | { url: string; error: string } | null>(null);
  useEffect(() => {
    let vigente = true;
    fetch(url, { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401) return onSinSesion();
        const j = await r.json().catch(() => ({}));
        if (vigente) setDatos(r.ok ? { url, ...j } : { url, error: j.error ?? `Error ${r.status}` });
      })
      .catch(() => vigente && setDatos({ url, error: "Sin conexión con el servidor" }));
    return () => {
      vigente = false;
    };
  }, [url, onSinSesion]);
  return (
    <Hoja titulo={titulo} onCerrar={onCerrar}>
      {datos?.url !== url && <p className="text-stone-500">Cargando…</p>}
      {datos && "error" in datos && <p className="text-red-700">{datos.error}</p>}
      {datos && "tickets" in datos && (
        <>
          {datos.tickets.length === 0 && <p className="text-stone-500">No imprimió nada (p. ej. sólo llevaba bebidas y no hay impresora de caja aparte).</p>}
          {datos.tickets.map((t) => (
            <Ticket key={t.id} t={t} zona={datos.zona} />
          ))}
        </>
      )}
    </Hoja>
  );
}

function VerVisor({ visor, cambiar, onSinSesion }: { visor: Visor; cambiar: (v: Visor | null) => void; onSinSesion: () => void }) {
  const cerrar = () => cambiar(null);
  if (visor.tipo === "texto")
    return (
      <Hoja titulo={visor.titulo} onCerrar={cerrar} ancha>
        <pre className="whitespace-pre-wrap break-words rounded-xl bg-stone-100 p-3 font-mono text-xs">{visor.texto}</pre>
      </Hoja>
    );
  if (visor.tipo === "cuenta")
    return <DetalleCuenta key={visor.id} id={visor.id} onAbrir={(id) => cambiar({ tipo: "cuenta", id })} onCerrar={cerrar} onSinSesion={onSinSesion} />;
  const titulo = visor.tipo === "comanda" ? `Comanda #${visor.id}` : `Ticket ${visor.id}`;
  return <VisorTickets url={`/api/backstage?${visor.tipo}=${visor.id}`} titulo={titulo} onCerrar={cerrar} onSinSesion={onSinSesion} />;
}

// ---------- La pantalla ----------

function leerRecientes(): string[] {
  try {
    const x = JSON.parse(localStorage.getItem(CLAVE_RECIENTES) ?? "[]");
    return Array.isArray(x) ? x.filter((s) => typeof s === "string") : [];
  } catch {
    return [];
  }
}

export function Consultas({ estado, onSinSesion }: { estado: EstadoBackstage; onSinSesion: () => void }) {
  const [sql, setSql] = useState(() => ATAJOS[0].sql(desfaseMinutos(estado.zona)));
  const [resultado, setResultado] = useState<ResultadoConsulta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [corriendo, setCorriendo] = useState(false);
  const [vista, setVista] = useState<"tabla" | "grafica">("tabla");
  const [crudo, setCrudo] = useState(false);
  const [valorGrafica, setValorGrafica] = useState<number | null>(null);
  const [visor, setVisor] = useState<Visor | null>(null);
  const [recientes, setRecientes] = useState<string[]>(leerRecientes);
  const editor = useRef<HTMLTextAreaElement>(null);
  const desfase = useMemo(() => desfaseMinutos(estado.zona), [estado.zona]);

  const correr = async (texto = sql) => {
    if (!texto.trim() || corriendo) return;
    setSql(texto);
    setCorriendo(true);
    setError(null);
    try {
      const r = await fetch("/api/backstage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "consulta", sql: texto }),
        signal: AbortSignal.timeout(30_000),
      });
      if (r.status === 401) return onSinSesion();
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(j.error ?? `Error ${r.status}`);
        setResultado(null);
        return;
      }
      setResultado(j);
      setValorGrafica(null);
      if (!columnasGraficables(j)) setVista("tabla");
      const nuevos = [texto.trim(), ...recientes.filter((s) => s !== texto.trim())].slice(0, MAX_RECIENTES);
      setRecientes(nuevos);
      try {
        localStorage.setItem(CLAVE_RECIENTES, JSON.stringify(nuevos));
      } catch {}
    } catch {
      setError("Sin conexión con el servidor, o la consulta tardó demasiado");
    } finally {
      setCorriendo(false);
    }
  };

  const insertar = (texto: string) => {
    const t = editor.current;
    if (!t) return setSql((s) => s + texto);
    const [a, b] = [t.selectionStart, t.selectionEnd];
    const nuevo = sql.slice(0, a) + texto + sql.slice(b);
    setSql(nuevo);
    requestAnimationFrame(() => {
      t.focus();
      t.setSelectionRange(a + texto.length, a + texto.length);
    });
  };

  const graficable = resultado ? columnasGraficables(resultado) : null;
  const valor = graficable ? (valorGrafica != null && graficable.numericas.includes(valorGrafica) ? valorGrafica : graficable.numericas[0]) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Consultas listas">
        {ATAJOS.map((a) => (
          <button
            key={a.nombre}
            onClick={() => void correr(a.sql(desfase))}
            className="rounded-full bg-superficie px-3 py-1.5 text-sm font-semibold ring-1 ring-stone-300 active:bg-stone-100"
          >
            {a.nombre}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
        <div className="space-y-2">
          <textarea
            ref={editor}
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void correr();
              }
            }}
            rows={8}
            spellCheck={false}
            aria-label="Consulta SQL"
            placeholder="SELECT * FROM comandas ORDER BY id DESC LIMIT 20"
            className="w-full rounded-xl border border-stone-300 bg-superficie p-3 font-mono text-sm leading-relaxed focus:border-orange-500 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => void correr()} disabled={corriendo || !sql.trim()} className={claseBotonPrincipal}>
              {corriendo ? "Corriendo…" : "Correr"}
            </button>
            <span className="hidden text-xs text-stone-500 sm:inline">Ctrl+Enter</span>
            {recientes.length > 0 && (
              <select
                aria-label="Consultas recientes"
                value=""
                onChange={(e) => e.target.value && setSql(e.target.value)}
                className="ml-auto max-w-[14rem] rounded-xl border border-stone-300 bg-superficie px-3 py-2 text-sm"
              >
                <option value="">Recientes…</option>
                {recientes.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/\s+/g, " ").slice(0, 70)}
                  </option>
                ))}
              </select>
            )}
          </div>
          <p className="text-xs text-stone-500">
            Sólo lectura: nada de lo que escribas aquí puede cambiar la base. Máximo {estado.limiteFilas.toLocaleString("es-MX")} filas y 15 segundos por consulta.
          </p>
        </div>

        <details className="rounded-2xl bg-superficie p-3 text-sm ring-1 ring-stone-200 lg:max-h-[22rem] lg:overflow-y-auto" open>
          <summary className="cursor-pointer font-semibold">Tablas ({estado.tablas.length})</summary>
          <ul className="mt-2 space-y-1">
            {estado.tablas.map((t) => (
              <li key={t.nombre}>
                <details>
                  <summary className="cursor-pointer">
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        void correr(`SELECT * FROM ${t.nombre} ORDER BY rowid DESC LIMIT 100`);
                      }}
                      className="font-mono text-orange-700 underline decoration-dotted"
                      title="Ver las últimas 100"
                    >
                      {t.nombre}
                    </button>{" "}
                    <span className="text-xs text-stone-500">{t.filas.toLocaleString("es-MX")}</span>
                  </summary>
                  <div className="flex flex-wrap gap-1 py-1 pl-4">
                    {t.columnas.map((c) => (
                      <button key={c} onClick={() => insertar(c)} className="rounded bg-stone-100 px-1.5 font-mono text-xs active:bg-stone-200" title="Ponerla en la consulta">
                        {c}
                      </button>
                    ))}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </details>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 font-mono text-sm text-red-800 ring-1 ring-red-200">
          {error}
        </p>
      )}

      {resultado && (
        <section aria-label="Resultado" className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">
              {resultado.filas.length.toLocaleString("es-MX")} {resultado.filas.length === 1 ? "fila" : "filas"}
            </span>
            <span className="text-stone-500">· {resultado.ms} ms</span>
            {resultado.truncado && <span className="font-semibold text-amber-700">· sólo las primeras {resultado.filas.length.toLocaleString("es-MX")}</span>}
            <span className="ml-auto flex flex-wrap gap-2">
              {graficable && (
                <Alternar
                  opciones={[
                    ["tabla", "Tabla"],
                    ["grafica", "Gráfica"],
                  ]}
                  valor={vista}
                  cambiar={(v) => setVista(v as "tabla" | "grafica")}
                />
              )}
              {vista === "grafica" && graficable && graficable.numericas.length > 1 && (
                <select
                  aria-label="Qué graficar"
                  value={valor ?? ""}
                  onChange={(e) => setValorGrafica(Number(e.target.value))}
                  className="rounded-full border border-stone-300 bg-superficie px-3 py-1 text-sm"
                >
                  {graficable.numericas.map((i) => (
                    <option key={i} value={i}>
                      {resultado.columnas[i].nombre}
                    </option>
                  ))}
                </select>
              )}
              {vista === "tabla" && (
                <label className="flex items-center gap-1.5 rounded-full px-3 py-1 ring-1 ring-stone-300">
                  <input type="checkbox" checked={crudo} onChange={(e) => setCrudo(e.target.checked)} /> Crudo
                </label>
              )}
              <button
                onClick={() => descargar(`consulta-${new Date().toISOString().slice(0, 16).replace(":", "")}.csv`, textoCsv(resultado))}
                className={`${claseBotonSecundario} !py-1 text-sm`}
              >
                CSV
              </button>
            </span>
          </div>
          {resultado.columnas.length === 0 ? null : resultado.filas.length === 0 ? (
            <p className="rounded-2xl bg-superficie p-6 text-center text-stone-500 ring-1 ring-stone-200">Sin resultados</p>
          ) : vista === "grafica" && graficable && valor != null ? (
            <Grafica r={resultado} valor={valor} etiqueta={graficable.etiqueta} />
          ) : (
            <Tabla r={resultado} zona={estado.zona} crudo={crudo} abrir={setVisor} />
          )}
          {!crudo && vista === "tabla" && resultado.filas.length > 0 && (
            <p className="text-xs text-stone-500">
              Los números subrayados abren la comanda, la cuenta o el ticket tal como se imprimió. Las horas van en la zona del restaurante; los *_centavos, en pesos.
            </p>
          )}
        </section>
      )}

      {visor && <VerVisor visor={visor} cambiar={setVisor} onSinSesion={onSinSesion} />}
    </div>
  );
}

function Alternar({ opciones, valor, cambiar }: { opciones: [string, ReactNode][]; valor: string; cambiar: (v: string) => void }) {
  return (
    <span className="inline-flex rounded-full p-0.5 ring-1 ring-stone-300" role="group">
      {opciones.map(([id, nombre]) => (
        <button
          key={id}
          aria-pressed={valor === id}
          onClick={() => cambiar(id)}
          className="rounded-full px-3 py-0.5 text-sm font-semibold aria-pressed:bg-stone-900 aria-pressed:text-stone-50"
        >
          {nombre}
        </button>
      ))}
    </span>
  );
}
