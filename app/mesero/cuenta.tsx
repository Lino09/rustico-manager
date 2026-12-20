"use client";

import { useState } from "react";
import type { Comanda, LineaComanda } from "@/lib/comandas";
import type { Cuenta } from "@/lib/cuentas";
import { nuevoUuid, pesos, type Empleado, type Mesa } from "./almacen";
import { Autoriza, autorizacionLista, SUPERVISORES, type Autorizacion } from "./autoriza";
import { DialogoDescuento, ListaDescuentos } from "./descuento";
import { BotonesTraspaso, DialogoJuntar, DialogoMesa, DialogoPasar } from "./traspaso";
import { useEscape } from "@/lib/use-escape";

const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });

/** POST a /api/comandas/acciones. Devuelve null si salió bien, o el error. */
async function accionComanda(cuerpo: Record<string, unknown>): Promise<{ error: string; status: number; autorizacion?: boolean } | null> {
  try {
    const r = await fetch("/api/comandas/acciones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok) return null;
    const j = await r.json().catch(() => ({}));
    return { error: j.error ?? `Error ${r.status}`, status: r.status, autorizacion: j.autorizacion };
  } catch {
    return { error: "Sin conexión con el servidor; no se hizo", status: 0 };
  }
}

/** Acciones sobre una cuenta por /api/cuentas: descuentos (con el PIN de quien autoriza), pasar platillos… */
async function enviarACuentas(cuerpo: Record<string, unknown>): Promise<{ error: string; autorizacion?: boolean } | null> {
  try {
    const r = await fetch("/api/cuentas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok) return null;
    const j = await r.json().catch(() => ({}));
    return { error: j.error ?? `Error ${r.status}`, autorizacion: j.autorizacion };
  } catch {
    return { error: "Sin conexión con el servidor; no se hizo" };
  }
}

/** Sin bandera en la base: es una mesa como cualquier otra, nombrada así por el restaurante. */
export const esMesaParaLlevar = (m: Mesa) => m.nombre.trim().toLowerCase() === "para llevar";

function EstadoRonda({ c }: { c: Comanda }) {
  if (c.estado === "cancelada") return <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">Cancelada</span>;
  // "Lista" sólo si cocina la marcó; si no (o se dio por servida sola), sólo se sabe cuándo se mandó.
  if (c.listaEn && !c.listaAuto) return <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800">Lista ✓ {hora(c.listaEn)}</span>;
  return <span className="rounded-full bg-stone-200 px-2 py-0.5 text-xs font-bold text-stone-700">Enviada {hora(c.creadaEn)}</span>;
}

/** Mesa con cuenta(s) abierta(s): lo que llevan, agregar ronda, cuenta aparte, reimprimir, cancelar. */
export function VistaMesa({
  mesa,
  cuentas,
  todas,
  mesas,
  yo,
  onAgregar,
  onCuentaAparte,
  onVolver,
  onCambio,
  barra,
  cargando = false,
}: {
  mesa: Mesa;
  cuentas: Cuenta[];
  /** Todas las cuentas abiertas del restaurante (para pasar platillos o juntar). */
  todas: Cuenta[];
  mesas: Mesa[];
  yo: Empleado;
  /** null = mesa libre: cuenta nueva. */
  onAgregar: (cuenta: Cuenta | null) => void;
  onCuentaAparte: (nombre: string) => void;
  onVolver: () => void;
  /** Algo cambió en el servidor: recargar cuentas. */
  onCambio: () => void;
  barra: React.ReactNode;
  /** Todavía no llegan las cuentas del servidor. */
  cargando?: boolean;
}) {
  const esParaLlevar = esMesaParaLlevar(mesa);
  // Para llevar sin pedidos: la pregunta del nombre ya abierta (es lo primero que se hace).
  const [aparte, setAparte] = useState<string | null>(esParaLlevar && cuentas.length === 0 ? "" : null);
  const [cancelando, setCancelando] = useState<{ comanda: Comanda; linea: LineaComanda | null } | null>(null);
  const [descontando, setDescontando] = useState<Cuenta | null>(null);
  const [moviendo, setMoviendo] = useState<{ que: "pasar" | "mesa" | "juntar"; cuentaId: number } | null>(null);
  const cuentaMovida = moviendo ? todas.find((c) => c.id === moviendo.cuentaId) : undefined;
  const alMover = (texto: string) => {
    setMoviendo(null);
    setMensaje({ texto, error: false });
    onCambio();
  };
  const [mensaje, setMensaje] = useState<{ texto: string; error: boolean } | null>(null);
  const [ocupado, setOcupado] = useState<number | null>(null);

  const reimprimir = async (c: Comanda) => {
    setOcupado(c.id);
    const e = await accionComanda({ accion: "reimprimir", comandaId: c.id });
    setOcupado(null);
    setMensaje(e ? { texto: e.error, error: true } : { texto: `Reimprimiendo ronda ${c.ronda} en cocina`, error: false });
    if (!e) onCambio();
  };

  const imprimirCuenta = async (cu: Cuenta) => {
    setOcupado(-cu.id);
    let error: string | null = null;
    let enCaja = false;
    try {
      const r = await fetch("/api/cuentas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "imprimir", cuentaId: cu.id }),
        signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) error = j.error ?? `Error ${r.status}`;
      enCaja = j.enCaja === true;
    } catch {
      error = "Sin conexión con el servidor; no se imprimió";
    }
    setOcupado(null);
    setMensaje(error ? { texto: error, error: true } : { texto: `Imprimiendo la cuenta${cu.nombre ? ` de ${cu.nombre}` : ""} (${pesos(cu.pendienteCentavos)})${enCaja ? " en caja" : ""}`, error: false });
  };

  return (
    <main className="flex flex-1 flex-col">
      {barra}
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-stone-200 bg-stone-50/95 px-4 py-3 backdrop-blur">
        <button onClick={onVolver} className="-ml-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-2xl text-stone-600 active:bg-stone-200" aria-label="Volver a mesas">
          ←
        </button>
        <h1 className="flex-1 text-xl font-bold">{mesa.nombre}</h1>
      </header>

      {mensaje && (
        <p role={mensaje.error ? "alert" : "status"} className={`mx-4 mt-3 rounded-xl px-3 py-2 text-sm font-medium ${mensaje.error ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>
          {mensaje.texto}
        </p>
      )}

      <div className="space-y-5 p-4 pb-40">
        {cargando && (
          <div className="rounded-2xl bg-superficie p-4 text-center shadow-sm ring-1 ring-stone-200">
            <p className="text-stone-500">Cargando la cuenta…</p>
            {/* Para llevar no: el pedido va con el nombre, que se pide abajo. */}
            {!esParaLlevar && (
              <button onClick={() => onAgregar(null)} className="mt-2 text-sm text-stone-600 underline">
                Tomar pedido sin esperar
              </button>
            )}
          </div>
        )}
        {!cargando && cuentas.length === 0 && !esParaLlevar && (
          <button onClick={() => onAgregar(null)} className="w-full rounded-2xl bg-orange-700 px-4 py-4 text-lg font-semibold text-white active:bg-orange-800">
            Mesa libre · tomar pedido
          </button>
        )}
        {cuentas.map((cu) => (
          <section key={cu.id} aria-label={`Cuenta ${cu.nombre ?? mesa.nombre}`} className="rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
            <div className="flex items-baseline justify-between gap-2 border-b border-stone-100 px-4 py-3">
              <h2 className="text-lg font-bold">{cu.nombre ? `Cuenta de ${cu.nombre}` : cuentas.length > 1 ? "Cuenta de la mesa" : "Cuenta"}</h2>
              <span className="text-lg font-bold">{pesos(cu.aPagarCentavos)}</span>
            </div>
            {cu.descuentos.length > 0 && (
              <div className="border-b border-stone-100 px-4 py-2">
                <ListaDescuentos descuentos={cu.descuentos} />
              </div>
            )}
            {cu.pagadoCentavos > 0 && (
              <p className="border-b border-stone-100 bg-green-50 px-4 py-2 text-sm font-semibold text-green-800">
                Ya pagaron {pesos(cu.pagadoCentavos)} · falta {pesos(cu.pendienteCentavos)}
              </p>
            )}
            <ol className="divide-y divide-stone-100">
              {cu.comandas.map((c) => (
                <li key={c.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm text-stone-500">
                    <span className="font-semibold text-stone-800">Ronda {c.ronda}</span>
                    <span>
                      {hora(c.creadaEn)} · {c.mesero ?? "—"} · #{c.id}
                    </span>
                    <EstadoRonda c={c} />
                    {c.origenComandaId != null && <span className="text-xs text-stone-500">pasada de la comanda #{c.origenComandaId}</span>}
                  </div>
                  <ul className="mt-2 space-y-1">
                    {c.lineas.map((l) => {
                      const quedan = l.cantidad - l.cancelada;
                      return (
                        <li key={l.id} className="flex items-start gap-2">
                          <span className={`flex-1 ${quedan === 0 ? "text-stone-400 line-through" : ""}`}>
                            <span className="font-medium">
                              {quedan || l.cantidad} × {l.nombre}
                            </span>
                            {l.incluido && <span className="ml-2 rounded bg-green-100 px-1.5 py-0.5 text-xs font-semibold text-green-900">incluido</span>}
                            {l.opciones.length > 0 && <span className="block pl-5 text-sm font-semibold">{l.opciones.map((o) => o.nombre).join(" · ")}</span>}
                            {l.notas && <span className="block pl-5 text-sm text-orange-700">» {l.notas}</span>}
                            {l.cancelada > 0 && quedan > 0 && <span className="block pl-5 text-xs font-semibold text-red-700">{l.cancelada} cancelado(s)</span>}
                          </span>
                          {quedan > 0 && c.estado !== "cancelada" && (
                            <button
                              onClick={() => setCancelando({ comanda: c, linea: l })}
                              className="-my-1 min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold text-red-700 active:bg-red-50"
                              aria-label={`Cancelar ${l.nombre}`}
                            >
                              Cancelar
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {c.estado !== "cancelada" && (
                    <div className="mt-2 flex gap-2">
                      <button
                        onClick={() => void reimprimir(c)}
                        disabled={ocupado === c.id}
                        className="min-h-11 rounded-lg px-4 text-sm font-semibold text-stone-700 ring-1 ring-stone-300 active:bg-stone-100 disabled:opacity-50"
                      >
                        Reimprimir
                      </button>
                      <button
                        onClick={() => setCancelando({ comanda: c, linea: null })}
                        className="min-h-11 rounded-lg px-4 text-sm font-semibold text-red-700 ring-1 ring-red-200 active:bg-red-50"
                      >
                        Cancelar ronda
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
            <div className="border-t border-stone-100 px-4 py-3">
              <button
                onClick={() => void imprimirCuenta(cu)}
                disabled={ocupado === -cu.id || cu.totalCentavos === 0}
                className="w-full rounded-xl px-3 py-3 font-semibold text-stone-800 ring-1 ring-stone-300 active:bg-stone-100 disabled:opacity-50"
              >
                🧾 Imprimir cuenta{cu.nombre ? ` de ${cu.nombre}` : ""}
              </button>
              {cu.pendienteCentavos > 0 && (
                <button
                  onClick={() => setDescontando(cu)}
                  className="mt-2 min-h-11 w-full rounded-xl px-3 text-sm font-semibold text-stone-700 ring-1 ring-stone-300 active:bg-stone-100"
                >
                  Descuento o cortesía{cu.nombre ? ` a ${cu.nombre}` : ""}
                </button>
              )}
              <BotonesTraspaso
                onPasar={() => setMoviendo({ que: "pasar", cuentaId: cu.id })}
                onMesa={() => setMoviendo({ que: "mesa", cuentaId: cu.id })}
                onJuntar={() => setMoviendo({ que: "juntar", cuentaId: cu.id })}
              />
            </div>
            {cuentas.length > 1 && (
              <button
                onClick={() => onAgregar(cu)}
                className="w-full rounded-b-2xl border-t border-stone-100 bg-orange-50 px-4 py-4 text-left text-lg font-semibold text-orange-800 active:bg-orange-100"
              >
                + Agregar ronda{cu.nombre ? ` a ${cu.nombre}` : ""}
              </button>
            )}
          </section>
        ))}

        {aparte === null ? (
          <button onClick={() => setAparte("")} className="w-full rounded-2xl px-4 py-4 text-left font-semibold text-stone-700 border-2 border-dashed border-stone-300 active:bg-stone-100">
            {esParaLlevar ? (cuentas.length === 0 ? "+ Nuevo pedido para llevar" : "+ Otro pedido para llevar") : "+ Cuenta aparte en esta mesa"}
            <span className="block text-sm font-normal text-stone-500">
              {esParaLlevar ? "Para otro cliente que está esperando" : "Si alguien paga por separado"}
            </span>
          </button>
        ) : (
          <form
            className="rounded-2xl bg-superficie p-4 shadow-sm ring-1 ring-stone-200"
            onSubmit={(e) => {
              e.preventDefault();
              onCuentaAparte(aparte.trim());
            }}
          >
            <label className="block text-sm font-semibold text-stone-700">
              ¿A nombre de quién? <span className="font-normal text-stone-500">(opcional)</span>
              <input
                autoFocus
                value={aparte}
                maxLength={40}
                onChange={(e) => setAparte(e.target.value)}
                placeholder="Juan, señora de rojo…"
                className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-3 text-base focus:border-orange-500 focus:outline-none"
              />
            </label>
            {!aparte.trim() && (
              <p className="mt-1 text-xs text-stone-500">
                Sin nombre va con la hora del pedido (por ejemplo “21:05”).
              </p>
            )}
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => setAparte(null)} className="flex-1 rounded-xl py-3 font-semibold ring-1 ring-stone-300">
                Cancelar
              </button>
              <button className="flex-1 rounded-xl bg-orange-700 py-3 font-semibold text-white">
                Tomar pedido
              </button>
            </div>
          </form>
        )}
      </div>

      {cuentas.length === 1 && (
        <footer className="fixed inset-x-0 bottom-0 z-20 border-t border-stone-200 bg-superficie p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
          <button
            onClick={() => onAgregar(cuentas[0])}
            className="w-full rounded-2xl bg-orange-700 px-5 py-4 text-lg font-semibold text-white active:bg-orange-800"
          >
            + Agregar ronda{cuentas[0].nombre ? ` a ${cuentas[0].nombre}` : ""}
          </button>
        </footer>
      )}

      {moviendo && cuentaMovida && moviendo.que === "pasar" && (
        <DialogoPasar cuenta={cuentaMovida} todas={todas} enviar={enviarACuentas} onCerrar={() => setMoviendo(null)} onHecho={alMover} />
      )}
      {moviendo && cuentaMovida && moviendo.que === "mesa" && (
        <DialogoMesa cuenta={cuentaMovida} todas={todas} mesas={mesas} enviar={enviarACuentas} onCerrar={() => setMoviendo(null)} onHecho={alMover} />
      )}
      {moviendo && cuentaMovida && moviendo.que === "juntar" && (
        <DialogoJuntar cuenta={cuentaMovida} todas={todas} enviar={enviarACuentas} onCerrar={() => setMoviendo(null)} onHecho={alMover} />
      )}

      {descontando && (
        <DialogoDescuento
          // La cuenta como está ahora (pudo cambiar mientras el diálogo estaba abierto).
          cuenta={cuentas.find((c) => c.id === descontando.id) ?? descontando}
          yo={yo}
          enviar={enviarACuentas}
          onCerrar={() => setDescontando(null)}
          onHecho={(texto) => {
            setDescontando(null);
            setMensaje({ texto, error: false });
            onCambio();
          }}
        />
      )}

      {cancelando && (
        <DialogoCancelar
          comanda={cancelando.comanda}
          linea={cancelando.linea}
          yo={yo}
          onCerrar={() => setCancelando(null)}
          onHecho={(texto) => {
            setCancelando(null);
            setMensaje({ texto, error: false });
            onCambio();
          }}
        />
      )}
    </main>
  );
}

const MOTIVOS = ["El cliente cambió de opinión", "Error al tomar el pedido", "Se acabó", "Tardó demasiado"];

/** Cancelar una línea (o parte) o la ronda completa. Un mesero necesita el PIN de caja/admin. */
export function DialogoCancelar({
  comanda,
  linea,
  yo,
  onCerrar,
  onHecho,
}: {
  comanda: Comanda;
  linea: LineaComanda | null;
  yo: Empleado;
  onCerrar: () => void;
  onHecho: (texto: string) => void;
}) {
  useEscape(onCerrar);
  // Mismo envioId en cada reintento: el servidor no cancela dos veces.
  const [envioId] = useState(nuevoUuid);
  const quedan = linea ? linea.cantidad - linea.cancelada : 0;
  const [cantidad, setCantidad] = useState(1);
  const [motivo, setMotivo] = useState("");
  const necesitaPermiso = !SUPERVISORES.includes(yo.rol);
  const [autoriza, setAutoriza] = useState<Autorizacion>({ empleadoId: null, pin: "" });
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Si cocina no la marcó lista, no sabemos si ya se hizo: decide si los insumos regresan al inventario.
  const preguntarPreparada = !(comanda.listaEn && !comanda.listaAuto);
  const [preparada, setPreparada] = useState<boolean | null>(null);

  const valido =
    motivo.trim().length >= 3 && (!preguntarPreparada || preparada !== null) && (!necesitaPermiso || autorizacionLista(autoriza));
  const que = linea ? `${linea.cantidad > 1 ? `${cantidad} de ` : ""}${linea.nombre}` : `toda la ronda ${comanda.ronda}`;

  async function confirmar() {
    if (!valido || enviando) return;
    setEnviando(true);
    setError(null);
    const e = await accionComanda({
      accion: "cancelar",
      envioId,
      comandaId: comanda.id,
      ...(linea ? { lineaId: linea.id, cantidad } : {}),
      motivo: motivo.trim(),
      ...(preguntarPreparada && preparada !== null ? { preparada } : {}),
      ...(necesitaPermiso ? { autoriza } : {}),
    });
    setEnviando(false);
    if (!e) return onHecho(`Cancelado: ${que}. Se avisó a cocina.`);
    setError(e.error);
    if (e.autorizacion) setAutoriza({ ...autoriza, pin: "" });
  }

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end bg-black/40" onClick={onCerrar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Cancelar"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] space-y-4 overflow-y-auto rounded-t-3xl bg-superficie p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]"
      >
        <div>
          <h2 className="text-xl font-bold text-red-700">Cancelar {linea ? linea.nombre : `ronda ${comanda.ronda}`}</h2>
          <p className="text-sm text-stone-500">
            {comanda.mesa}
            {comanda.cuenta ? ` · ${comanda.cuenta}` : ""} · comanda #{comanda.id}. Se imprime un aviso en cocina.
          </p>
        </div>

        {linea && quedan > 1 && (
          <div className="flex items-center gap-3">
            <span className="flex-1 font-semibold">¿Cuántos?</span>
            <button onClick={() => setCantidad((n) => Math.max(1, n - 1))} className="h-11 w-11 rounded-lg bg-stone-100 text-xl" aria-label="Menos">
              −
            </button>
            <span className="w-14 text-center text-lg font-bold">
              {cantidad} / {quedan}
            </span>
            <button onClick={() => setCantidad((n) => Math.min(quedan, n + 1))} className="h-11 w-11 rounded-lg bg-stone-100 text-xl" aria-label="Más">
              +
            </button>
          </div>
        )}

        <div>
          <span className="mb-1 block font-semibold">Motivo</span>
          <div className="mb-2 flex flex-wrap gap-2">
            {MOTIVOS.map((m) => (
              <button
                key={m}
                onClick={() => setMotivo(m)}
                aria-pressed={motivo === m}
                className={`min-h-10 rounded-full px-3 text-sm ring-1 ${motivo === m ? "bg-stone-900 text-stone-50 ring-stone-900" : "ring-stone-300"}`}
              >
                {m}
              </button>
            ))}
          </div>
          <input
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            maxLength={200}
            placeholder="U otro motivo…"
            aria-label="Motivo"
            className="w-full rounded-xl border border-stone-300 px-3 py-3 text-base focus:border-orange-500 focus:outline-none"
          />
        </div>

        {preguntarPreparada && (
          <fieldset>
            <legend className="mb-1 font-semibold">¿Cocina ya lo había preparado?</legend>
            <div className="grid grid-cols-2 gap-2">
              {[
                { valor: false, texto: "Todavía no", ayuda: "Regresa al inventario" },
                { valor: true, texto: "Sí, ya estaba hecho", ayuda: "Se cuenta como merma" },
              ].map((o) => (
                <button
                  key={o.texto}
                  type="button"
                  onClick={() => setPreparada(o.valor)}
                  aria-pressed={preparada === o.valor}
                  className={`min-h-14 rounded-xl px-3 py-2 text-left ring-1 ${
                    preparada === o.valor ? "bg-stone-900 text-stone-50 ring-stone-900" : "ring-stone-300 active:bg-stone-100"
                  }`}
                >
                  <span className="block font-semibold">{o.texto}</span>
                  <span className={`block text-xs ${preparada === o.valor ? "text-stone-300" : "text-stone-500"}`}>{o.ayuda}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {necesitaPermiso && <Autoriza valor={autoriza} onCambio={setAutoriza} texto="Autoriza caja o un administrador con su PIN:" />}

        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
            {error}
          </p>
        )}

        <div className="flex gap-2">
          <button onClick={onCerrar} className="flex-1 rounded-xl py-4 font-semibold ring-1 ring-stone-300">
            No cancelar
          </button>
          <button onClick={() => void confirmar()} disabled={!valido || enviando} className="flex-1 rounded-xl bg-red-700 py-4 font-semibold text-white disabled:bg-stone-300">
            {enviando ? "Cancelando…" : `Cancelar ${linea ? (linea.cantidad > 1 ? cantidad : "") : "ronda"}`.trim()}
          </button>
        </div>
      </div>
    </div>
  );
}
