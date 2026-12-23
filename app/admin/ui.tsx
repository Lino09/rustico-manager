"use client";

import { useState, type ReactNode } from "react";
import type { Accion } from "@/lib/admin";
import { useEscape } from "@/lib/use-escape";

/** Ejecuta una acción en el servidor; true si se guardó. Los errores los muestra la app. */
export type Hacer = (a: Accion) => Promise<boolean>;

export const claseInput =
  "w-full rounded-xl border border-stone-300 bg-superficie px-3 py-3 text-base placeholder:text-stone-400 focus:border-orange-500 focus:outline-none";
export const claseBotonPrincipal =
  "rounded-xl bg-orange-700 px-5 py-3 font-semibold text-white active:bg-orange-800 disabled:bg-stone-300";
export const claseBotonSecundario =
  "rounded-xl px-4 py-3 font-semibold text-stone-700 ring-1 ring-stone-300 active:bg-stone-100 disabled:opacity-50";

/** "120", "$120", "120.50" → centavos. null si no es un precio válido. */
export function aCentavos(texto: string): number | null {
  const limpio = texto.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(limpio)) return null;
  return Math.round(Number(limpio) * 100);
}
/** Centavos → texto editable ("120" o "120.50"). */
export const aTextoPesos = (c: number) => (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2));

/** Ventana para editar: hoja desde abajo en el teléfono, centrada en pantallas grandes. */
export function Hoja({
  titulo,
  onCerrar,
  children,
  pie,
  ancha = false,
}: {
  titulo: string;
  onCerrar: () => void;
  children: ReactNode;
  pie?: ReactNode;
  /** Para contenido en dos columnas (p. ej. un corte de caja). */
  ancha?: boolean;
}) {
  useEscape(onCerrar);
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end bg-black/40 sm:items-center sm:justify-center sm:p-6" onClick={onCerrar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-superficie sm:rounded-3xl ${ancha ? "sm:max-w-3xl" : "sm:max-w-lg"}`}
      >
        <div className="flex items-center gap-3 border-b border-stone-100 px-5 py-4">
          <h2 className="flex-1 text-xl font-bold">{titulo}</h2>
          <button onClick={onCerrar} className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-2xl leading-none text-stone-500 active:bg-stone-100" aria-label="Cerrar">
            ×
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">{children}</div>
        {pie && <div className="flex flex-wrap gap-2 border-t border-stone-100 p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">{pie}</div>}
      </div>
    </div>
  );
}

export function Campo({ etiqueta, ayuda, children }: { etiqueta: string; ayuda?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-stone-700">{etiqueta}</span>
      {children}
      {ayuda && <span className="mt-1 block text-xs text-stone-500">{ayuda}</span>}
    </label>
  );
}

/** Botón "Hay / Agotado" y similares: verde encendido, rojo apagado. */
export function Interruptor({
  encendido,
  si,
  no,
  onClick,
  etiqueta,
  neutral = false,
}: {
  encendido: boolean;
  si: string;
  no: string;
  onClick: () => void;
  etiqueta: string;
  /** Para elegir entre dos clases parejas (ninguna es "buena" ni "mala"): sin rojo de alarma. */
  neutral?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={encendido}
      aria-label={`${etiqueta}: ${encendido ? si : no}`}
      className={`min-w-24 shrink-0 rounded-full px-3 py-2 text-sm font-bold ${
        neutral
          ? encendido
            ? "bg-sky-100 text-sky-800 active:bg-sky-200"
            : "bg-amber-100 text-amber-900 active:bg-amber-200"
          : encendido
            ? "bg-green-100 text-green-800 active:bg-green-200"
            : "bg-red-700 text-white active:bg-red-800"
      }`}
    >
      {encendido ? si : no}
    </button>
  );
}

/** Para acciones que cuestan deshacer: el primer toque pregunta, el segundo hace. */
export function BotonConfirmar({
  texto,
  pregunta,
  onConfirmar,
  peligro = true,
}: {
  texto: string;
  pregunta: string;
  onConfirmar: () => void;
  peligro?: boolean;
}) {
  const [armado, setArmado] = useState(false);
  return armado ? (
    <span className="flex w-full flex-wrap items-center gap-2">
      <span className="flex-1 text-sm text-stone-700">{pregunta}</span>
      <button onClick={() => setArmado(false)} className={claseBotonSecundario}>
        No
      </button>
      <button onClick={onConfirmar} className={`rounded-xl px-4 py-3 font-semibold ${peligro ? "bg-red-700 text-white active:bg-red-800" : "bg-stone-900 text-stone-50"}`}>
        Sí, {texto.toLowerCase()}
      </button>
    </span>
  ) : (
    <button
      onClick={() => setArmado(true)}
      className={peligro ? "rounded-xl px-4 py-3 font-semibold text-red-700 ring-1 ring-red-200 active:bg-red-50" : claseBotonSecundario}
    >
      {texto}
    </button>
  );
}

