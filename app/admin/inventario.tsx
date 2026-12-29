"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Ajuste, Ajustes } from "@/lib/ajustes-receta";
import type { AccionInventario, EstadoInventario, Insumo, ItemPreparacion, ItemReceta, Movimiento, Preparacion, Unidad, Zona } from "@/lib/inventario";
import { pesos } from "../mesero/almacen";
import { Campo, claseBotonPrincipal, claseBotonSecundario, claseInput, Hoja, Interruptor, ListaOrdenable } from "./ui";

// Existencias, compras, mínimos y conteos van en la unidad "grande" (como se compra y se
// cuenta: kg, L, piezas); las recetas en la base (como se sirve: g, ml, piezas).
const GRANDE: Record<Unidad, { nombre: string; factor: number }> = {
  g: { nombre: "kg", factor: 1000 },
  ml: { nombre: "L", factor: 1000 },
  pieza: { nombre: "pz", factor: 1 },
};
const BASE: Record<Unidad, string> = { g: "g", ml: "ml", pieza: "pz" };
const NOMBRE_UNIDAD: Record<Unidad, string> = { g: "Peso (kg / g)", ml: "Volumen (L / ml)", pieza: "Piezas" };

const num = (n: number, decimales = 2) => n.toLocaleString("es-MX", { maximumFractionDigits: decimales });
/** 1500 g → "1.5 kg" */
const enGrande = (n: number, u: Unidad) => `${num(n / GRANDE[u].factor, 3)} ${GRANDE[u].nombre}`;
/** "1.5" o "1,5" → 1.5; null si no es número. */
function leerNumero(texto: string): number | null {
  const t = texto.trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}
const bajo = (i: Insumo) => i.activo && i.minimo > 0 && i.stock < i.minimo;

export type Hacer = (a: AccionInventario) => Promise<boolean>;

