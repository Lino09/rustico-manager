"use client";

import { useState } from "react";
import { MAX_AVISO, type Aviso, type EstadoBackstage, type ImpresoraAviso, type PersonaAviso } from "@/lib/backstage-tipos";
import { hora } from "@/lib/formato";
import { claseBotonPrincipal, claseInput } from "../admin/ui";

export type EnviarAviso = (a: { texto: string; empleadoIds: number[]; impresoras: ImpresoraAviso[] }) => Promise<string | null>;

const GRUPOS: { rol: string; titulo: string }[] = [
  { rol: "mesero", titulo: "Meseros" },
  { rol: "caja", titulo: "Caja" },
  { rol: "cocina", titulo: "Cocina" },
  { rol: "admin", titulo: "Administradores" },
];

const claseChip = (activo: boolean) =>
  `min-h-10 rounded-full px-3.5 text-sm font-semibold ring-1 transition-colors ${
    activo ? "bg-[#7c3aed] text-white ring-[#7c3aed]" : "bg-superficie text-stone-700 ring-stone-300 active:bg-stone-100"
  }`;

/** Por grupo: un botón "Todos" y uno por persona. Se puede elegir a cualquiera, de cualquier grupo. */
function Personas({ personas, elegidos, cambiar }: { personas: PersonaAviso[]; elegidos: Set<number>; cambiar: (s: Set<number>) => void }) {
  return (
    <div className="space-y-3">
      {GRUPOS.map(({ rol, titulo }) => {
        const del = personas.filter((p) => p.rol === rol);
        if (!del.length) return null;
        const todos = del.every((p) => elegidos.has(p.id));
        const alternar = (ids: number[], poner: boolean) => {
          const s = new Set(elegidos);
          for (const id of ids) if (poner) s.add(id);
          else s.delete(id);
          cambiar(s);
        };
        return (
          <fieldset key={rol} className="flex flex-wrap items-center gap-2">
            <legend className="mb-1.5 text-xs font-bold uppercase tracking-wide text-stone-500">{titulo}</legend>
            {del.length > 1 && (
              <button type="button" aria-pressed={todos} onClick={() => alternar(del.map((p) => p.id), !todos)} className={claseChip(todos)}>
                Todos ({del.length})
              </button>
            )}
            {del.map((p) => (
              <button key={p.id} type="button" aria-pressed={elegidos.has(p.id)} onClick={() => alternar([p.id], !elegidos.has(p.id))} className={claseChip(elegidos.has(p.id))}>
                {p.nombre}
              </button>
            ))}
          </fieldset>
        );
      })}
    </div>
  );
}

function Impresoras({ estado, elegidas, cambiar }: { estado: EstadoBackstage; elegidas: Set<ImpresoraAviso>; cambiar: (s: Set<ImpresoraAviso>) => void }) {
  if (!estado.impresoras.configurada) return <p className="text-sm text-stone-500">No hay impresora configurada: sólo se puede mandar a pantallas.</p>;
  const opciones: { valor: ImpresoraAviso; texto: string }[] = estado.impresoras.cajaAparte
    ? [
        { valor: "cocina", texto: "Cocina" },
        { valor: "caja", texto: "Caja" },
      ]
    : [{ valor: "cocina", texto: "Imprimir (cocina y caja comparten impresora)" }];
  return (
    <div className="flex flex-wrap gap-2">
      {opciones.map((o) => {
        const activo = elegidas.has(o.valor);
        return (
          <button
            key={o.valor}
            type="button"
            aria-pressed={activo}
            onClick={() => {
              const s = new Set(elegidas);
              if (activo) s.delete(o.valor);
              else s.add(o.valor);
              cambiar(s);
            }}
            className={claseChip(activo)}
          >
            🖨 {o.texto}
          </button>
        );
      })}
    </div>
  );
}

