"use client";

import { useState } from "react";
import { NOMBRE_METODO, porPersona, tituloTurno, type ResumenTurno } from "@/lib/caja-tipos";
import { pesos } from "../mesero/almacen";
import { aCentavos, BotonConfirmar, Campo, claseInput } from "../admin/ui";
import type { HacerCaja } from "./app-caja";

function Fila({ izq, der, fuerte = false, clase = "" }: { izq: string; der: string; fuerte?: boolean; clase?: string }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1 ${fuerte ? "font-bold" : ""} ${clase}`}>
      <dt>{izq}</dt>
      <dd className="tabular-nums">{der}</dd>
    </div>
  );
}

function Bloque({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl bg-superficie p-4 shadow-sm ring-1 ring-stone-200" aria-label={titulo}>
      <h3 className="mb-1 text-sm font-bold tracking-wide text-stone-500 uppercase">{titulo}</h3>
      <dl className="divide-y divide-stone-100">{children}</dl>
    </section>
  );
}

/** Resumen de un turno: lo mismo que sale en el ticket de corte. */
export function ResumenVista({ r }: { r: ResumenTurno }) {
  const efectivo = r.porMetodo.find((m) => m.metodo === "efectivo")!;
  const d = r.diferenciaCentavos;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Bloque titulo="Ventas">
        {r.porMetodo.map((m) => (
          <Fila key={m.metodo} izq={`${NOMBRE_METODO[m.metodo]} (${m.pagos})`} der={pesos(m.montoCentavos)} />
        ))}
        <Fila izq="Total ventas" der={pesos(r.ventasCentavos)} fuerte />
        <Fila izq="Cuentas cobradas" der={String(r.cuentasCobradas)} />
        {r.cuentasCobradas > 0 && <Fila izq="Ticket promedio" der={pesos(Math.round(r.ventasCentavos / r.cuentasCobradas))} />}
        {!!r.personas?.personas && (
          <>
            <Fila izq="Personas" der={String(r.personas.personas)} />
            <Fila izq="Gasto por persona" der={pesos(porPersona(r.personas)!)} />
          </>
        )}
      </Bloque>

      <Bloque titulo="Propinas">
        {r.porMetodo.map((m) => (
          <Fila key={m.metodo} izq={NOMBRE_METODO[m.metodo]} der={pesos(m.propinaCentavos)} />
        ))}
        <Fila izq="A repartir (fondo común)" der={pesos(r.propinasCentavos)} fuerte />
      </Bloque>

      <Bloque titulo="Efectivo en caja">
        <Fila izq="Fondo inicial" der={pesos(r.turno.fondoCentavos)} />
        <Fila izq="Ventas en efectivo" der={pesos(efectivo.montoCentavos)} />
        <Fila izq="Propinas en efectivo" der={pesos(efectivo.propinaCentavos)} />
        <Fila izq="Propinas pagadas" der={`−${pesos(r.propinasCentavos)}`} />
        {r.entradasCentavos > 0 && <Fila izq="Entradas de efectivo" der={pesos(r.entradasCentavos)} />}
        {r.salidasCentavos > 0 && <Fila izq="Salidas de efectivo" der={`−${pesos(r.salidasCentavos)}`} />}
        <Fila izq="Debe haber" der={pesos(r.efectivoEsperadoCentavos)} fuerte clase="text-lg brillo-turquesa" />
        {r.turno.efectivoContadoCentavos != null && d != null && (
          <>
            <Fila izq="Contado" der={pesos(r.turno.efectivoContadoCentavos)} fuerte />
            <Fila
              izq={d === 0 ? "Cuadra" : d > 0 ? "Sobra" : "Falta"}
              der={pesos(Math.abs(d))}
              fuerte
              clase={d === 0 ? "text-green-700" : "text-red-700"}
            />
          </>
        )}
      </Bloque>

      {r.descuentos.cuentas > 0 && (
        <Bloque titulo="Descuentos y cortesías">
          <Fila izq="Descuentos" der={pesos(r.descuentos.descuentoCentavos)} />
          <Fila izq="Cortesías" der={pesos(r.descuentos.cortesiaCentavos)} />
          <Fila izq={`Total (${r.descuentos.cuentas} cuenta${r.descuentos.cuentas === 1 ? "" : "s"})`} der={pesos(r.descuentos.descuentoCentavos + r.descuentos.cortesiaCentavos)} fuerte />
          {r.descuentos.porMotivo.map((m) => (
            <Fila key={m.motivo} izq={`${m.motivo} (${m.veces})`} der={pesos(m.montoCentavos)} clase="text-sm text-stone-600" />
          ))}
        </Bloque>
      )}

      {r.movimientos.length > 0 && (
        <Bloque titulo="Entradas y salidas">
          {r.movimientos.map((m) => (
            <Fila key={m.id} izq={`${m.motivo} · ${m.empleado}`} der={`${m.tipo === "salida" ? "−" : "+"}${pesos(m.montoCentavos)}`} />
          ))}
        </Bloque>
      )}

      <Bloque titulo="Otros">
        <Fila izq={`Cancelaciones (${r.cancelaciones.cantidad})`} der={pesos(r.cancelaciones.montoCentavos)} />
        <Fila izq={`Pagos anulados (${r.anulados.cantidad})`} der={pesos(r.anulados.montoCentavos)} />
        {r.turno.notas && <Fila izq="Notas" der={r.turno.notas} />}
      </Bloque>
    </div>
  );
}

/** Pestaña "Corte": resumen en vivo del turno y, al final, contar el efectivo y cerrar. */
export function Corte({ resumen: r, hacer, avisar }: { resumen: ResumenTurno; hacer: HacerCaja; avisar: (t: string, e?: boolean) => void }) {
  const [contadoTxt, setContadoTxt] = useState("");
  const [notas, setNotas] = useState("");
  const [personas, setPersonas] = useState("");
  const n = Number(personas);
  const porPersona = Number.isInteger(n) && n > 0 ? Math.floor(r.propinasCentavos / n / 100) * 100 : null;
  const [enviando, setEnviando] = useState(false);
  const contado = aCentavos(contadoTxt);
  const diferencia = contado == null ? null : contado - r.efectivoEsperadoCentavos;

  const cerrar = async () => {
    if (contado == null || enviando) return;
    setEnviando(true);
    const res = await hacer({ accion: "turno.cerrar", efectivoContadoCentavos: contado, notas: notas.trim() || undefined });
    setEnviando(false);
    if (res.ok) {
      avisar("Corte hecho; se está imprimiendo. Aquí puedes descargar el reporte en PDF");
      // La pantalla cambia a "sin turno": llevar la vista al último corte, donde está el botón del PDF.
      setTimeout(() => document.querySelector('[aria-label="Último corte"]')?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    } else avisar(res.error, true);
  };

  return (
    <div className="mt-4 space-y-4">
      <ResumenVista r={r} />

      <section className="rounded-2xl bg-superficie p-5 shadow-sm ring-1 ring-stone-200" aria-label="Hacer corte">
        <h2 className="text-xl font-bold">
          Hacer corte <span className="font-normal text-stone-600">· {tituloTurno(r.turno)}</span>
        </h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-stone-700">
          <li>
            Paga las propinas del cajón: <strong>{pesos(r.propinasCentavos)}</strong> para repartir entre todos los del turno.
          </li>
          <li>Cuenta el efectivo que queda (con el fondo) y cierra el turno.</li>
        </ol>
        {r.propinasCentavos > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor="personas" className="text-stone-700">
              Repartir entre
            </label>
            <input
              id="personas"
              inputMode="numeric"
              value={personas}
              onChange={(e) => setPersonas(e.target.value.replace(/\D/g, "").slice(0, 2))}
              placeholder="0"
              className="h-11 w-16 rounded-lg border border-stone-300 bg-superficie px-2 text-center text-base"
            />
            <span className="text-stone-700">personas</span>
            {porPersona != null && (
              <span className="font-semibold">
                = {pesos(porPersona)} c/u
                {r.propinasCentavos - porPersona * n > 0 && (
                  <span className="font-normal text-stone-500"> (sobran {pesos(r.propinasCentavos - porPersona * n)})</span>
                )}
              </span>
            )}
          </div>
        )}
        {r.abiertas && r.abiertas.cuentas > 0 && (
          <p className="mt-3 rounded-xl bg-amber-100 px-3 py-2 text-sm font-medium text-amber-900">
            Ojo: hay {r.abiertas.cuentas} cuenta{r.abiertas.cuentas === 1 ? "" : "s"} abierta{r.abiertas.cuentas === 1 ? "" : "s"} sin cobrar (
            {pesos(r.abiertas.pendienteCentavos)}). Se pueden cobrar en el siguiente turno.
          </p>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Campo etiqueta="Efectivo contado (ya pagadas las propinas)">
            <input inputMode="decimal" value={contadoTxt} onChange={(e) => setContadoTxt(e.target.value)} placeholder="$0" className={claseInput} />
          </Campo>
          <Campo etiqueta="Notas (opcional)">
            <input value={notas} maxLength={500} onChange={(e) => setNotas(e.target.value)} placeholder="Se pagó el gas, faltó cambio…" className={claseInput} />
          </Campo>
        </div>
        {diferencia != null && (
          <p
            role="status"
            className={`mt-3 rounded-xl px-4 py-3 text-lg font-bold ${diferencia === 0 ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}
          >
            {diferencia === 0 ? "Cuadra exacto" : `${diferencia > 0 ? "Sobran" : "Faltan"} ${pesos(Math.abs(diferencia))}`}
            <span className="block text-sm font-normal">Debe haber {pesos(r.efectivoEsperadoCentavos)}.</span>
          </p>
        )}
        <div className="mt-4">
          {contado == null ? (
            <p className="text-sm text-stone-500">Escribe el efectivo contado para cerrar el turno.</p>
          ) : (
            <BotonConfirmar texto="Cerrar turno" pregunta="Se cierra el turno y se imprime el corte. ¿Seguro?" onConfirmar={() => void cerrar()} peligro={false} />
          )}
        </div>
      </section>
    </div>
  );
}
