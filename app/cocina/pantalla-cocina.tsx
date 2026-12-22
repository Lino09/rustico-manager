"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Comanda } from "@/lib/comandas";
import { useEscape } from "@/lib/use-escape";
import type { EstadoImpresora, EventoCambio, Impresion } from "@/lib/eventos-tipos";
import { AvisosPantalla } from "../avisos";
import { useEventos } from "@/lib/cliente/use-eventos";
import type { Empleado } from "../mesero/almacen";
import { Entrada } from "../mesero/entrada";
import { VistaConteo } from "./conteo";
import { hora } from "@/lib/formato";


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

const enOrden = (cs: Comanda[]) => [...cs].sort((a, b) => a.creadaEn.localeCompare(b.creadaEn) || a.id - b.id);

/** Quién puede marcar comandas como listas (igual que en el servidor, lib/cuentas.ts). */
const ROLES_COCINA: Empleado["rol"][] = ["cocina", "caja", "admin"];
/** Quién puede capturar el conteo de inventario (igual que en el servidor, api/inventario). */
const ROLES_CONTEO: Empleado["rol"][] = ["cocina", "admin"];

/** Las bebidas no pasan por cocina (salen en el ticket de caja): sólo se ven los platillos. */
const paraCocina = (c: Comanda): Comanda | null => {
  const lineas = c.lineas.filter((l) => !l.esBebida);
  return lineas.length ? { ...c, lineas } : null;
};

/** Aplica un cambio a la lista (función pura). */
function aplicar(cs: Comanda[], e: EventoCambio): Comanda[] {
  if (e.tipo === "comanda.creada") {
    const c = paraCocina(e.comanda);
    return !c || cs.some((x) => x.id === c.id) ? cs : [...cs, c];
  }
  if (e.tipo === "comanda.actualizada") {
    const sin = cs.filter((c) => c.id !== e.comanda.id);
    const c = paraCocina(e.comanda);
    // Lista (o de puras bebidas): sale de la pantalla. Si no (cancelación, "deshacer"), entra o se reemplaza en su lugar.
    return e.comanda.listaEn || !c ? sin : enOrden([...sin, c]);
  }
  if (e.tipo === "cocina.servidas") {
    const ids = new Set(e.comandaIds);
    return cs.filter((c) => !ids.has(c.id));
  }
  if (e.tipo === "impresion" && e.comandaId != null)
    return cs.map((c) => (c.id === e.comandaId ? { ...c, impresion: e.impresion } : c));
  return cs;
}

