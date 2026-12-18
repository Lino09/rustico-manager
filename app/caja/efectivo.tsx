"use client";

import { useState } from "react";
import { MOTIVOS_MOVIMIENTO, type MovimientoCaja, type ResumenTurno } from "@/lib/caja-tipos";
import { nuevoUuid, pesos } from "../mesero/almacen";
import { aCentavos, BotonConfirmar, Campo, claseBotonPrincipal, claseBotonSecundario, claseInput } from "../admin/ui";
import type { HacerCaja } from "./app-caja";

const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });
type Tipo = MovimientoCaja["tipo"];

/** Pestaña "Efectivo": cuánto debe haber en el cajón, sacar o meter dinero, y lo que ya se movió. */
export function Efectivo({ resumen: r, hacer, avisar }: { resumen: ResumenTurno; hacer: HacerCaja; avisar: (t: string, e?: boolean) => void }) {
  const [abierto, setAbierto] = useState<Tipo | null>(null);
  // A medio turno las propinas siguen en el cajón: se pagan hasta el corte.
  const ahora = r.efectivoEsperadoCentavos + r.propinasCentavos;

  return (
    <div className="mt-4 space-y-4">
      <section className="rounded-2xl bg-superficie p-5 shadow-sm ring-1 ring-stone-200" aria-label="Efectivo en el cajón">
        <p className="text-stone-600">En el cajón debe haber ahora</p>
        <p className="text-4xl font-bold tabular-nums">{pesos(ahora)}</p>
        {r.propinasCentavos > 0 && <p className="mt-1 text-sm text-stone-500">Incluye {pesos(r.propinasCentavos)} de propinas, que se reparten en el corte.</p>}
        {abierto ? (
          <FormMovimiento
            key={abierto}
            tipo={abierto}
            hacer={hacer}
            onCerrar={() => setAbierto(null)}
            onHecho={(texto) => {
              setAbierto(null);
              avisar(texto);
            }}
          />
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            <button onClick={() => setAbierto("salida")} className={`${claseBotonPrincipal} flex-1`}>
              Sacar dinero
            </button>
            <button onClick={() => setAbierto("entrada")} className={`${claseBotonSecundario} flex-1`}>
              Meter dinero
            </button>
          </div>
        )}
      </section>

      <section className="rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200" aria-label="Movimientos de efectivo">
        <h2 className="px-4 pt-4 text-sm font-bold tracking-wide text-stone-500 uppercase">Entradas y salidas del turno</h2>
        {r.movimientos.length === 0 ? (
          <p className="px-4 py-4 text-stone-500">Todavía no se saca ni se mete dinero en este turno.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {r.movimientos.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                <span className="w-12 shrink-0 text-sm tabular-nums text-stone-500">{hora(m.creadoEn)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{m.motivo}</span>
                  <span className="block text-sm text-stone-500">
                    {m.tipo === "salida" ? "Salida" : "Entrada"} · {m.empleado}
                    {m.deCompra && " · compra de inventario"}
                  </span>
                </span>
                <span className={`font-bold tabular-nums ${m.tipo === "salida" ? "text-red-700" : "text-green-700"}`}>
                  {m.tipo === "salida" ? "−" : "+"}
                  {pesos(m.montoCentavos)}
                </span>
                <span className="w-full sm:w-auto">
                  <BotonConfirmar
                    texto="Anular"
                    pregunta={m.deCompra ? "Deja de contar en el corte (la compra sigue en inventario). ¿Anular?" : "Deja de contar en el corte. ¿Anular?"}
                    onConfirmar={async () => {
                      const res = await hacer({ accion: "efectivo.anular", movimientoId: m.id });
                      if (res.ok) avisar("Movimiento anulado");
                      else avisar(res.error, true);
                    }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function FormMovimiento({ tipo, hacer, onCerrar, onHecho }: { tipo: Tipo; hacer: HacerCaja; onCerrar: () => void; onHecho: (texto: string) => void }) {
  // Un id por movimiento: si se corta la red y se reintenta, no se registra dos veces.
  const [envioId] = useState(nuevoUuid);
  const [montoTxt, setMontoTxt] = useState("");
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const monto = aCentavos(montoTxt);
  const valido = monto != null && monto > 0 && motivo.trim().length >= 3;

  return (
    <form
      className="mt-4 space-y-3 rounded-xl bg-stone-50 p-4 ring-1 ring-stone-200"
      aria-label={tipo === "salida" ? "Sacar dinero" : "Meter dinero"}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valido || monto == null || enviando) return;
        setEnviando(true);
        setError(null);
        const r = await hacer({ accion: "efectivo.registrar", envioId, tipo, montoCentavos: monto, motivo: motivo.trim() });
        setEnviando(false);
        if (r.ok) onHecho(`${tipo === "salida" ? "Salida" : "Entrada"} de ${pesos(monto)} registrada`);
        else setError(r.error);
      }}
    >
      <h3 className="text-lg font-bold">{tipo === "salida" ? "Sacar dinero del cajón" : "Meter dinero al cajón"}</h3>
      <Campo etiqueta="¿Cuánto?">
        <input autoFocus inputMode="decimal" value={montoTxt} onChange={(e) => setMontoTxt(e.target.value)} placeholder="$0" className={claseInput} />
      </Campo>
      <div>
        <div className="mb-2 flex flex-wrap gap-2">
          {MOTIVOS_MOVIMIENTO[tipo].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMotivo(m)}
              aria-pressed={motivo === m}
              className={`min-h-10 rounded-full px-3 text-sm ring-1 ${motivo === m ? "bg-stone-900 text-stone-50 ring-stone-900" : "bg-superficie ring-stone-300"}`}
            >
              {m}
            </button>
          ))}
        </div>
        <input
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          maxLength={200}
          placeholder={tipo === "salida" ? "¿Para qué? (proveedor, gas…)" : "¿De dónde viene?"}
          aria-label="Motivo"
          className={claseInput}
        />
      </div>
      {tipo === "salida" && (
        <p className="text-sm text-stone-500">Si es una compra de insumos, mejor regístrala en Admin → Inventario marcando “se pagó del cajón”: así también sube el inventario.</p>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={onCerrar} className={claseBotonSecundario}>
          Cancelar
        </button>
        <button disabled={!valido || enviando} className={`${claseBotonPrincipal} flex-1`}>
          {enviando ? "Guardando…" : tipo === "salida" ? `Sacar ${pesos(monto ?? 0)}` : `Meter ${pesos(monto ?? 0)}`}
        </button>
      </div>
    </form>
  );
}
