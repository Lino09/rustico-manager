"use client";

import { useState } from "react";
import type { Cuenta } from "@/lib/cuentas";
import { calcularDescuentos, MOTIVOS_DESCUENTO, type Descuento, type FilaDescuento, type TipoDescuento } from "@/lib/descuentos-calculo";
import { aCentavos } from "../admin/ui";
import { nuevoUuid, pesos, type Empleado } from "./almacen";
import { Autoriza, autorizacionLista, SUPERVISORES, type Autorizacion } from "./autoriza";
import { useEscape } from "@/lib/use-escape";

/** Manda el descuento (cada pantalla a su API). null si salió bien. */
export type EnviarDescuento = (cuerpo: Record<string, unknown>) => Promise<{ error: string; autorizacion?: boolean } | null>;

const PORCENTAJES = [10, 15, 20, 50, 100];
const NOMBRE_TIPO: Record<TipoDescuento, string> = { porcentaje: "Porcentaje", monto: "Monto", cortesia: "Cortesía" };

/** Los descuentos de una cuenta, con quién los pidió y autorizó. Quitar pide confirmación. */
export function ListaDescuentos({ descuentos, onQuitar }: { descuentos: Descuento[]; onQuitar?: (d: Descuento) => void }) {
  const [confirmando, setConfirmando] = useState<number | null>(null);
  if (!descuentos.length) return null;
  return (
    <ul className="space-y-1" aria-label="Descuentos">
      {descuentos.map((d) => (
        <li key={d.id} className="flex flex-wrap items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm">
          <span className="flex-1">
            <span className="font-semibold text-amber-900">{d.descripcion}</span>
            <span className="block text-stone-600">
              {d.motivo} · {d.autorizo === d.empleado ? d.empleado : `pidió ${d.empleado}, autorizó ${d.autorizo}`}
            </span>
          </span>
          <span className="font-semibold tabular-nums text-amber-900">−{pesos(d.montoCentavos)}</span>
          {onQuitar && confirmando !== d.id && (
            <button type="button" onClick={() => setConfirmando(d.id)} className="-my-2 min-h-11 rounded-lg px-3 text-sm font-semibold text-red-700 active:bg-red-50" aria-label={`Quitar ${d.descripcion}`}>
              Quitar
            </button>
          )}
          {onQuitar && confirmando === d.id && (
            <span className="flex w-full items-center justify-end gap-2 pt-1">
              <span className="flex-1 text-sm text-stone-700">¿Quitar este descuento?</span>
              <button type="button" onClick={() => setConfirmando(null)} className="min-h-11 rounded-lg px-4 text-sm font-semibold ring-1 ring-stone-300">
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmando(null);
                  onQuitar(d);
                }}
                className="min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white"
              >
                Sí, quitar
              </button>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Dar un descuento a la cuenta: porcentaje, monto fijo o un platillo de cortesía. Un mesero necesita PIN. */
export function DialogoDescuento({
  cuenta: cu,
  yo,
  enviar,
  onCerrar,
  onHecho,
}: {
  cuenta: Cuenta;
  yo: Empleado;
  enviar: EnviarDescuento;
  onCerrar: () => void;
  onHecho: (texto: string) => void;
}) {
  useEscape(onCerrar);
  // Mismo envioId en cada reintento: el servidor no lo da dos veces.
  const [envioId] = useState(nuevoUuid);
  const yaHayPorcentaje = cu.descuentos.some((d) => d.tipo === "porcentaje");
  const [tipo, setTipo] = useState<TipoDescuento>(yaHayPorcentaje ? "monto" : "porcentaje");
  const [pctTxt, setPctTxt] = useState("10");
  const [montoTxt, setMontoTxt] = useState("");
  const [lineaId, setLineaId] = useState<number | null>(null);
  const [cantidad, setCantidad] = useState(1);
  const [motivo, setMotivo] = useState("");
  const necesitaPermiso = !SUPERVISORES.includes(yo.rol);
  const [autoriza, setAutoriza] = useState<Autorizacion>({ empleadoId: null, pin: "" });
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // Platillos que todavía se pueden dar de cortesía (sin lo cancelado ni lo que ya es cortesía).
  const lineas = cu.comandas.filter((c) => c.estado !== "cancelada").flatMap((c) => c.lineas);
  const gratis = (id: number) => cu.descuentos.filter((d) => d.tipo === "cortesia" && d.lineaId === id).reduce((s, d) => s + (d.cantidad ?? 0), 0);
  const elegibles = lineas.map((l) => ({ l, libres: l.cantidad - l.cancelada - gratis(l.id) })).filter((x) => x.libres > 0);
  const elegida = elegibles.find((x) => x.l.id === lineaId) ?? null;

  const pct = /^\d{1,3}$/.test(pctTxt.trim()) ? Number(pctTxt) : null;
  const monto = aCentavos(montoTxt);
  const problema =
    tipo === "porcentaje"
      ? yaHayPorcentaje
        ? "Ya tiene un porcentaje; quítalo en caja para dar otro"
        : pct == null || pct < 1 || pct > 100
          ? "El porcentaje va de 1 a 100"
          : null
      : tipo === "monto"
        ? monto == null || monto <= 0
          ? "Escribe cuánto descontar"
          : monto > cu.pendienteCentavos
            ? `Sólo faltan ${pesos(cu.pendienteCentavos)}`
            : null
        : !elegida
          ? "Elige el platillo"
          : null;

  // Vista previa con el mismo cálculo que el servidor.
  let descuenta = 0;
  if (!problema) {
    const nueva: FilaDescuento = {
      id: -1,
      cuentaId: cu.id,
      tipo,
      porcentaje: tipo === "porcentaje" ? pct : null,
      montoFijoCentavos: tipo === "monto" ? monto : null,
      lineaId: tipo === "cortesia" ? lineaId : null,
      cantidad: tipo === "cortesia" ? cantidad : null,
      motivo: "",
      empleado: "",
      autorizo: "",
      creadoEn: "",
    };
    descuenta = calcularDescuentos(cu.totalCentavos, [...cu.descuentos, nueva], lineas).descuentoCentavos - cu.descuentoCentavos;
  }
  const quedaria = cu.pendienteCentavos - descuenta;
  const valido = !problema && descuenta > 0 && motivo.trim().length >= 3 && (!necesitaPermiso || autorizacionLista(autoriza));

  async function confirmar() {
    if (!valido || enviando) return;
    setEnviando(true);
    setError(null);
    const e = await enviar({
      accion: "descuento.dar",
      envioId,
      cuentaId: cu.id,
      tipo,
      ...(tipo === "porcentaje" ? { porcentaje: pct } : tipo === "monto" ? { montoCentavos: monto } : { lineaId, cantidad }),
      motivo: motivo.trim(),
      ...(necesitaPermiso ? { autoriza } : {}),
    });
    setEnviando(false);
    if (!e) return onHecho(`Descuento de ${pesos(descuenta)} aplicado. Queda por pagar ${pesos(quedaria)}.`);
    setError(e.error);
    if (e.autorizacion) setAutoriza({ ...autoriza, pin: "" });
  }

  const chip = (activo: boolean) => `min-h-10 rounded-full px-3 text-sm ring-1 ${activo ? "bg-stone-900 text-stone-50 ring-stone-900" : "bg-superficie ring-stone-300"}`;
  const claseCampo = "w-full rounded-xl border border-stone-300 px-3 py-3 text-base focus:border-orange-500 focus:outline-none";

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 sm:items-center sm:justify-center" onClick={onCerrar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Descuento o cortesía"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full space-y-4 overflow-y-auto rounded-t-3xl bg-superficie p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:max-w-lg sm:rounded-3xl"
      >
        <div>
          <h2 className="text-xl font-bold">Descuento o cortesía</h2>
          <p className="text-sm text-stone-500">
            {cu.mesa}
            {cu.nombre ? ` · ${cu.nombre}` : ""} · falta por pagar {pesos(cu.pendienteCentavos)}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Tipo de descuento">
          {(["porcentaje", "monto", "cortesia"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTipo(t)}
              aria-pressed={tipo === t}
              className={`rounded-xl py-3 font-semibold ${tipo === t ? "bg-stone-900 text-stone-50" : "bg-superficie ring-1 ring-stone-300 active:bg-stone-100"}`}
            >
              {NOMBRE_TIPO[t]}
            </button>
          ))}
        </div>

        {tipo === "porcentaje" && (
          <div>
            <div className="mb-2 flex flex-wrap gap-2">
              {PORCENTAJES.map((p) => (
                <button key={p} type="button" onClick={() => setPctTxt(String(p))} aria-pressed={pctTxt === String(p)} className={chip(pctTxt === String(p))}>
                  {p} %
                </button>
              ))}
            </div>
            <input
              inputMode="numeric"
              value={pctTxt}
              onChange={(e) => setPctTxt(e.target.value.replace(/\D/g, "").slice(0, 3))}
              aria-label="Porcentaje de descuento"
              placeholder="Otro %"
              className={claseCampo}
            />
            <p className="mt-1 text-sm text-stone-500">Sobre toda la cuenta; si piden otra ronda, también la cubre.</p>
          </div>
        )}

        {tipo === "monto" && (
          <input inputMode="decimal" value={montoTxt} onChange={(e) => setMontoTxt(e.target.value)} aria-label="Monto a descontar" placeholder="$0" className={claseCampo} />
        )}

        {tipo === "cortesia" &&
          (elegibles.length === 0 ? (
            <p className="text-sm text-stone-500">No hay platillos que se puedan dar de cortesía.</p>
          ) : (
            <div className="space-y-2">
              <ul className="max-h-60 space-y-1 overflow-y-auto" aria-label="Platillo de cortesía">
                {elegibles.map(({ l, libres }) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setLineaId(l.id);
                        setCantidad(1);
                      }}
                      aria-pressed={lineaId === l.id}
                      className={`flex w-full items-baseline gap-2 rounded-xl px-3 py-2 text-left ring-1 ${lineaId === l.id ? "bg-stone-900 text-stone-50 ring-stone-900" : "ring-stone-200"}`}
                    >
                      <span className="flex-1">
                        {libres} × {l.nombre}
                        {l.opciones.length > 0 && <span className="block text-sm opacity-75">{l.opciones.map((o) => o.nombre).join(" · ")}</span>}
                      </span>
                      <span className="tabular-nums">{pesos(l.precioUnitarioCentavos)} c/u</span>
                    </button>
                  </li>
                ))}
              </ul>
              {elegida && elegida.libres > 1 && (
                <div className="flex items-center gap-3">
                  <span className="flex-1 font-semibold">¿Cuántos?</span>
                  <button type="button" onClick={() => setCantidad((n) => Math.max(1, n - 1))} className="h-11 w-11 rounded-lg bg-stone-100 text-xl" aria-label="Menos">
                    −
                  </button>
                  <span className="w-14 text-center text-lg font-bold">
                    {cantidad} / {elegida.libres}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCantidad((n) => Math.min(elegida.libres, n + 1))}
                    className="h-11 w-11 rounded-lg bg-stone-100 text-xl"
                    aria-label="Más"
                  >
                    +
                  </button>
                </div>
              )}
            </div>
          ))}

        <div>
          <span className="mb-1 block font-semibold">Motivo</span>
          <div className="mb-2 flex flex-wrap gap-2">
            {MOTIVOS_DESCUENTO.map((m) => (
              <button key={m} type="button" onClick={() => setMotivo(m)} aria-pressed={motivo === m} className={chip(motivo === m)}>
                {m}
              </button>
            ))}
          </div>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} placeholder="U otro motivo…" aria-label="Motivo del descuento" className={claseCampo} />
        </div>

        {problema ? (
          <p className="text-sm text-stone-500">{problema}</p>
        ) : (
          <p role="status" className="flex items-baseline justify-between rounded-xl bg-amber-50 px-4 py-3">
            <span>
              Descuenta <strong>{pesos(descuenta)}</strong>
            </span>
            <span>
              Queda por pagar <strong className="text-lg tabular-nums">{pesos(quedaria)}</strong>
            </span>
          </p>
        )}

        {necesitaPermiso && <Autoriza valor={autoriza} onCambio={setAutoriza} texto="Autoriza caja o un administrador con su PIN:" />}

        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
            {error}
          </p>
        )}

        <div className="flex gap-2">
          <button type="button" onClick={onCerrar} className="flex-1 rounded-xl py-4 font-semibold ring-1 ring-stone-300">
            Cancelar
          </button>
          <button type="button" onClick={() => void confirmar()} disabled={!valido || enviando} className="flex-1 rounded-xl bg-stone-900 py-4 font-semibold text-stone-50 disabled:bg-stone-300">
            {enviando ? "Aplicando…" : "Dar descuento"}
          </button>
        </div>
      </div>
    </div>
  );
}