export default function PantallaCocina() {
  const [comandas, setComandas] = useState<Comanda[] | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [impresora, setImpresora] = useState<EstadoImpresora | null>(null);

  // ---------- Sesión: para ver las comandas hay que entrar (dura 30 días en cocina) ----------
  // Si en este aparato quedó abierta la sesión de un mesero, ve las comandas pero no puede
  // marcar listo: para eso se pide el PIN de cocina, caja o admin.
  const [yo, setYoEstado] = useState<Empleado | null | undefined>(undefined);
  // `accion` la lee de aquí: una acción que quedó esperando el PIN corre con la sesión nueva.
  const yoRef = useRef<Empleado | null | undefined>(undefined);
  const setYo = useCallback((e: Empleado | null) => {
    yoRef.current = e;
    setYoEstado(e);
  }, []);
  const puedeMarcar = !!yo && ROLES_COCINA.includes(yo.rol);
  const puedeContar = !!yo && ROLES_CONTEO.includes(yo.rol);
  const [vista, setVista] = useState<"comandas" | "conteo">("comandas");
  const [pidiendoEntrada, setPidiendoEntrada] = useState(false);
  useEscape(() => setPidiendoEntrada(false), pidiendoEntrada);
  const pendiente = useRef<(() => void) | null>(null);
  useEffect(() => {
    fetch("/api/sesion", { cache: "no-store" })
      .then((r) => (r.ok ? r.json().then((j: { empleado: Empleado }) => setYo(j.empleado)) : setYo(null)))
      .catch(() => setYo(null));
  }, [setYo]);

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
      .then((r) => {
        if (r.status === 401) {
          setYo(null);
          return null;
        }
        return r.ok ? r.json() : Promise.reject();
      })
      .then((j: { comandas: Comanda[]; seq: number } | null) => {
        if (!j) return; // sin sesión: se pide el PIN
        if (gen !== generacion.current) return; // ya hay una recarga más nueva
        let lista = j.comandas.flatMap((c) => paraCocina(c) ?? []);
        for (const e of enEspera.current) if (e.seq > j.seq) lista = aplicar(lista, e);
        enEspera.current = [];
        cargando.current = false;
        setComandas(lista);
      })
      .catch(() => {
        if (gen === generacion.current) timerRecarga.current = setTimeout(cargar, 2_000);
      });
  }, [setYo]);

  useEffect(() => () => clearTimeout(timerRecarga.current), []);

  const [recargaAvisos, setRecargaAvisos] = useState(0);
  const conectado = useEventos((e) => {
    if (e.tipo === "hola" || e.tipo === "avisos") setRecargaAvisos((n) => n + 1);
    if (e.tipo === "avisos") return;
    if (e.tipo === "hola" || e.tipo === "impresora") setImpresora(e.impresora);
    if (e.tipo === "hola") recargar();
    else if (cargando.current) enEspera.current.push(e);
    else setComandas((cs) => (cs ? aplicar(cs, e) : cs));
  }, !!yo);

  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const [aviso, setAviso] = useState<{ texto: string; error?: boolean; deshacer?: () => void } | null>(null);
  const timerAviso = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const avisar = (texto: string, opciones?: { error?: boolean; deshacer?: () => void }) => {
    clearTimeout(timerAviso.current);
    setAviso({ texto, error: opciones?.error, deshacer: opciones?.deshacer });
    timerAviso.current = setTimeout(() => setAviso(null), opciones?.deshacer ? 10_000 : opciones?.error ? 6_000 : 5_000);
  };
  const [ocupadas, setOcupadas] = useState<Set<number>>(new Set());

  /** `repetir`: la acción completa, para hacerla en cuanto entre si no había sesión. */
  async function accion(cuerpo: Record<string, unknown>, comandaId: number, repetir: () => void): Promise<boolean> {
    const actual = yoRef.current;
    if (!actual || (cuerpo.accion === "lista" && !ROLES_COCINA.includes(actual.rol))) {
      // Se hace en cuanto entre.
      pendiente.current = repetir;
      setPidiendoEntrada(true);
      return false;
    }
    setOcupadas((s) => new Set(s).add(comandaId));
    try {
      const r = await fetch("/api/comandas/acciones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...cuerpo, comandaId }),
        signal: AbortSignal.timeout(8_000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) {
        setYo(null);
        pendiente.current = repetir;
        setPidiendoEntrada(true);
        return false;
      }
      if (r.status === 403 && !j.autorizacion) {
        // Su usuario no puede hacer esto: que entre alguien que sí.
        pendiente.current = repetir;
        setPidiendoEntrada(true);
        return false;
      }
      if (!r.ok) {
        avisar(j.error ?? `Error ${r.status}`, { error: true });
        return false;
      }
      return true;
    } catch {
      avisar("Sin conexión con el servidor; no se guardó", { error: true });
      return false;
    } finally {
      setOcupadas((s) => {
        const n = new Set(s);
        n.delete(comandaId);
        return n;
      });
    }
  }

  const deshacerLista = (c: Comanda) => void accion({ accion: "lista", lista: false }, c.id, () => deshacerLista(c));
  const marcarLista = async (c: Comanda) => {
    if (await accion({ accion: "lista", lista: true }, c.id, () => void marcarLista(c))) {
      avisar(`${c.mesa} #${c.id} ${c.estado === "cancelada" ? "quitada" : "lista"}`, { deshacer: () => deshacerLista(c) });
    }
  };
  const reimprimir = async (c: Comanda) => {
    if (await accion({ accion: "reimprimir" }, c.id, () => void reimprimir(c))) avisar(`Reimprimiendo #${c.id}`);
  };

  return (
    <main className="flex-1 bg-stone-900 p-4 text-stone-50">
      {yo && <AvisosPantalla recarga={recargaAvisos} grande />}
      <header className="mb-4 flex items-center gap-3">
        <h1 className="text-2xl font-bold">Cocina</h1>
        <span className={`flex items-center gap-1.5 text-sm ${conectado ? "text-green-400" : "text-red-400"}`}>
          <span className={`h-2.5 w-2.5 rounded-full ${conectado ? "bg-green-400" : "animate-pulse bg-red-400"}`} />
          {conectado ? "En vivo" : "Sin conexión, reconectando…"}
        </span>
        {vista === "comandas" && comandas && (
          <span className="ml-auto text-sm text-stone-400">
            {comandas.length} pendiente{comandas.length === 1 ? "" : "s"}
          </span>
        )}
        {yo && <span className={vista === "comandas" ? "text-sm text-stone-400" : "ml-auto text-sm text-stone-400"}>{yo.nombre}</span>}
        {puedeContar && (
          <button
            onClick={() => setVista((v) => (v === "conteo" ? "comandas" : "conteo"))}
            className="min-h-11 rounded-lg bg-stone-700 px-4 text-sm font-semibold"
          >
            {vista === "conteo" ? "← Comandas" : "Conteo"}
          </button>
        )}
        {yo && !puedeMarcar && vista === "comandas" && (
          <button onClick={() => setPidiendoEntrada(true)} className="min-h-11 rounded-lg bg-stone-700 px-4 text-sm font-semibold">
            Entrar como cocina
          </button>
        )}
      </header>

      {impresora && !impresora.ok && (
        <div role="alert" className="mb-4 rounded-xl bg-amber-400 px-4 py-3 font-semibold text-amber-950">
          La impresora no está imprimiendo. Los tickets esperan y saldrán solos al arreglarla.
          {impresora.error && <span className="block text-sm font-normal">({impresora.error})</span>}
        </div>
      )}

      {vista === "conteo" && puedeContar && <VistaConteo avisar={avisar} onSinSesion={() => setYo(null)} />}

      {vista === "conteo" ? null : yo === null ? null : comandas === null ? (
        <p className="text-stone-400">Cargando…</p>
      ) : comandas.length === 0 ? (
        <p className="mt-20 text-center text-xl text-stone-500">Sin comandas pendientes</p>
      ) : (
        <ul className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {comandas.map((c) => {
            const minutos = Math.max(0, Math.floor((ahora - Date.parse(c.creadaEn)) / 60_000));
            // Para cocina se canceló si ya no le queda ningún platillo (aunque siga en pie una bebida).
            const cancelada = c.estado === "cancelada" || c.lineas.every((l) => l.cancelada >= l.cantidad);
            const conCambios = !cancelada && c.lineas.some((l) => l.cancelada > 0);
            // Partes de esta comanda que se pasaron a otra cuenta: el papel dice más de lo que se ve aquí.
            const partes = comandas.filter((x) => x.origenComandaId === c.id);
            return (
              <li
                key={c.id}
                aria-label={`Comanda ${c.id}`}
                className={`flex flex-col rounded-xl p-4 text-stone-900 ${cancelada ? "bg-red-100 ring-4 ring-red-600" : "bg-stone-50"} ${conCambios ? "ring-4 ring-amber-400" : ""}`}
              >
                {cancelada && <p className="mb-2 rounded bg-red-700 px-2 py-1 text-center text-lg font-extrabold text-white">CANCELADA · NO PREPARAR</p>}
                {conCambios && <p className="mb-2 rounded bg-amber-400 px-2 py-1 text-center font-bold text-amber-950">Cambió: se canceló algo</p>}
                {partes.length > 0 && (
                  <p className="mb-2 rounded bg-sky-100 px-2 py-1 text-center font-semibold text-sky-900">
                    Una parte va en otra cuenta: {partes.map((x) => `#${x.id} (${x.cuenta ? `${x.mesa} · ${x.cuenta}` : x.mesa})`).join(", ")}
                  </p>
                )}
                {c.origenComandaId != null && (
                  <p className="mb-2 rounded bg-sky-100 px-2 py-1 text-center font-semibold text-sky-900">Parte de la comanda #{c.origenComandaId}: va a esta cuenta</p>
                )}
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-2xl font-extrabold">
                    {c.mesa}
                    {c.cuenta && <span className="text-lg font-bold text-stone-600"> · {c.cuenta}</span>}
                  </h2>
                  <span
                    className={`shrink-0 whitespace-nowrap ${minutos >= 20 ? "rounded-lg bg-red-700 px-2 py-0.5 text-lg font-extrabold text-white" : "text-sm font-semibold text-stone-600"}`}
                  >
                    {minutos} min
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-stone-600">
                  {c.ronda > 1 && <span className="whitespace-nowrap rounded-full bg-stone-800 px-2 py-0.5 text-xs font-bold text-white">Ronda {c.ronda}</span>}
                  <span className="whitespace-nowrap">
                    #{c.id} · {hora(c.creadaEn)}
                  </span>
                  {c.mesero && <span className="whitespace-nowrap font-medium text-stone-700">· {c.mesero}</span>}
                  <Insignia impresion={c.impresion} />
                </div>
                <ul className="mt-3 space-y-1.5 border-t border-dashed border-stone-300 pt-3">
                  {/* Lo incluido (fruta, café con el almuerzo) al final, en su sección, como en el ticket. */}
                  {[...c.lineas.filter((l) => !l.incluido), ...c.lineas.filter((l) => l.incluido)].map((l, i, todas) => (
                    <li key={l.id} className={l.cancelada >= l.cantidad ? "text-stone-400 line-through" : ""}>
                      {l.incluido && !todas[i - 1]?.incluido && (
                        <span className="mt-2 mb-1 block border-t border-dashed border-stone-300 pt-2 text-sm font-bold tracking-widest text-stone-600 uppercase no-underline">
                          Incluye
                        </span>
                      )}
                      <span className="text-lg font-bold">
                        {l.cantidad - l.cancelada || l.cantidad} × {l.nombre}
                      </span>
                      {l.cancelada > 0 && (
                        <span className="ml-2 whitespace-nowrap rounded bg-red-700 px-1.5 py-0.5 text-sm font-bold text-white no-underline">
                          {l.cancelada >= l.cantidad ? "CANCELADO" : `${l.cancelada} cancelado${l.cancelada > 1 ? "s" : ""}`}
                        </span>
                      )}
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
                <div className="mt-auto flex gap-2 pt-4">
                  <button
                    onClick={() => void marcarLista(c)}
                    disabled={ocupadas.has(c.id)}
                    className={`min-h-14 flex-1 rounded-xl py-3 text-lg font-bold text-white disabled:opacity-50 ${
                      cancelada ? "bg-red-700 active:bg-red-800" : "bg-green-700 active:bg-green-800"
                    }`}
                  >
                    {cancelada ? "Enterado" : "Listo ✓"}
                  </button>
                  {!cancelada && (
                    <button
                      onClick={() => void reimprimir(c)}
                      disabled={ocupadas.has(c.id)}
                      className="rounded-xl px-3 py-3 text-sm font-semibold text-stone-700 ring-1 ring-stone-300 active:bg-stone-200 disabled:opacity-50"
                    >
                      Reimprimir
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {aviso && (
        <div
          role={aviso.error ? "alert" : "status"}
          className={`fixed inset-x-4 bottom-4 z-30 mx-auto flex max-w-lg items-center gap-3 rounded-2xl px-4 py-3 shadow-xl ${
            aviso.error ? "bg-red-700 text-white" : "bg-stone-50 text-stone-900"
          }`}
        >
          <span className="flex-1 font-semibold">{aviso.texto}</span>
          {aviso.deshacer && (
            <button
              onClick={() => {
                aviso.deshacer?.();
                setAviso(null);
              }}
              className="rounded-lg bg-stone-900 px-4 py-2 font-bold text-white"
            >
              Deshacer
            </button>
          )}
        </div>
      )}

      {(pidiendoEntrada || yo === null) && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4" onClick={() => yo && setPidiendoEntrada(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Entrar a cocina"
            className="flex max-h-full w-full max-w-md flex-col overflow-y-auto rounded-3xl bg-stone-50 text-stone-900"
            onClick={(e) => e.stopPropagation()}
          >
            <Entrada
              roles={ROLES_COCINA}
              aviso={
                yo && !puedeMarcar
                  ? `${yo.nombre} es mesero y no puede marcar comandas. Entra con el PIN de cocina, caja o un administrador.`
                  : "Entra para ver las comandas. En esta pantalla la sesión dura 30 días."
              }
              sinNadie="No hay usuario de cocina. En la computadora del local: npm run empleados -- agregar cocina 123456 Cocina"
              onEntrar={(e) => {
                setYo(e);
                setPidiendoEntrada(false);
                const hacer = pendiente.current;
                pendiente.current = null;
                hacer?.();
              }}
            />
          </div>
        </div>
      )}
    </main>
  );
}