/** Quién ya dio "Enterado" (verde, con la hora) y quién no (ámbar). */
function Destinos({ a, zona }: { a: Aviso; zona: string }) {
  if (!a.destinos.length) return null;
  const leidos = a.destinos.filter((d) => d.leidoEn).length;
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      <span className={`text-xs font-semibold ${leidos === a.destinos.length ? "text-emerald-700" : "text-amber-700"}`}>
        {leidos} de {a.destinos.length} enterados:
      </span>
      {a.destinos.map((d) => (
        <span
          key={d.empleadoId}
          title={d.leidoEn ? `Enterado a las ${hora(d.leidoEn, zona)}` : "Sin leer"}
          className={`rounded-full px-2 py-0.5 text-xs ${d.leidoEn ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}
        >
          {d.leidoEn ? "✓" : "…"} {d.nombre}
          {d.leidoEn ? ` ${hora(d.leidoEn, zona)}` : ""}
        </span>
      ))}
    </div>
  );
}

const NOMBRE_IMPRESORA: Record<ImpresoraAviso, string> = { cocina: "cocina", caja: "caja" };

export function Avisos({ estado, enviar }: { estado: EstadoBackstage; enviar: EnviarAviso }) {
  const [texto, setTexto] = useState("");
  const [personas, setPersonas] = useState<Set<number>>(new Set());
  const [impresoras, setImpresoras] = useState<Set<ImpresoraAviso>>(new Set());
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<{ texto: string; error: boolean } | null>(null);

  // Alguien que ya no está activo no cuenta (lo dieron de baja con la página abierta).
  const elegidos = estado.personas.filter((p) => personas.has(p.id));
  const impresorasValidas = estado.impresoras.configurada ? [...impresoras].filter((i) => estado.impresoras.cajaAparte || i === "cocina") : [];
  const sinDestino = !elegidos.length && !impresorasValidas.length;

  const mandar = async () => {
    setEnviando(true);
    setMensaje(null);
    const error = await enviar({ texto: texto.trim(), empleadoIds: elegidos.map((p) => p.id), impresoras: impresorasValidas });
    setEnviando(false);
    if (error) return setMensaje({ texto: error, error: true });
    setTexto("");
    const partes = [
      elegidos.length ? `en la pantalla de ${elegidos.length === 1 ? elegidos[0].nombre : `${elegidos.length} personas`}` : "",
      impresorasValidas.length ? "imprimiéndose" : "",
    ].filter(Boolean);
    setMensaje({ texto: `Enviado: ${partes.join(" y ")}.`, error: false });
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void mandar();
        }}
        className="space-y-4 rounded-2xl bg-superficie p-4 ring-1 ring-stone-200"
      >
        <p className="text-sm text-stone-600">
          Sale arriba, en amarillo, en la pantalla de cada persona que elijas, hasta que toque &quot;Enterado&quot;. Aquí ves quién ya lo leyó.
        </p>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold">Aviso</span>
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            maxLength={MAX_AVISO}
            rows={3}
            placeholder="Ej.: Se acabó el cambio de $500, cobren con tarjeta si se puede"
            className={claseInput}
          />
          <span className="block text-right text-xs text-stone-500">
            {texto.length}/{MAX_AVISO}
          </span>
        </label>
        <div>
          <p className="mb-2 text-sm font-semibold">En la pantalla de</p>
          <Personas personas={estado.personas} elegidos={personas} cambiar={setPersonas} />
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold">En la impresora</p>
          <Impresoras estado={estado} elegidas={impresoras} cambiar={setImpresoras} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-stone-100 pt-3">
          {sinDestino && <span className="text-sm text-stone-500">Elige a quién le sale o en qué impresora</span>}
          <button type="submit" disabled={enviando || !texto.trim() || sinDestino} className={claseBotonPrincipal}>
            {enviando ? "Enviando…" : "Enviar"}
          </button>
        </div>
        {mensaje && (
          <p role={mensaje.error ? "alert" : "status"} className={`text-sm font-semibold ${mensaje.error ? "text-red-700" : "text-emerald-700"}`}>
            {mensaje.texto}
          </p>
        )}
      </form>

      <section aria-label="Avisos enviados" className="space-y-2">
        <h2 className="font-bold">Últimos avisos</h2>
        {estado.avisos.length === 0 ? (
          <p className="text-stone-500">Todavía no se ha mandado ninguno.</p>
        ) : (
          <ul className="divide-y divide-stone-100 rounded-2xl bg-superficie ring-1 ring-stone-200">
            {estado.avisos.map((a) => (
              <li key={a.id} className="space-y-0.5 px-4 py-3">
                <p className="whitespace-pre-wrap font-medium">{a.texto}</p>
                <p className="text-xs text-stone-500">
                  {hora(a.creadoEn, estado.zona)} · {a.de}
                  {a.paraTexto ? ` → ${a.paraTexto}` : ""}
                  {a.impresoras.length ? ` · 🖨 ${a.impresoras.map((i) => NOMBRE_IMPRESORA[i]).join(" y ")}` : ""}
                </p>
                <Destinos a={a} zona={estado.zona} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
