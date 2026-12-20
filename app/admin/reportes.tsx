"use client";

import { useEffect, useState, type ReactNode } from "react";
import { NOMBRE_METODO, porPersona, tituloTurno, type ResumenTurno } from "@/lib/caja-tipos";
import { NOMBRE_PERIODO, type Periodo, type Reporte, type TurnoListado } from "@/lib/reportes-tipos";
import { pesos } from "../mesero/almacen";
import { ResumenVista } from "../caja/corte";
import { claseBotonPrincipal, claseBotonSecundario, claseInput, Hoja } from "./ui";

type Seleccion = { periodo: Periodo } | { desde: string; hasta: string };
const PERIODOS = Object.keys(NOMBRE_PERIODO) as Periodo[];

const consulta = (s: Seleccion) => ("periodo" in s ? `periodo=${s.periodo}` : `desde=${s.desde}&hasta=${s.hasta}`);

/** Las fechas son días del restaurante ("AAAA-MM-DD"); se muestran sin cambiar de zona. */
const fecha = (f: string, o: Intl.DateTimeFormatOptions) => new Date(`${f}T12:00:00Z`).toLocaleDateString("es-MX", { timeZone: "UTC", ...o });

function textoPeriodo(desde: string, hasta: string): string {
  if (desde === hasta) return fecha(desde, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const mismoMes = desde.slice(0, 7) === hasta.slice(0, 7);
  return mismoMes
    ? `${fecha(desde, { day: "numeric" })} al ${fecha(hasta, { day: "numeric", month: "long", year: "numeric" })}`
    : `${fecha(desde, { day: "numeric", month: "short" })} al ${fecha(hasta, { day: "numeric", month: "short", year: "numeric" })}`;
}

/** Para el botón: "15 dic" o "12 – 15 dic". */
function textoPeriodoCorto(desde: string, hasta: string): string {
  const corto = (f: string) => fecha(f, { day: "numeric", month: "short" });
  if (desde === hasta) return corto(desde);
  return desde.slice(0, 7) === hasta.slice(0, 7) ? `${fecha(desde, { day: "numeric" })} – ${corto(hasta)}` : `${corto(desde)} – ${corto(hasta)}`;
}

const diasDelPeriodo = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000) + 1;