export function Inventario({ avisar, onSinSesion }: { avisar: (t: string, error?: boolean) => void; onSinSesion: () => void }) {
  const [estado, setEstado] = useState<EstadoInventario | null>(null);
  const [error, setError] = useState(false);
  const [seccion, setSeccion] = useState<"insumos" | "recetas" | "conteo">("insumos");

  const cargar = useCallback(() => {
    fetch("/api/inventario", { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401) return onSinSesion();
        if (!r.ok) throw new Error();
        setEstado((await r.json()).estado);
        setError(false);
      })
      .catch(() => setError(true));
  }, [onSinSesion]);
  useEffect(() => {
    cargar();
  }, [cargar]);

  const hacer: Hacer = async (accion) => {
    try {
      const r = await fetch("/api/inventario", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accion),
        signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        setEstado(j.estado);
        avisar("Guardado");
        return true;
      }
      if (r.status === 401) onSinSesion();
      avisar(j.error ?? `Error ${r.status}`, true);
      return false;
    } catch {
      avisar("Sin conexión con el servidor; no se guardó", true);
      return false;
    }
  };

  if (!estado) {
    return error ? (
      <div className="text-center">
        <p className="text-stone-600">No se pudo cargar el inventario.</p>
        <button onClick={cargar} className={`${claseBotonPrincipal} mt-3`}>
          Reintentar
        </button>
      </div>
    ) : (
      <p className="text-stone-500">Cargando…</p>
    );
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-2">
        {(
          [
            ["insumos", "Insumos"],
            ["recetas", "Recetas"],
            ["conteo", "Conteo"],
          ] as const
        ).map(([id, nombre]) => (
          <button
            key={id}
            onClick={() => setSeccion(id)}
            aria-pressed={seccion === id}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${seccion === id ? "bg-stone-900 text-stone-50" : "bg-superficie text-stone-700 ring-1 ring-stone-300"}`}
          >
            {nombre}
          </button>
        ))}
        <button onClick={cargar} className="ml-auto min-h-10 rounded-lg px-2 text-sm text-stone-600 underline active:bg-stone-200" aria-label="Actualizar inventario">
          Actualizar
        </button>
      </div>
      {seccion === "insumos" && <Insumos estado={estado} hacer={hacer} />}
      {seccion === "recetas" && <Recetas estado={estado} hacer={hacer} />}
      {seccion === "conteo" && <ConteoFisico estado={estado} hacer={hacer} />}
    </div>
  );
}

// ---------- Zonas ----------

/** Los insumos por zona, en el orden del recorrido; "Sin zona" al final. */
function porZona<T extends { zonaId: number | null }>(insumos: T[], zonas: Zona[]): { zona: Zona | null; insumos: T[] }[] {
  const conZona = new Set(zonas.map((z) => z.id));
  const grupos: { zona: Zona | null; insumos: T[] }[] = zonas.map((zona) => ({ zona, insumos: insumos.filter((i) => i.zonaId === zona.id) }));
  grupos.push({ zona: null, insumos: insumos.filter((i) => i.zonaId == null || !conZona.has(i.zonaId)) });
  return grupos.filter((g) => g.insumos.length > 0);
}

/** Sin zonas dadas de alta no se pone título: la lista se ve como antes. */
function TituloZona({ zona, hayZonas, detalle }: { zona: Zona | null; hayZonas: boolean; detalle?: string }) {
  if (!hayZonas) return null;
  return (
    <h3 className="mt-4 mb-1 flex items-baseline gap-2 px-1 text-sm font-bold tracking-wide text-stone-700 uppercase">
      <span className="flex-1">{zona?.nombre ?? "Sin zona"}</span>
      {detalle && <span className="text-xs font-normal tracking-normal text-stone-500 normal-case">{detalle}</span>}
    </h3>
  );
}

function HojaZonas({ estado, hacer, onCerrar }: { estado: EstadoInventario; hacer: Hacer; onCerrar: () => void }) {
  const cuantos = (id: number) => estado.insumos.filter((i) => i.zonaId === id && i.activo).length;
  return (
    <Hoja titulo="Zonas del inventario" onCerrar={onCerrar}>
      <p className="mb-3 text-sm text-stone-600">
        Dónde se guarda cada cosa (carnes frías, pan, fruta y verdura…). En el conteo los insumos salen por zona y en este orden: ponlas como se recorren.
      </p>
      <ListaOrdenable
        items={estado.zonas}
        nombreNuevo="Nueva zona"
        placeholder="Nueva zona (p. ej. Carnes frías)"
        detalle={(id) => {
          const n = cuantos(id);
          return n ? `${n} insumo${n === 1 ? "" : "s"}` : "vacía";
        }}
        onGuardar={(id, nombre) => hacer({ accion: "zona.guardar", id, nombre })}
        onActiva={(id, activa) => void hacer({ accion: "zona.activa", id, activa })}
        onMover={(id, hacia) => void hacer({ accion: "zona.mover", id, hacia })}
      />
    </Hoja>
  );
}

function ElegirZona({ zonas, valor, onCambio }: { zonas: Zona[]; valor: number | null; onCambio: (id: number | null) => void }) {
  const opciones = [...zonas.filter((z) => z.activa || z.id === valor).map((z) => ({ id: z.id as number | null, nombre: z.nombre })), { id: null, nombre: "Sin zona" }];
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold text-stone-700">¿En qué zona está?</legend>
      <div className="flex flex-wrap gap-2">
        {opciones.map((o) => (
          <button
            key={o.id ?? "ninguna"}
            type="button"
            onClick={() => onCambio(o.id)}
            aria-pressed={valor === o.id}
            className={`min-h-11 rounded-xl px-3 text-sm font-semibold ${valor === o.id ? "bg-stone-900 text-stone-50" : "bg-superficie ring-1 ring-stone-300"}`}
          >
            {o.nombre}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

// ---------- Insumos ----------

function Insumos({ estado, hacer }: { estado: EstadoInventario; hacer: Hacer }) {
  const [abierto, setAbierto] = useState<Insumo | "nuevo" | null>(null);
  const [zonas, setZonas] = useState(false);
  const pocos = estado.insumos.filter(bajo);
  const actual = abierto === "nuevo" || abierto == null ? abierto : (estado.insumos.find((i) => i.id === abierto.id) ?? null);

  return (
    <div className="space-y-3">
      {pocos.length > 0 && (
        <div role="status" className="rounded-2xl bg-amber-100 px-4 py-3 text-amber-900">
          <p className="font-bold">Queda poco</p>
          <ul className="mt-1 text-sm">
            {pocos.map((i) => (
              <li key={i.id}>
                {i.nombre}: {enGrande(i.stock, i.unidad)} (mínimo {enGrande(i.minimo, i.unidad)})
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-sm text-stone-600">
        Lo que se compra y se gasta. Cada platillo descuenta lo de su receta al enviarse a cocina; si se cancela antes de que cocina lo termine, se devuelve. Toca un insumo para registrar una compra, merma o ver su historial.
      </p>
      <div className="flex gap-2">
        <button onClick={() => setAbierto("nuevo")} className={`${claseBotonPrincipal} flex-1`}>
          + Nuevo insumo
        </button>
        <button onClick={() => setZonas(true)} className={claseBotonSecundario}>
          Zonas{estado.zonas.length ? ` (${estado.zonas.filter((z) => z.activa).length})` : ""}
        </button>
      </div>
      {estado.insumos.length === 0 ? (
        <p className="py-6 text-center text-stone-500">Todavía no hay insumos. Empieza por lo caro o lo que se acaba: carnes, pan, quesos, papas, bebidas.</p>
      ) : (
        porZona(estado.insumos, estado.zonas).map((g) => (
          <section key={g.zona?.id ?? "sin-zona"} aria-label={g.zona?.nombre ?? "Sin zona"}>
            <TituloZona zona={g.zona} hayZonas={estado.zonas.length > 0} />
            <ul className="divide-y divide-stone-100 rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
              {g.insumos.map((i) => (
                <li key={i.id}>
                  <button onClick={() => setAbierto(i)} className={`flex w-full items-center gap-3 px-4 py-3 text-left active:bg-stone-50 ${i.activo ? "" : "opacity-50"}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">
                        {i.nombre}
                        {!i.activo && <span className="ml-2 text-xs font-normal">(no se lleva)</span>}
                      </span>
                      <span className="block text-xs text-stone-500">
                        {i.minimo > 0 ? `mínimo ${enGrande(i.minimo, i.unidad)} · ` : ""}
                        usado en 7 días: {enGrande(i.usado7d, i.unidad)}
                        {i.enRecetas === 0 && <span className="text-amber-700"> · no está en ninguna receta</span>}
                      </span>
                    </span>
                    <span className={`text-right font-bold tabular-nums ${bajo(i) ? "text-red-700" : i.stock < 0 ? "text-red-700" : ""}`}>{enGrande(i.stock, i.unidad)}</span>
                    <span aria-hidden="true" className="text-stone-400">
                      ›
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {actual && (
        <HojaInsumo
          // Una compra con precio cambia el costo: el formulario se rehace con el valor nuevo
          // (si no, al guardar se sobrescribiría con el viejo).
          key={actual === "nuevo" ? "nuevo" : `${actual.id}:${actual.costoUnitarioCentavos}`}
          insumo={actual === "nuevo" ? null : actual}
          zonas={estado.zonas}
          hacer={hacer}
          onCerrar={() => setAbierto(null)}
        />
      )}
      {zonas && <HojaZonas estado={estado} hacer={hacer} onCerrar={() => setZonas(false)} />}
    </div>
  );
}

const NOMBRE_MOV: Record<Movimiento["tipo"], string> = {
  venta: "Venta",
  devolucion: "Cancelado (regresa)",
  compra: "Compra",
  merma: "Merma",
  conteo: "Conteo",
};

function HojaInsumo({ insumo, zonas, hacer, onCerrar }: { insumo: Insumo | null; zonas: Zona[]; hacer: Hacer; onCerrar: () => void }) {
  const [modo, setModo] = useState<"datos" | "compra" | "merma">("datos");
  const [nombre, setNombre] = useState(insumo?.nombre ?? "");
  const [unidad, setUnidad] = useState<Unidad>(insumo?.unidad ?? "g");
  const [zonaId, setZonaId] = useState<number | null>(insumo ? insumo.zonaId : null);
  const g = GRANDE[unidad];
  const [minimo, setMinimo] = useState(insumo && insumo.minimo ? num(insumo.minimo / g.factor, 3).replace(/,/g, "") : "");
  const [costo, setCosto] = useState(
    insumo?.costoUnitarioCentavos != null ? String(Math.round(((insumo.costoUnitarioCentavos * g.factor) / 100) * 100) / 100) : "",
  );
  const [cantidad, setCantidad] = useState("");
  const [costoTotal, setCostoTotal] = useState("");
  const [nota, setNota] = useState("");
  const [deCaja, setDeCaja] = useState(false);
  const [movimientos, setMovimientos] = useState<Movimiento[] | null>(null);

  const cargarMovimientos = useCallback(() => {
    if (!insumo) return;
    fetch(`/api/inventario?movimientos=${insumo.id}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { movimientos: Movimiento[] }) => setMovimientos(j.movimientos))
      .catch(() => setMovimientos([]));
  }, [insumo]);
  useEffect(() => {
    cargarMovimientos();
  }, [cargarMovimientos, insumo?.stock]);

  const minimoNum = minimo.trim() === "" ? 0 : leerNumero(minimo);
  const costoNum = costo.trim() === "" ? null : leerNumero(costo);
  const datosValidos = nombre.trim() !== "" && minimoNum != null && minimoNum >= 0 && (costo.trim() === "" || (costoNum != null && costoNum >= 0));

  const guardarDatos = async () => {
    if (!datosValidos) return;
    const ok = await hacer({
      accion: "insumo.guardar",
      id: insumo?.id,
      nombre,
      ...(insumo && insumo.unidad === unidad ? {} : { unidad }),
      minimo: minimoNum! * g.factor,
      costoUnitarioCentavos: costoNum == null ? null : (costoNum * 100) / g.factor,
      zonaId,
    });
    if (ok) onCerrar();
  };

  const cantidadNum = leerNumero(cantidad);
  const costoTotalNum = costoTotal.trim() === "" ? null : leerNumero(costoTotal);
  const movimientoValido =
    cantidadNum != null &&
    cantidadNum > 0 &&
    (modo === "merma"
      ? nota.trim().length >= 3
      : deCaja
        ? costoTotalNum != null && costoTotalNum > 0
        : costoTotal.trim() === "" || (costoTotalNum != null && costoTotalNum >= 0));
  const registrar = async () => {
    if (!insumo || !movimientoValido) return;
    const base = cantidadNum! * g.factor;
    const ok =
      modo === "compra"
        ? await hacer({
            accion: "compra",
            insumoId: insumo.id,
            cantidad: base,
            ...(costoTotalNum != null ? { costoTotalCentavos: Math.round(costoTotalNum * 100) } : {}),
            nota: nota.trim() || undefined,
            ...(deCaja ? { pagadoDeCaja: true } : {}),
          })
        : await hacer({ accion: "merma", insumoId: insumo.id, cantidad: base, nota });
    if (ok) {
      setCantidad("");
      setCostoTotal("");
      setNota("");
      setDeCaja(false);
      setModo("datos");
    }
  };

  if (insumo && modo !== "datos") {
    return (
      <Hoja
        titulo={`${modo === "compra" ? "Compra" : "Merma"}: ${insumo.nombre}`}
        onCerrar={() => setModo("datos")}
        pie={
          <>
            <button onClick={() => setModo("datos")} className={claseBotonSecundario}>
              Volver
            </button>
            <button onClick={() => void registrar()} disabled={!movimientoValido} className={`${claseBotonPrincipal} flex-1`}>
              {modo === "compra" ? "Registrar compra" : "Registrar merma"}
            </button>
          </>
        }
      >
        <p className="text-sm text-stone-600">Hay {enGrande(insumo.stock, insumo.unidad)}.</p>
        <Campo etiqueta={`Cantidad (${g.nombre})`}>
          <input autoFocus inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)} placeholder="0" className={claseInput} />
        </Campo>
        {modo === "compra" ? (
          <>
            <Campo etiqueta="Cuánto se pagó en total (opcional)" ayuda="Con esto se calcula el costo por unidad y el costo de cada platillo.">
              <input inputMode="decimal" value={costoTotal} onChange={(e) => setCostoTotal(e.target.value)} placeholder="$0" className={claseInput} />
            </Campo>
            {cantidadNum && costoTotalNum != null && cantidadNum > 0 ? (
              <p className="text-sm text-stone-600">
                = {pesos(Math.round((costoTotalNum / cantidadNum) * 100))} por {g.nombre}
              </p>
            ) : null}
            <Campo etiqueta="Nota (opcional)">
              <input value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} placeholder="Proveedor, factura…" className={claseInput} />
            </Campo>
            <label className="flex items-start gap-3 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
              <input type="checkbox" checked={deCaja} onChange={(e) => setDeCaja(e.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
              <span>
                <span className="block font-semibold">Se pagó con dinero del cajón</span>
                <span className="block text-sm text-stone-600">Queda como salida de efectivo en el turno de caja abierto y el corte la descuenta.</span>
              </span>
            </label>
            {deCaja && (costoTotalNum == null || costoTotalNum <= 0) && <p className="text-sm text-amber-800">Escribe cuánto se pagó.</p>}
          </>
        ) : (
          <Campo etiqueta="¿Qué pasó?">
            <input value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} placeholder="Se quemó, se cayó, caducó…" className={claseInput} />
          </Campo>
        )}
      </Hoja>
    );
  }

  return (
    <Hoja
      titulo={insumo ? insumo.nombre : "Nuevo insumo"}
      onCerrar={onCerrar}
      pie={
        <button onClick={() => void guardarDatos()} disabled={!datosValidos} className={`${claseBotonPrincipal} w-full`}>
          Guardar
        </button>
      }
    >
      {insumo && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-stone-100 p-3">
          <span className="flex-1">
            <span className="block text-sm text-stone-600">Hay</span>
            <span className="text-2xl font-bold tabular-nums">{enGrande(insumo.stock, insumo.unidad)}</span>
          </span>
          <button onClick={() => setModo("compra")} className={claseBotonPrincipal}>
            + Compra
          </button>
          <button onClick={() => setModo("merma")} className={claseBotonSecundario}>
            Merma
          </button>
        </div>
      )}
      <Campo etiqueta="Nombre">
        <input value={nombre} maxLength={60} onChange={(e) => setNombre(e.target.value)} placeholder="Carne de res molida, Pan de hamburguesa…" className={claseInput} />
      </Campo>
      {zonas.length > 0 && <ElegirZona zonas={zonas} valor={zonaId} onCambio={setZonaId} />}
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-stone-700">¿Cómo se mide?</legend>
        <ElegirUnidad valor={unidad} onCambio={setUnidad} />
        {insumo && insumo.unidad !== unidad ? (
          <AvisoCambioUnidad insumo={insumo} nueva={unidad} />
        ) : (
          insumo && <p className="mt-1 text-xs text-stone-500">Se lleva en {GRANDE[unidad].nombre}; las recetas en {BASE[unidad]}.</p>
        )}
      </fieldset>
      <Campo etiqueta={`Avisar cuando queden menos de (${g.nombre})`}>
        <input inputMode="decimal" value={minimo} onChange={(e) => setMinimo(e.target.value)} placeholder="0 = no avisar" className={claseInput} />
      </Campo>
      <Campo etiqueta={`Costo por ${g.nombre} (opcional)`} ayuda="Se actualiza solo al registrar una compra con su precio.">
        <input inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="$0" className={claseInput} />
      </Campo>
      {insumo && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-stone-700">Se lleva en inventario</span>
          <Interruptor
            encendido={insumo.activo}
            si="Sí"
            no="No"
            etiqueta={`Llevar ${insumo.nombre}`}
            onClick={() => void hacer({ accion: "insumo.activo", id: insumo.id, activo: !insumo.activo })}
          />
        </div>
      )}
      {insumo && (
        <section aria-label="Movimientos">
          <h3 className="mb-1 font-semibold text-stone-700">Últimos movimientos</h3>
          {movimientos === null ? (
            <p className="text-sm text-stone-500">Cargando…</p>
          ) : movimientos.length === 0 ? (
            <p className="text-sm text-stone-500">Sin movimientos todavía.</p>
          ) : (
            <ul className="divide-y divide-stone-100 text-sm">
              {movimientos.map((m) => (
                <li key={m.id} className="flex items-baseline gap-2 py-1.5">
                  <span className="w-28 shrink-0 text-xs text-stone-500">
                    {new Date(m.creadoEn).toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}
                  </span>
                  <span className="min-w-0 flex-1">
                    {NOMBRE_MOV[m.tipo]}
                    {m.comandaId ? ` #${m.comandaId}` : ""}
                    {m.nota && <span className="text-stone-500"> · {m.nota}</span>}
                  </span>
                  <span className={`tabular-nums ${m.cantidad < 0 ? "text-red-700" : "text-green-700"}`}>
                    {m.cantidad > 0 ? "+" : ""}
                    {num(m.cantidad / g.factor, 3)}
                  </span>
                  <span className="w-20 text-right text-xs text-stone-500 tabular-nums">= {num(m.saldo / g.factor, 3)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </Hoja>
  );
}

// ---------- Recetas ----------

type Receta = { items: ItemReceta[]; preparaciones: ItemPreparacion[] };
const tieneReceta = (r: Receta) => r.items.length + r.preparaciones.length > 0;

function resumen(r: Receta, estado: EstadoInventario) {
  const cuanto = (n: number, u: Unidad) => `${n > 0 ? "" : "−"}${num(Math.abs(n))} ${BASE[u]}`;
  return [
    ...r.preparaciones.map((it) => ({ de: estado.preparaciones.find((p) => p.id === it.preparacionId), n: it.cantidad })),
    ...r.items.map((it) => ({ de: estado.insumos.find((i) => i.id === it.insumoId), n: it.cantidad })),
  ]
    .map(({ de, n }) => (de ? `${de.nombre} ${cuanto(n, de.unidad)}` : ""))
    .join(" · ");
}

function Recetas({ estado, hacer }: { estado: EstadoInventario; hacer: Hacer }) {
  const [buscar, setBuscar] = useState("");
  const [soloSin, setSoloSin] = useState(false);
  const [editando, setEditando] = useState<{ tipo: "producto" | "opcion"; id: number; titulo: string; receta: Receta } | null>(null);
  const [preparacion, setPreparacion] = useState<Preparacion | "nueva" | null>(null);
  const [comparando, setComparando] = useState(false);

  const q = buscar.trim().toLowerCase();
  const productos = estado.productos.filter((p) => p.activo && (!q || p.nombre.toLowerCase().includes(q)) && (!soloSin || (!tieneReceta(p) && !p.esCombo)));
  const sinReceta = estado.productos.filter((p) => p.activo && !tieneReceta(p) && !p.esCombo).length;
  const preparaciones = estado.preparaciones.filter((p) => !q || p.nombre.toLowerCase().includes(q));
  const opciones = estado.opciones.filter((o) => o.activa && (!q || `${o.grupo} ${o.nombre}`.toLowerCase().includes(q)));

  if (estado.insumos.length === 0) {
    return <p className="py-6 text-center text-stone-500">Primero da de alta los insumos (pestaña Insumos).</p>;
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">
        Lo que gasta cada platillo. Si una opción cambia lo que se usa (arrachera o chistorra, tamaño grande, doble carne), ponle receta a la opción: se suma a la del platillo.
      </p>
      <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar platillo, preparación u opción" aria-label="Buscar receta" className={claseInput} />
      <button onClick={() => setComparando(true)} className={`${claseBotonSecundario} w-full`}>
        Comparar recetas con los conteos
      </button>

      <div className="flex items-center justify-between gap-3">
        <h3 className="font-bold">Preparaciones</h3>
        <button onClick={() => setPreparacion("nueva")} className={claseBotonSecundario}>
          + Preparación
        </button>
      </div>
      <p className="text-sm text-stone-600">
        Lo que se prepara en la cocina y no se vende solo: carne de hamburguesa, masa, salsas. El mesero no las ve. Se ponen en la receta de los platillos y, al vender, se descuenta lo que llevan.
      </p>
      {preparaciones.length > 0 && (
        <ul className="divide-y divide-stone-100 rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
          {preparaciones.map((p) => (
            <li key={p.id}>
              <button onClick={() => setPreparacion(p)} aria-label={`Preparación ${p.nombre}`} className="w-full px-4 py-3 text-left active:bg-stone-50">
                <span className="block font-semibold">
                  {p.nombre} <span className="text-sm font-normal text-stone-600">· rinde {enGrande(p.rinde, p.unidad)}</span>
                </span>
                <span className="block text-xs text-stone-600">{resumen(p, estado)}</span>
                {p.costoUnitarioCentavos > 0 && <span className="block text-xs text-stone-500">{costoGrande(p.costoUnitarioCentavos, p.unidad, p.costoCompleto)}</span>}
                {p.usadaEn.length === 0 && <span className="block text-xs text-amber-700">Todavía no va en ninguna receta</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      <h3 className="pt-3 font-bold">Platillos</h3>
      <label className="flex min-h-11 items-center gap-2 text-sm text-stone-700">
        <input type="checkbox" checked={soloSin} onChange={(e) => setSoloSin(e.target.checked)} className="h-5 w-5" />
        Sólo platillos sin receta ({sinReceta})
      </label>

      <ul className="divide-y divide-stone-100 rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
        {productos.map((p) => {
          const margen = p.precioCentavos - p.costoCentavos;
          return (
            <li key={p.productoId}>
              <button
                onClick={() => setEditando({ tipo: "producto", id: p.productoId, titulo: p.nombre, receta: p })}
                aria-label={`Receta de ${p.nombre}`}
                className="flex w-full items-start gap-3 px-4 py-3 text-left active:bg-stone-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{p.nombre}</span>
                  <span className={`block text-xs ${tieneReceta(p) || p.esCombo ? "text-stone-600" : "text-amber-700"}`}>
                    {tieneReceta(p) ? resumen(p, estado) : p.esCombo ? "Combo: gasta la receta de cada platillo que trae" : "Sin receta"}
                  </span>
                  {tieneReceta(p) && p.costoCentavos > 0 && (
                    <span className="block text-xs text-stone-500">
                      Costo {pesos(p.costoCentavos)}
                      {!p.costoCompleto && " (incompleto)"} · deja {pesos(margen)} ({Math.round((margen / p.precioCentavos) * 100)}%)
                    </span>
                  )}
                </span>
                {p.alcanza != null && (
                  <span className={`shrink-0 text-right text-sm font-semibold ${p.alcanza <= 3 ? "text-red-700" : "text-stone-700"}`}>
                    alcanza
                    <span className="block text-lg tabular-nums">{p.alcanza}</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
        {productos.length === 0 && <li className="px-4 py-3 text-stone-500">Nada que mostrar.</li>}
      </ul>

      <h3 className="pt-3 font-bold">Opciones que cambian la receta</h3>
      <ul className="divide-y divide-stone-100 rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
        {opciones.map((o) => (
          <li key={o.opcionId}>
            <button
              onClick={() => setEditando({ tipo: "opcion", id: o.opcionId, titulo: `${o.grupo}: ${o.nombre}`, receta: o })}
              aria-label={`Receta de la opción ${o.grupo}: ${o.nombre}`}
              className="flex w-full flex-col px-4 py-2.5 text-left active:bg-stone-50"
            >
              <span className="text-sm">
                <span className="text-stone-500">{o.grupo}:</span> <span className="font-semibold">{o.nombre}</span>
              </span>
              <span className="text-xs text-stone-600">{tieneReceta(o) ? resumen(o, estado) : "—"}</span>
            </button>
          </li>
        ))}
      </ul>

      {editando && (
        <HojaReceta
          {...editando}
          estado={estado}
          hacer={hacer}
          onCerrar={() => setEditando(null)}
        />
      )}
      {comparando && <HojaAjustes hacer={hacer} onCerrar={() => setComparando(false)} />}
      {preparacion && (
        <HojaPreparacion preparacion={preparacion === "nueva" ? null : preparacion} estado={estado} hacer={hacer} onCerrar={() => setPreparacion(null)} />
      )}
    </div>
  );
}

const costoGrande = (unitario: number, u: Unidad, completo = true) =>
  `Cuesta ${pesos(Math.round(unitario * GRANDE[u].factor))} por ${GRANDE[u].nombre}${completo ? "" : " (incompleto: a un insumo le falta el costo)"}`;

/** Un renglón de receta: "i7" es el insumo 7; "p3", la preparación 3. */
type FilaReceta = { clave: string; cantidad: string };

/** Los renglones que se editan, y lo que se manda al guardar. `sin`: preparaciones que no se pueden elegir. */
function useReceta(inicial: Receta, estado: EstadoInventario, conNegativos: boolean, sin?: Set<number>) {
  const [filas, setFilas] = useState<FilaReceta[]>(() => {
    const texto = (n: number) => num(n, 4).replace(/,/g, "");
    return [
      ...inicial.preparaciones.map((p) => ({ clave: `p${p.preparacionId}`, cantidad: texto(p.cantidad) })),
      ...inicial.items.map((it) => ({ clave: `i${it.insumoId}`, cantidad: texto(it.cantidad) })),
    ];
  });
  const insumos = estado.insumos.filter((i) => i.activo || filas.some((f) => f.clave === `i${i.id}`));
  const preparaciones = estado.preparaciones.filter((p) => !sin?.has(p.id));
  const porClave = new Map<string, { nombre: string; unidad: Unidad; costoUnitarioCentavos: number | null }>([
    ...insumos.map((i) => [`i${i.id}`, i] as const),
    ...preparaciones.map((p) => [`p${p.id}`, p] as const),
  ]);
  const leidas = filas.map((f) => ({ clave: f.clave, id: Number(f.clave.slice(1)), cantidad: leerNumero(f.cantidad) }));
  const repetido = new Set(filas.map((f) => f.clave)).size !== filas.length;
  const invalida = leidas.some((f) => f.cantidad == null || f.cantidad === 0 || (!conNegativos && f.cantidad < 0));
  return {
    filas,
    setFilas,
    insumos,
    preparaciones,
    porClave,
    repetido,
    lista: !repetido && !invalida,
    costo: leidas.reduce((s, f) => s + (f.cantidad ?? 0) * (porClave.get(f.clave)?.costoUnitarioCentavos ?? 0), 0),
    receta: (): Receta => ({
      items: leidas.filter((f) => f.clave[0] === "i").map((f) => ({ insumoId: f.id, cantidad: f.cantidad! })),
      preparaciones: leidas.filter((f) => f.clave[0] === "p").map((f) => ({ preparacionId: f.id, cantidad: f.cantidad! })),
    }),
  };
}

function FilasReceta({ r }: { r: ReturnType<typeof useReceta> }) {
  const { filas, setFilas, insumos, preparaciones, porClave } = r;
  const libre = (prefijo: "i" | "p") => [...porClave.keys()].find((c) => c[0] === prefijo && !filas.some((f) => f.clave === c));
  const agregar = (prefijo: "i" | "p") => {
    const clave = libre(prefijo);
    if (clave) setFilas([...filas, { clave, cantidad: "" }]);
  };
  return (
    <>
      <ul className="space-y-2">
        {filas.map((f, n) => {
          const de = porClave.get(f.clave);
          return (
            <li key={n} className="flex items-center gap-2">
              <select
                value={f.clave}
                onChange={(e) => setFilas(filas.map((x, k) => (k === n ? { ...x, clave: e.target.value } : x)))}
                aria-label={`Ingrediente ${n + 1}`}
                className={`${claseInput} min-w-0 flex-1`}
              >
                {preparaciones.length > 0 && (
                  <optgroup label="Preparaciones">
                    {preparaciones.map((p) => (
                      <option key={p.id} value={`p${p.id}`}>
                        {p.nombre}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Insumos">
                  {insumos.map((i) => (
                    <option key={i.id} value={`i${i.id}`}>
                      {i.nombre}
                    </option>
                  ))}
                </optgroup>
              </select>
              <input
                inputMode="decimal"
                value={f.cantidad}
                onChange={(e) => setFilas(filas.map((x, k) => (k === n ? { ...x, cantidad: e.target.value } : x)))}
                aria-label={`Cantidad de ${de?.nombre ?? "insumo"}`}
                placeholder="0"
                className={`${claseInput} w-24! shrink-0 text-right`}
              />
              <span className="w-6 text-sm text-stone-600">{de ? BASE[de.unidad] : ""}</span>
              <button onClick={() => setFilas(filas.filter((_, k) => k !== n))} className="rounded-lg px-2 py-2 text-xl text-stone-500 active:bg-stone-100" aria-label={`Quitar ${de?.nombre ?? "insumo"}`}>
                ×
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => agregar("i")} disabled={!libre("i")} className={claseBotonSecundario}>
          + Agregar insumo
        </button>
        {preparaciones.length > 0 && (
          <button onClick={() => agregar("p")} disabled={!libre("p")} className={claseBotonSecundario}>
            + Agregar preparación
          </button>
        )}
      </div>
      {r.repetido && <p className="text-sm text-red-700">Hay algo repetido en la receta.</p>}
    </>
  );
}

function HojaReceta({
  tipo,
  id,
  titulo,
  receta,
  estado,
  hacer,
  onCerrar,
}: {
  tipo: "producto" | "opcion";
  id: number;
  titulo: string;
  receta: Receta;
  estado: EstadoInventario;
  hacer: Hacer;
  onCerrar: () => void;
}) {
  const r = useReceta(receta, estado, tipo === "opcion");
  const guardar = async () => {
    if (!r.lista) return;
    const ok = await hacer({ accion: "receta.guardar", ...(tipo === "producto" ? { productoId: id } : { opcionId: id }), ...r.receta() });
    if (ok) onCerrar();
  };

  return (
    <Hoja
      titulo={`Receta: ${titulo}`}
      onCerrar={onCerrar}
      pie={
        <button onClick={() => void guardar()} disabled={!r.lista} className={`${claseBotonPrincipal} w-full`}>
          Guardar receta
        </button>
      }
    >
      <p className="text-sm text-stone-600">
        {tipo === "producto"
          ? "Lo que se gasta en UNA porción."
          : "Lo que esta opción agrega a la receta del platillo. Usa negativo para lo que quita (\"Sin pan\" = −1)."}
      </p>
      <FilasReceta r={r} />
      {r.costo > 0 && <p className="text-sm text-stone-600">Costo de insumos: {pesos(Math.round(r.costo))}</p>}
    </Hoja>
  );
}

function HojaPreparacion({ preparacion: p, estado, hacer, onCerrar }: { preparacion: Preparacion | null; estado: EstadoInventario; hacer: Hacer; onCerrar: () => void }) {
  const [nombre, setNombre] = useState(p?.nombre ?? "");
  const [unidad, setUnidad] = useState<Unidad>(p?.unidad ?? "g");
  const [rinde, setRinde] = useState(p ? num(p.rinde / GRANDE[p.unidad].factor, 4).replace(/,/g, "") : "");
  // Ni ella misma ni las que ya la llevan: se darían vueltas.
  const sin = useMemo(() => {
    const no = new Set(p ? [p.id] : []);
    for (let antes = -1; antes !== no.size; ) {
      antes = no.size;
      for (const x of estado.preparaciones) if (x.preparaciones.some((y) => no.has(y.preparacionId))) no.add(x.id);
    }
    return no;
  }, [p, estado.preparaciones]);
  const r = useReceta(p ?? { items: [], preparaciones: [] }, estado, false, sin);
  const sale = leerNumero(rinde);
  const lista = nombre.trim() !== "" && sale != null && sale > 0 && r.filas.length > 0 && r.lista;
  const guardar = async () => {
    if (!lista) return;
    if (await hacer({ accion: "preparacion.guardar", id: p?.id, nombre, unidad, rinde: sale * GRANDE[unidad].factor, ...r.receta() })) onCerrar();
  };

  return (
    <Hoja
      titulo={p ? `Preparación: ${p.nombre}` : "Nueva preparación"}
      onCerrar={onCerrar}
      pie={
        <button onClick={() => void guardar()} disabled={!lista} className={`${claseBotonPrincipal} w-full`}>
          Guardar preparación
        </button>
      }
    >
      <Campo etiqueta="Nombre">
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Carne de hamburguesa" maxLength={60} className={claseInput} />
      </Campo>
      <p className="text-sm font-semibold">¿Cómo se usa en los platillos?</p>
      <ElegirUnidad valor={unidad} onCambio={setUnidad} />
      <p className="pt-2 text-sm text-stone-600">Escribe la receta de una tanda completa, como la hacen en cocina.</p>
      <FilasReceta r={r} />
      <Campo etiqueta={`¿Cuánto sale de esa tanda? (${GRANDE[unidad].nombre})`}>
        <input inputMode="decimal" value={rinde} onChange={(e) => setRinde(e.target.value)} placeholder={unidad === "pieza" ? "30" : "5"} className={claseInput} />
      </Campo>
      {r.costo > 0 && sale != null && sale > 0 && (
        <p className="text-sm text-stone-600">
          La tanda cuesta {pesos(Math.round(r.costo))}. {costoGrande(r.costo / (sale * GRANDE[unidad].factor), unidad)}.
        </p>
      )}
      {p && (
        <div className="border-t border-stone-200 pt-3">
          {p.usadaEn.length > 0 ? (
            <p className="text-sm text-stone-600">Va en: {p.usadaEn.join(", ")}</p>
          ) : (
            <button
              onClick={async () => {
                if (await hacer({ accion: "preparacion.borrar", id: p.id })) onCerrar();
              }}
              className="min-h-11 text-sm font-semibold text-red-700 underline"
            >
              Borrar preparación
            </button>
          )}
        </div>
      )}
    </Hoja>
  );
}

// ---------- Recetas contra conteos ----------

const TITULO_AJUSTE: [Ajuste["estado"], string, string][] = [
  ["ajustar", "Conviene ajustar", "Quita la palomita a las recetas que sabes que están bien."],
  ["revisar", "Revisa esto primero", "La diferencia es demasiado grande para ser la receta: puede faltar una compra, una merma o la receta de otro platillo, o estar mal un conteo."],
  ["varia", "No es la receta", "Unas veces falta y otras sobra: más bien varían las porciones o los conteos."],
  ["piezas", "Por piezas", "Una receta no lleva 1.1 panes: si faltan, se tiran, se regalan o no se anotan."],
  ["cuadra", "Cuadran", "La diferencia es de menos de 5%."],
  ["conteos", "Faltan conteos", "Hacen falta dos conteos después del último cambio de su receta."],
];

function HojaAjustes({ hacer, onCerrar }: { hacer: Hacer; onCerrar: () => void }) {
  const [datos, setDatos] = useState<Ajustes | null>(null);
  const [error, setError] = useState(false);
  const calcular = useCallback(() => {
    fetch("/api/inventario?ajustes=1", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        setDatos(await r.json());
        setError(false);
      })
      .catch(() => setError(true));
  }, []);
  useEffect(() => {
    calcular();
  }, [calcular]);

  const sin = datos?.sinReceta ?? [];
  return (
    <Hoja titulo="Recetas contra conteos" onCerrar={onCerrar}>
      <p className="text-sm text-stone-600">Lo que las recetas dicen que se gastó, contra lo que de verdad se gastó según tus conteos. Nada cambia hasta que lo aceptes.</p>
      {error && (
        <div className="space-y-2">
          <p className="text-sm text-red-700">No se pudo calcular.</p>
          <button onClick={calcular} className={claseBotonSecundario}>
            Reintentar
          </button>
        </div>
      )}
      {!datos && !error && <p className="text-stone-500">Calculando…</p>}
      {datos && datos.ajustes.length === 0 && <p className="text-stone-500">Todavía no hay recetas que comparar.</p>}
      {sin.length > 0 && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          <b>
            Se {sin.length === 1 ? "vendió 1 platillo" : `vendieron ${sin.length} platillos`} sin receta
          </b>{" "}
          ({sin.slice(0, 5).map((p) => `${p.nombre} ×${p.piezas}`).join(", ")}
          {sin.length > 5 ? "…" : ""}). Si llevan los mismos insumos, su gasto se les está cargando a los demás: ponles receta antes de ajustar.
        </p>
      )}
      {datos &&
        TITULO_AJUSTE.map(([estado, titulo, ayuda]) => {
          const suyos = datos.ajustes.filter((a) => a.estado === estado);
          if (!suyos.length) return null;
          return (
            <section key={estado} className="space-y-2 pt-2">
              <h3 className="font-bold">{titulo}</h3>
              <p className="text-xs text-stone-600">{ayuda}</p>
              {estado === "conteos" ? (
                <p className="text-sm">{suyos.map((a) => a.nombre).join(", ")}</p>
              ) : (
                suyos.map((a) => <TarjetaAjuste key={a.insumoId} ajuste={a} hacer={hacer} onListo={calcular} />)
              )}
            </section>
          );
        })}
    </Hoja>
  );
}

function TarjetaAjuste({ ajuste: a, hacer, onListo }: { ajuste: Ajuste; hacer: Hacer; onListo: () => void }) {
  const [quitados, setQuitados] = useState<Set<string>>(new Set());
  const clave = (l: Ajuste["lugares"][number]) => `${l.tipo}${l.id}`;
  const elegidos = a.lugares.filter((l) => !quitados.has(clave(l)));
  const dif = a.real - a.segunRecetas;
  const pct = a.segunRecetas > 0 ? Math.round((Math.abs(dif) / a.segunRecetas) * 100) : null;
  const aplicar = async () => {
    const cambios = elegidos.map(({ tipo, id, cantidad, sugerida }) => ({ tipo, id, de: cantidad, a: sugerida }));
    if (await hacer({ accion: "receta.ajustar", insumoId: a.insumoId, cambios })) onListo();
  };
  return (
    <div className="space-y-2 rounded-xl p-3 ring-1 ring-stone-200">
      <p className="font-semibold">{a.nombre}</p>
      <p className="text-sm text-stone-700">
        Según las recetas {enGrande(a.segunRecetas, a.unidad)}; de verdad {enGrande(a.real, a.unidad)}
        {a.estado !== "cuadra" && (
          <span className={dif > 0 ? "text-red-700" : "text-amber-700"}>
            {" "}
            ({pct == null ? "" : `${pct}% `}
            {dif > 0 ? "de más" : "de menos"}
            {a.valorCentavos ? `, ${pesos(Math.abs(a.valorCentavos))}` : ""})
          </span>
        )}
      </p>
      {a.estado !== "cuadra" && a.platillos.length > 0 && (
        <p className="text-xs text-stone-600">Se fue en: {a.platillos.map((p) => `${p.nombre} ${Math.round(p.parte * 100)}%`).join(", ")}</p>
      )}
      {a.lugares.length > 0 && (
        <>
          <ul className="space-y-1">
            {a.lugares.map((l) => (
              <li key={clave(l)}>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!quitados.has(clave(l))}
                    onChange={() => {
                      const q = new Set(quitados);
                      if (!q.delete(clave(l))) q.add(clave(l));
                      setQuitados(q);
                    }}
                    className="h-5 w-5 shrink-0"
                  />
                  <span className="min-w-0 flex-1">{l.nombre}</span>
                  <span className="shrink-0 tabular-nums">
                    {num(l.cantidad)} → <b>{num(l.sugerida)}</b> {BASE[a.unidad]}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {a.periodos === 1 && <p className="text-xs text-amber-700">Sale de un solo periodo entre conteos. Con uno o dos conteos más es más confiable.</p>}
          <button onClick={() => void aplicar()} disabled={!elegidos.length} className={`${claseBotonSecundario} w-full`}>
            Cambiar {elegidos.length === 1 ? "la receta" : `las ${elegidos.length} recetas`} de {a.nombre}
          </button>
        </>
      )}
    </div>
  );
}

// ---------- Conteo físico ----------

// Un conteo de 40 insumos toma rato: lo capturado se guarda en el teléfono por si se recarga la página.
type BorradorConteo = { valores: Record<number, { texto: string; en: string }>; nota: string };
const CLAVE_BORRADOR = "comandas:conteo-borrador";
function leerBorrador(): BorradorConteo {
  try {
    const b = JSON.parse(localStorage.getItem(CLAVE_BORRADOR) ?? "null") as BorradorConteo | null;
    if (b && typeof b.valores === "object" && typeof b.nota === "string") return b;
  } catch {
    // sin almacenamiento o borrador dañado: se empieza vacío
  }
  return { valores: {}, nota: "" };
}
function guardarBorrador(b: BorradorConteo) {
  try {
    if (Object.keys(b.valores).length || b.nota) localStorage.setItem(CLAVE_BORRADOR, JSON.stringify(b));
    else localStorage.removeItem(CLAVE_BORRADOR);
  } catch {
    // sin almacenamiento: el conteo funciona igual, sólo no sobrevive a una recarga
  }
}

function ElegirUnidad({ valor, onCambio }: { valor: Unidad; onCambio: (u: Unidad) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {(["g", "ml", "pieza"] as Unidad[]).map((u) => (
        <button
          key={u}
          type="button"
          onClick={() => onCambio(u)}
          aria-pressed={valor === u}
          className={`rounded-xl px-2 py-3 text-sm font-semibold ${valor === u ? "bg-stone-900 text-stone-50" : "bg-superficie ring-1 ring-stone-300"}`}
        >
          {NOMBRE_UNIDAD[u]}
        </button>
      ))}
    </div>
  );
}

/** Lo que pasa al cambiar la unidad (ver cambiarUnidad en lib/inventario.ts). */
function AvisoCambioUnidad({ insumo, nueva }: { insumo: Insumo; nueva: Unidad }) {
  const antes = GRANDE[insumo.unidad].nombre;
  const despues = GRANDE[nueva].nombre;
  const mismoNumero = num(insumo.stock / GRANDE[insumo.unidad].factor, 3);
  return (
    <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
      Lo que hay queda igual pero en {despues} ({mismoNumero} {antes} → {mismoNumero} {despues}), igual el mínimo y el costo. Las recetas se quedan con su número (
      {BASE[insumo.unidad]} → {BASE[nueva]}): revísalas. Después haz un conteo para que la existencia quede bien.
    </p>
  );
}

/** Desde el conteo (admin y cocina): corregir la unidad sin abrir todo el insumo. */
function HojaUnidad({ insumo, hacer, onCerrar }: { insumo: Insumo; hacer: Hacer; onCerrar: () => void }) {
  const [unidad, setUnidad] = useState<Unidad>(insumo.unidad);
  const guardar = async () => {
    if (await hacer({ accion: "insumo.unidad", id: insumo.id, unidad })) onCerrar();
  };
  return (
    <Hoja
      titulo={`¿Cómo se mide ${insumo.nombre}?`}
      onCerrar={onCerrar}
      pie={
        <button onClick={() => void guardar()} disabled={unidad === insumo.unidad} className={`${claseBotonPrincipal} w-full`}>
          Cambiar unidad
        </button>
      }
    >
      <ElegirUnidad valor={unidad} onCambio={setUnidad} />
      {unidad !== insumo.unidad && <AvisoCambioUnidad insumo={insumo} nueva={unidad} />}
    </Hoja>
  );
}

export function ConteoFisico({ estado, hacer }: { estado: EstadoInventario; hacer: Hacer }) {
  const activos = estado.insumos.filter((i) => i.activo);
  // Esta sección sólo se ve en el navegador (el estado llega por fetch), así que se puede leer el borrador al iniciar.
  const [borrador, setBorrador] = useState<BorradorConteo>(leerBorrador);
  const { valores, nota } = borrador;
  const cambiar = (b: BorradorConteo) => {
    setBorrador(b);
    guardarBorrador(b);
  };
  const texto = (id: number) => valores[id]?.texto ?? "";
  const llenos = activos.filter((i) => texto(i.id).trim() !== "");
  const malos = llenos.filter((i) => {
    const n = leerNumero(texto(i.id));
    return n == null || n < 0;
  });
  const [unidadDe, setUnidadDe] = useState<Insumo | null>(null);
  const c = estado.ultimoConteo;
  const faltante = c ? c.filas.reduce((s, f) => s + (f.valorCentavos != null && f.valorCentavos < 0 ? f.valorCentavos : 0), 0) : 0;

  const guardar = async () => {
    if (!llenos.length || malos.length) return;
    const ok = await hacer({
      accion: "conteo",
      filas: llenos.map((i) => ({ insumoId: i.id, contado: leerNumero(texto(i.id))! * GRANDE[i.unidad].factor, contadoEn: valores[i.id].en })),
      nota: nota.trim() || undefined,
    });
    if (ok) cambiar({ valores: {}, nota: "" });
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-600">
        Cuenta lo que hay de verdad y escríbelo en cuanto lo cuentes. Al guardar, el sistema se ajusta y te muestra la diferencia contra lo que debería haber. Puedes contar sólo algunos (los vacíos no cambian).
      </p>
      <p className="text-sm text-stone-600">
        Se puede contar durante el servicio: lo que se venda después de escribir cada número se descuenta solo. Lo capturado se queda guardado en este teléfono hasta que guardes.
      </p>
      {activos.length === 0 ? (
        <p className="py-6 text-center text-stone-500">No hay insumos que contar.</p>
      ) : (
        <>
          {porZona(activos, estado.zonas).map((g) => (
            <section key={g.zona?.id ?? "sin-zona"} aria-label={`Contar: ${g.zona?.nombre ?? "Sin zona"}`}>
              <TituloZona
                zona={g.zona}
                hayZonas={estado.zonas.length > 0}
                detalle={`${g.insumos.filter((i) => texto(i.id).trim() !== "").length} de ${g.insumos.length}`}
              />
              <ul className="divide-y divide-stone-100 rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
                {g.insumos.map((i) => (
                    <li key={i.id} className="flex items-center gap-3 px-4 py-2">
                      {/* Sin "el sistema dice": se cuenta a ciegas, si no se copia el número. */}
                      <label htmlFor={`conteo-${i.id}`} className="min-w-0 flex-1 font-semibold">
                        {i.nombre}
                      </label>
                      <input
                        id={`conteo-${i.id}`}
                        inputMode="decimal"
                        value={texto(i.id)}
                        onChange={(e) => {
                          const resto = { ...valores };
                          if (e.target.value.trim() === "") delete resto[i.id];
                          else resto[i.id] = { texto: e.target.value, en: new Date().toISOString() };
                          cambiar({ valores: resto, nota });
                        }}
                        placeholder="—"
                        className={`${claseInput} w-24! shrink-0 text-right`}
                      />
                      <button
                        type="button"
                        onClick={() => setUnidadDe(i)}
                        aria-label={`Cambiar unidad: ${i.nombre} (${GRANDE[i.unidad].nombre})`}
                        className="min-h-10 w-10 shrink-0 text-left text-sm text-stone-600 underline decoration-dotted underline-offset-4"
                      >
                        {GRANDE[i.unidad].nombre}
                      </button>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
          <Campo etiqueta="Nota (opcional)">
            <input value={nota} maxLength={200} onChange={(e) => cambiar({ valores, nota: e.target.value })} placeholder="Conteo semanal, cierre de mes…" className={claseInput} />
          </Campo>
          {malos.length > 0 && <p className="text-sm text-red-700">Revisa: {malos.map((i) => i.nombre).join(", ")}</p>}
          <button onClick={() => void guardar()} disabled={!llenos.length || malos.length > 0} className={`${claseBotonPrincipal} w-full`}>
            Guardar conteo ({llenos.length} insumo{llenos.length === 1 ? "" : "s"})
          </button>
        </>
      )}

      {unidadDe && <HojaUnidad key={unidadDe.id} insumo={unidadDe} hacer={hacer} onCerrar={() => setUnidadDe(null)} />}

      {c && (
        <section aria-label="Último conteo" className="rounded-2xl bg-superficie p-4 shadow-sm ring-1 ring-stone-200">
          <h3 className="font-bold">Último conteo</h3>
          <p className="text-sm text-stone-500">
            {new Date(c.creadoEn).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}
            {c.empleado ? ` · ${c.empleado}` : ""}
            {c.nota ? ` · ${c.nota}` : ""}
          </p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr>
                  <th className="py-1 font-semibold">Insumo</th>
                  <th className="py-1 text-right font-semibold">Sistema</th>
                  <th className="py-1 text-right font-semibold">Contado</th>
                  <th className="py-1 text-right font-semibold">Diferencia</th>
                  <th className="py-1 text-right font-semibold">Vale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {c.filas.map((f) => (
                  <tr key={f.insumoId}>
                    <td className="py-1.5">
                      {f.nombre}
                      {f.vendidoAlContar > 0 && <span className="block text-xs text-stone-500">ya descontado lo vendido al contar: {enGrande(f.vendidoAlContar, f.unidad)}</span>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{enGrande(f.teorico, f.unidad)}</td>
                    <td className="py-1.5 text-right tabular-nums">{enGrande(f.contado, f.unidad)}</td>
                    <td className={`py-1.5 text-right font-semibold tabular-nums ${f.diferencia < 0 ? "text-red-700" : f.diferencia > 0 ? "text-green-700" : ""}`}>
                      {f.diferencia > 0 ? "+" : ""}
                      {enGrande(f.diferencia, f.unidad)}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{f.valorCentavos == null ? "—" : pesos(f.valorCentavos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {faltante < 0 && <p className="mt-2 font-semibold text-red-700">Faltante en este conteo: {pesos(-faltante)}</p>}
        </section>
      )}
    </div>
  );
}