/**
 * Lista con orden manual, renombrar, ocultar y agregar. La usan categorías y mesas.
 */
export function ListaOrdenable({
  items,
  nombreNuevo,
  placeholder,
  detalle,
  onGuardar,
  onActiva,
  onMover,
  bebida,
  onBorrar,
  extra,
}: {
  items: { id: number; nombre: string; activa: boolean }[];
  nombreNuevo: string;
  placeholder: string;
  detalle?: (id: number) => string | null;
  onGuardar: (id: number | undefined, nombre: string) => Promise<boolean>;
  onActiva: (id: number, activa: boolean) => void;
  onMover: (id: number, hacia: -1 | 1) => void;
  /** Sólo categorías: marcar cuáles son bebida (su ticket sale en caja, no en cocina). */
  bebida?: { es: (id: number) => boolean; onCambiar: (id: number, esBebida: boolean) => void };
  /** Si se da, al editar una fila aparece "Borrar" para quitarla para siempre. */
  onBorrar?: (id: number) => Promise<boolean>;
  /** Algo más en la fila, junto a los interruptores (p. ej. qué incluye una categoría). */
  extra?: (id: number) => ReactNode;
}) {
  const [editando, setEditando] = useState<{ id: number; nombre: string } | null>(null);
  const [nuevo, setNuevo] = useState("");

  return (
    <div>
      <ul className="divide-y divide-stone-100 rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
        {items.map((it, i) => (
          <li key={it.id} className={`px-3 py-2 ${it.activa ? "" : "bg-stone-50"}`}>
            <div className={`flex gap-2 ${bebida ? "items-start" : "items-center"}`}>
              <span className="-ml-1 flex shrink-0">
                <button onClick={() => onMover(it.id, -1)} disabled={i === 0} className="h-11 w-10 rounded-lg text-stone-500 active:bg-stone-100 disabled:opacity-20" aria-label={`Subir ${it.nombre}`}>
                  ▲
                </button>
                <button
                  onClick={() => onMover(it.id, 1)}
                  disabled={i === items.length - 1}
                  className="h-11 w-10 rounded-lg text-stone-500 active:bg-stone-100 disabled:opacity-20"
                  aria-label={`Bajar ${it.nombre}`}
                >
                  ▼
                </button>
              </span>
              {editando?.id === it.id ? (
                <div className="flex flex-1 flex-col gap-2 py-1">
                  <form
                    className="flex gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (await onGuardar(it.id, editando.nombre)) setEditando(null);
                    }}
                  >
                    <input autoFocus value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} className={claseInput} aria-label="Nombre" />
                    <button className={claseBotonPrincipal}>Guardar</button>
                  </form>
                  {onBorrar && (
                    <BotonConfirmar
                      texto="Borrar"
                      pregunta="Esto no se puede deshacer. Si todavía se usa en algo, no se va a poder."
                      onConfirmar={async () => {
                        if (await onBorrar(it.id)) setEditando(null);
                      }}
                    />
                  )}
                </div>
              ) : (
                <button onClick={() => setEditando({ id: it.id, nombre: it.nombre })} className="min-w-0 flex-1 py-2 text-left">
                  <span className={`block font-semibold ${it.activa ? "" : "text-stone-400 line-through"}`}>{it.nombre}</span>
                  {detalle?.(it.id) && <span className="block text-xs text-stone-500">{detalle(it.id)}</span>}
                </button>
              )}
              {editando?.id !== it.id && !bebida && (
                <Interruptor encendido={it.activa} si="Visible" no="Oculta" etiqueta={it.nombre} onClick={() => onActiva(it.id, !it.activa)} />
              )}
            </div>
            {editando?.id !== it.id && bebida && (
              <div className="ml-9 mt-2 flex flex-wrap gap-2">
                <Interruptor
                  encendido={bebida.es(it.id)}
                  si="Bebida"
                  no="Comida"
                  neutral
                  etiqueta={`${it.nombre}: bebida`}
                  onClick={() => bebida.onCambiar(it.id, !bebida.es(it.id))}
                />
                <Interruptor encendido={it.activa} si="Visible" no="Oculta" etiqueta={it.nombre} onClick={() => onActiva(it.id, !it.activa)} />
                {extra?.(it.id)}
              </div>
            )}
          </li>
        ))}
      </ul>
      <form
        className="mt-3 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (nuevo.trim() && (await onGuardar(undefined, nuevo))) setNuevo("");
        }}
      >
        <input value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder={placeholder} className={claseInput} aria-label={nombreNuevo} />
        <button disabled={!nuevo.trim()} className={claseBotonPrincipal}>
          Agregar
        </button>
      </form>
    </div>
  );
}