const momento = (iso: string) =>
  new Date(iso).toLocaleString("es-MX", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const plural = (n: number, uno: string, varios = `${uno}s`) => `${n} ${n === 1 ? uno : varios}`;

function Tarjeta({ titulo, children, etiqueta }: { titulo: string; children: ReactNode; etiqueta?: string }) {
  return (
    <section className="rounded-2xl bg-superficie p-4 shadow-sm ring-1 ring-stone-200" aria-label={etiqueta ?? titulo}>
      <h3 className="mb-2 text-sm font-bold tracking-wide text-stone-500 uppercase">{titulo}</h3>
      {children}
    </section>
  );
}

function Cifra({ etiqueta, valor, detalle }: { etiqueta: string; valor: string; detalle?: string }) {
  return (
    <div className="rounded-2xl bg-superficie p-4 shadow-sm ring-1 ring-stone-200">
      <div className="text-sm font-semibold text-stone-500">{etiqueta}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{valor}</div>
      {detalle && <div className="mt-0.5 text-xs text-stone-500">{detalle}</div>}
    </div>
  );
}

/** Barras horizontales de una sola serie: cada renglón lleva su valor escrito (sirve también de tabla). */
function Barras({ titulo, filas }: { titulo: string; filas: { etiqueta: string; valor: number; texto: string }[] }) {
  const max = Math.max(1, ...filas.map((f) => f.valor));
  return (
    <table className="w-full border-separate border-spacing-y-1 text-sm">
      <caption className="sr-only">{titulo}</caption>
      <tbody>
        {filas.map((f) => (
          <tr key={f.etiqueta}>
            <th scope="row" className="w-20 pr-2 text-left font-medium whitespace-nowrap text-stone-600">
              {f.etiqueta}
            </th>
            <td aria-hidden="true" className="w-full">
              <div className="h-4 rounded-r bg-stone-100">
                {f.valor > 0 && <div className="h-4 rounded-r bg-orange-500" style={{ width: `${Math.max(1.5, (f.valor / max) * 100)}%` }} />}
              </div>
            </td>
            <td className="pl-2 text-right whitespace-nowrap tabular-nums text-stone-900">{f.texto}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Reportes({ avisar, onSinSesion }: { avisar: (t: string, error?: boolean) => void; onSinSesion: () => void }) {
  const [sel, setSel] = useState<Seleccion>({ periodo: "hoy" });
  const [reporte, setReporte] = useState<Reporte | null>(null);
  /** Qué consulta respondió por última vez (bien o con error): mientras no sea la pedida, está cargando. */
  const [respondida, setRespondida] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);
  const [otras, setOtras] = useState(false);
  /** En "Elegir fechas": un solo día o un rango. */
  const [unDia, setUnDia] = useState(true);
  const [desdeTxt, setDesdeTxt] = useState("");
  const [hastaTxt, setHastaTxt] = useState("");
  const [todosPlatillos, setTodosPlatillos] = useState(false);
  const [turno, setTurno] = useState<TurnoListado | null>(null);

  const pedida = `${consulta(sel)}#${vuelta}`;
  const cargando = respondida !== pedida;

  useEffect(() => {
    let vigente = true;
    fetch(`/api/reportes?${consulta(sel)}`, { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401) return onSinSesion();
        const j = await r.json().catch(() => ({}));
        if (!vigente) return;
        if (!r.ok) return setError(j.error ?? `Error ${r.status}`);
        setReporte(j.reporte);
        setError(null);
      })
      .catch(() => vigente && setError("Sin conexión con el servidor"))
      .finally(() => vigente && setRespondida(`${consulta(sel)}#${vuelta}`));
    return () => {
      vigente = false;
    };
  }, [sel, vuelta, onSinSesion]);

  const abrirOtras = () => {
    setOtras(true);
    if (reporte && !desdeTxt) {
      setDesdeTxt(reporte.desde);
      setHastaTxt(reporte.hasta);
      setUnDia(reporte.desde === reporte.hasta);
    }
  };
  const verOtras = () => {
    if (!desdeTxt) return avisar(unDia ? "Elige el día" : "Elige desde qué día", true);
    if (unDia) return setSel({ desde: desdeTxt, hasta: desdeTxt });
    if (!hastaTxt) return avisar("Elige hasta qué día", true);
    if (hastaTxt < desdeTxt) return avisar("La fecha final es antes que la inicial", true);
    setSel({ desde: desdeTxt, hasta: hastaTxt });
  };

  const r = reporte;
  const q = r ? `desde=${r.desde}&hasta=${r.hasta}` : "";
  const platillos = r ? (todosPlatillos ? r.platillos : r.platillos.slice(0, 10)) : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Periodo">
        {PERIODOS.map((p) => (
          <button
            key={p}
            aria-pressed={"periodo" in sel && sel.periodo === p}
            onClick={() => {
              setOtras(false);
              setSel({ periodo: p });
            }}
            className="rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-stone-300 aria-pressed:bg-stone-900 aria-pressed:text-stone-50 aria-pressed:ring-stone-900"
          >
            {NOMBRE_PERIODO[p]}
          </button>
        ))}
        <button
          aria-pressed={!("periodo" in sel)}
          aria-expanded={otras}
          onClick={() => (otras ? setOtras(false) : abrirOtras())}
          className="rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-stone-300 aria-pressed:bg-stone-900 aria-pressed:text-stone-50 aria-pressed:ring-stone-900"
        >
          {"periodo" in sel ? "Elegir fechas" : textoPeriodoCorto(sel.desde, sel.hasta)}
        </button>
      </div>

      {otras && (
        <div className="space-y-3 rounded-2xl bg-superficie p-4 ring-1 ring-stone-200" aria-label="Elegir fechas" role="group">
          <div className="flex gap-2" role="group" aria-label="Cuántos días">
            {[
              [true, "Un día"],
              [false, "Varios días"],
            ].map(([v, nombre]) => (
              <button
                key={String(v)}
                aria-pressed={unDia === v}
                onClick={() => setUnDia(v as boolean)}
                className="rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-stone-300 aria-pressed:bg-orange-700 aria-pressed:text-white aria-pressed:ring-orange-700"
              >
                {nombre}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-stone-700">{unDia ? "Día" : "Desde"}</span>
              <input type="date" value={desdeTxt} max={r?.hoy} onChange={(e) => setDesdeTxt(e.target.value)} className={claseInput} />
            </label>
            {!unDia && (
              <label className="block">
                <span className="mb-1 block text-sm font-semibold text-stone-700">Hasta</span>
                <input type="date" value={hastaTxt} min={desdeTxt || undefined} max={r?.hoy} onChange={(e) => setHastaTxt(e.target.value)} className={claseInput} />
              </label>
            )}
            <button onClick={verOtras} className={claseBotonPrincipal}>
              Ver
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-red-50 p-4 text-red-800">
          <span className="flex-1">{error}</span>
          <button onClick={() => setVuelta((v) => v + 1)} className={claseBotonSecundario}>
            Reintentar
          </button>
        </div>
      )}

      {!r ? (
        cargando && <p className="text-stone-500">Cargando…</p>
      ) : (
        <div className={`space-y-4 ${cargando ? "opacity-60" : ""}`} aria-busy={cargando}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-xl font-bold first-letter:uppercase">{textoPeriodo(r.desde, r.hasta)}</h2>
            <button onClick={() => setVuelta((v) => v + 1)} className="min-h-10 rounded-lg px-2 text-sm text-stone-600 underline active:bg-stone-200">
              Actualizar
            </button>
            <a
              href={`/api/reportes/pdf?${q}`}
              download
              className="ml-auto inline-flex min-h-10 items-center rounded-full bg-orange-700 px-4 text-sm font-semibold text-white active:bg-orange-800"
            >
              ⬇ Descargar PDF
            </a>
            <p className="w-full text-xs text-stone-500">
              Cada día cuenta de las {r.horaInicioDia}:00 a las {r.horaInicioDia}:00 del día siguiente: lo que se cobra en la madrugada va al día anterior.
            </p>
          </div>

          {r.enCurso && (r.enCurso.cuentas > 0 || r.enCurso.turnoAbierto) && (
            <p role="status" className="rounded-xl bg-amber-100 px-4 py-3 text-sm font-medium text-amber-900">
              {r.enCurso.turnoAbierto ? "El turno de caja sigue abierto. " : ""}
              {r.enCurso.cuentas > 0
                ? `Ahora hay ${plural(r.enCurso.cuentas, "cuenta abierta", "cuentas abiertas")} por ${pesos(r.enCurso.pendienteCentavos)}; entran a ventas cuando se cobran.`
                : "No hay cuentas abiertas."}
            </p>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Cifra etiqueta="Ventas" valor={pesos(r.ventasCentavos)} detalle="cobrado, sin propinas" />
            <Cifra etiqueta="Cuentas" valor={String(r.cuentas)} detalle={r.personas.personas ? `cerradas · ${plural(r.personas.personas, "persona")}` : "cerradas"} />
            <Cifra
              etiqueta="Ticket promedio"
              valor={r.ticketPromedioCentavos == null ? "—" : pesos(r.ticketPromedioCentavos)}
              detalle={r.personas.personas ? `por cuenta · ${pesos(porPersona(r.personas)!)} por persona` : "por cuenta"}
            />
            <Cifra etiqueta="Propinas" valor={pesos(r.propinasCentavos)} />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <Tarjeta titulo="Cómo pagaron">
              <dl className="divide-y divide-stone-100">
                {r.porMetodo.map((m) => (
                  <div key={m.metodo} className="flex items-baseline justify-between gap-3 py-1.5">
                    <dt>
                      {NOMBRE_METODO[m.metodo]} <span className="text-sm text-stone-500">({m.pagos})</span>
                    </dt>
                    <dd className="tabular-nums">
                      {pesos(m.montoCentavos)}
                      {r.ventasCentavos > 0 && <span className="ml-2 text-sm text-stone-500">{Math.round((m.montoCentavos / r.ventasCentavos) * 100)} %</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </Tarjeta>
            <Tarjeta titulo="Lo que no se cobró">
              <dl className="divide-y divide-stone-100">
                <Renglon izq={`Descuentos`} der={pesos(r.descuentos.descuentoCentavos)} />
                <Renglon izq={`Cortesías`} der={pesos(r.descuentos.cortesiaCentavos)} />
                <Renglon izq={`Cancelaciones (${r.cancelaciones.cantidad})`} der={pesos(r.cancelaciones.montoCentavos)} />
                <Renglon izq={`Pagos anulados (${r.anulados.cantidad})`} der={pesos(r.anulados.montoCentavos)} />
              </dl>
              {r.descuentos.porMotivo.length > 0 && (
                <p className="mt-2 text-xs text-stone-500">
                  Por motivo: {r.descuentos.porMotivo.map((m) => `${m.motivo} ${pesos(m.montoCentavos)}`).join(" · ")}
                </p>
              )}
            </Tarjeta>
          </div>

          {r.porDia.length > 0 && (
            <Tarjeta titulo="Ventas por día">
              <Barras
                titulo="Ventas por día"
                filas={r.porDia.map((d) => ({
                  etiqueta: fecha(d.fecha, r.porDia.length > 14 ? { day: "numeric", month: "short" } : { weekday: "short", day: "numeric" }),
                  valor: d.ventasCentavos,
                  texto: d.ventasCentavos ? `${pesos(d.ventasCentavos)} · ${d.cuentas}` : "—",
                }))}
              />
              <p className="mt-1 text-xs text-stone-500">Ventas · cuentas cerradas ese día.</p>
            </Tarjeta>
          )}

          {r.porHora.length > 0 && (
            <Tarjeta titulo="A qué hora se pide">
              <Barras
                titulo="Comandas por hora"
                filas={r.porHora.map((h) => ({
                  etiqueta: `${h.hora}:00`,
                  valor: h.comandas,
                  texto: h.comandas ? `${plural(h.comandas, "comanda")} · ${pesos(h.importeCentavos)}` : "—",
                }))}
              />
              <p className="mt-1 text-xs text-stone-500">Comandas enviadas a cocina en cada hora y lo que sumaron (antes de descuentos).</p>
            </Tarjeta>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            <Tarjeta titulo="Platillos más pedidos">
              {platillos.length === 0 ? (
                <p className="text-sm text-stone-500">No se pidió nada en estas fechas.</p>
              ) : (
                <>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-stone-500">
                        <th className="pb-1 font-semibold">Platillo</th>
                        <th className="pb-1 text-right font-semibold">Cant.</th>
                        <th className="pb-1 text-right font-semibold">Importe</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {platillos.map((p) => (
                        <tr key={p.productoId}>
                          <td className="py-1.5 pr-2">
                            {p.nombre}
                            {(p.categoria || p.incluidos > 0) && (
                              <span className="block text-xs text-stone-500">
                                {[p.categoria, p.incluidos ? `${p.incluidos} incluido${p.incluidos === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 text-right font-semibold tabular-nums">{p.cantidad}</td>
                          <td className="py-1.5 pl-2 text-right tabular-nums">{pesos(p.importeCentavos)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {r.platillos.length > 10 && (
                    <button onClick={() => setTodosPlatillos((v) => !v)} className="mt-2 text-sm font-semibold text-orange-700 underline">
                      {todosPlatillos ? "Ver sólo los 10 primeros" : `Ver los ${r.platillos.length}`}
                    </button>
                  )}
                </>
              )}
            </Tarjeta>

            <div className="space-y-3">
              <Tarjeta titulo="Por mesero">
                {r.meseros.length === 0 ? (
                  <p className="text-sm text-stone-500">Sin comandas.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-stone-500">
                        <th className="pb-1 font-semibold">Mesero</th>
                        <th className="pb-1 text-right font-semibold">Comandas</th>
                        <th className="pb-1 text-right font-semibold">Importe</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {r.meseros.map((m) => (
                        <tr key={m.mesero}>
                          <td className="py-1.5 pr-2">
                            {m.mesero}
                            <span className="block text-xs text-stone-500">{plural(m.cuentas, "cuenta")}</span>
                          </td>
                          <td className="py-1.5 text-right tabular-nums">{m.comandas}</td>
                          <td className="py-1.5 pl-2 text-right tabular-nums">{pesos(m.importeCentavos)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <p className="mt-1 text-xs text-stone-500">Lo que pidió cada quien, antes de descuentos.</p>
              </Tarjeta>

              {r.pocoInventario.length > 0 && (
                <Tarjeta titulo="Se está acabando">
                  <ul className="divide-y divide-stone-100 text-sm">
                    {r.pocoInventario.map((i) => (
                      <li key={i.id} className="flex justify-between gap-3 py-1.5">
                        <span>{i.nombre}</span>
                        <span className="tabular-nums text-red-700">
                          {redondear(i.stock)} {i.unidad} <span className="text-stone-500">(mín. {redondear(i.minimo)})</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-stone-500">Lo que hay ahora, según el inventario.</p>
                </Tarjeta>
              )}
            </div>
          </div>

          <Tarjeta titulo="Cortes de caja" etiqueta="Cortes de caja">
            {r.turnos.length === 0 ? (
              <p className="text-sm text-stone-500">No hubo turnos de caja en estas fechas.</p>
            ) : (
              <ul className="divide-y divide-stone-100">
                {r.turnos.map((t) => (
                  <li key={t.id}>
                    <button onClick={() => setTurno(t)} className="flex w-full items-center gap-3 py-2.5 text-left active:bg-stone-50">
                      <span className="flex-1">
                        <span className="block font-semibold">
                          {tituloTurno(t)} · {momento(t.abiertoEn)}
                        </span>
                        <span className="block text-xs text-stone-500">
                          {t.cerradoEn ? `Cerró ${t.cerradoPor} · ${momento(t.cerradoEn)}` : `Abierto por ${t.abiertoPor} · en curso`} · {plural(t.cuentas, "cuenta")}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block font-semibold tabular-nums">{pesos(t.ventasCentavos)}</span>
                        <Diferencia d={t.diferenciaCentavos} />
                      </span>
                      <span aria-hidden="true" className="text-stone-400">
                        ›
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Tarjeta>

          <Tarjeta titulo="Reporte en PDF">
            <p className="mb-3 text-sm text-stone-600">
              De {textoPeriodo(r.desde, r.hasta)}: cifras, cómo pagaron, cortes de caja, ventas por día y por hora, todos los platillos, meseros,
              descuentos, cancelaciones, entradas y salidas de efectivo
              {diasDelPeriodo(r.desde, r.hasta) <= 7 ? " y cada cuenta cobrada" : ""}. Se puede imprimir o mandar por WhatsApp.
            </p>
            <a href={`/api/reportes/pdf?${q}`} download className={`${claseBotonPrincipal} inline-flex items-center`}>
              ⬇ Descargar PDF
            </a>
          </Tarjeta>
        </div>
      )}

      {turno && <DetalleTurno turno={turno} onCerrar={() => setTurno(null)} avisar={avisar} onSinSesion={onSinSesion} />}
    </div>
  );
}

function Renglon({ izq, der }: { izq: string; der: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt>{izq}</dt>
      <dd className="tabular-nums">{der}</dd>
    </div>
  );
}

function Diferencia({ d }: { d: number | null }) {
  if (d == null) return <span className="block text-xs text-stone-500">sin corte</span>;
  if (d === 0) return <span className="block text-xs font-semibold text-green-700">cuadró</span>;
  return <span className="block text-xs font-semibold text-red-700">{`${d > 0 ? "sobró" : "faltó"} ${pesos(Math.abs(d))}`}</span>;
}

const redondear = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** El corte completo de un turno, como el ticket; se puede reimprimir. */
function DetalleTurno({
  turno,
  onCerrar,
  avisar,
  onSinSesion,
}: {
  turno: TurnoListado;
  onCerrar: () => void;
  avisar: (t: string, error?: boolean) => void;
  onSinSesion: () => void;
}) {
  const [corte, setCorte] = useState<ResumenTurno | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imprimiendo, setImprimiendo] = useState(false);

  useEffect(() => {
    fetch(`/api/reportes?turno=${turno.id}`, { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401) return onSinSesion();
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return setError(j.error ?? `Error ${r.status}`);
        setCorte(j.corte);
      })
      .catch(() => setError("Sin conexión con el servidor"));
  }, [turno.id, onSinSesion]);

  const reimprimir = async () => {
    setImprimiendo(true);
    try {
      const r = await fetch("/api/caja", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "corte.reimprimir", turnoId: turno.id }),
        signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) avisar("Corte enviado a la impresora");
      else avisar(j.error ?? `Error ${r.status}`, true);
    } catch {
      avisar("Sin conexión con el servidor", true);
    } finally {
      setImprimiendo(false);
    }
  };

  return (
    <Hoja
      titulo={tituloTurno(turno)}
      onCerrar={onCerrar}
      ancha
      pie={
        turno.cerradoEn && (
          <>
            <a
              href={`/api/caja/cierre?turno=${turno.id}`}
              download
              className={`${claseBotonPrincipal} flex flex-1 items-center justify-center whitespace-nowrap`}
            >
              Descargar PDF
            </a>
            <button onClick={() => void reimprimir()} disabled={imprimiendo} className={`${claseBotonSecundario} flex-1 whitespace-nowrap`}>
              Reimprimir corte
            </button>
          </>
        )
      }
    >
      <p className="text-sm text-stone-600">
        Abrió {turno.abiertoPor} · {momento(turno.abiertoEn)}
        <br />
        {turno.cerradoEn ? `Cerró ${turno.cerradoPor} · ${momento(turno.cerradoEn)}` : "Sigue abierto: los números todavía cambian."}
      </p>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {!corte ? !error && <p className="text-stone-500">Cargando…</p> : <ResumenVista r={corte} />}
    </Hoja>
  );
}
