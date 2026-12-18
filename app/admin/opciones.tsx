"use client";

import { useMemo, useState } from "react";
import type { AdminGrupo, AdminOpcion, EstadoAdmin } from "@/lib/admin";
import { pesos } from "../mesero/almacen";
import { normalizar } from "../mesero/menu";
import { aCentavos, aTextoPesos, BotonConfirmar, Campo, claseBotonPrincipal, claseBotonSecundario, claseInput, Hoja, Interruptor, type Hacer } from "./ui";

const regla = (g: { minimo: number; maximo: number }) =>
  g.maximo === 1
    ? g.minimo === 1
      ? "Obligatorio · elige 1"
      : "Opcional · máximo 1"
    : g.minimo === 0
      ? `Opcional · hasta ${g.maximo}`
      : `Elige de ${g.minimo} a ${g.maximo}`;

/** Grupos de opciones: Tamaño (Chica/Grande), Salsa, Término… */
export function Opciones({ estado, hacer }: { estado: EstadoAdmin; hacer: Hacer }) {
  const [grupo, setGrupo] = useState<AdminGrupo | "nuevo" | null>(null);
  const [opcion, setOpcion] = useState<{ grupoId: number; opcion: AdminOpcion | null } | null>(null);

  const [busqueda, setBusqueda] = useState("");

  const usadoEn = (gid: number) => estado.productos.filter((p) => p.activo && p.grupos.includes(gid)).map((p) => p.nombre);

  // Busca en el nombre del grupo, en sus opciones y en los platillos que lo usan. Si coincide el
  // grupo (o un platillo), se ve completo; si sólo coinciden opciones, se ven sólo ésas.
  const visibles = useMemo(() => {
    const palabras = normalizar(busqueda).split(/\s+/).filter(Boolean);
    if (!palabras.length) return estado.grupos.map((g) => ({ grupo: g, opciones: g.opciones, completo: true }));
    const coincide = (texto: string) => {
      const t = normalizar(texto);
      return palabras.every((w) => t.includes(w));
    };
    return estado.grupos.flatMap((g) => {
      const platillos = estado.productos.filter((p) => p.grupos.includes(g.id)).map((p) => p.nombre);
      if (coincide(`${g.nombre} ${platillos.join(" ")}`)) return [{ grupo: g, opciones: g.opciones, completo: true }];
      const opciones = g.opciones.filter((o) => coincide(`${g.nombre} ${o.nombre}`));
      return opciones.length ? [{ grupo: g, opciones, completo: false }] : [];
    });
  }, [estado.grupos, estado.productos, busqueda]);

  return (
    <section>
      <div className="flex items-start gap-3">
        <p className="flex-1 text-sm text-stone-600">
          Lo que el mesero elige al pedir. Para que un platillo pida un grupo, márcalo en el platillo.
        </p>
        <button onClick={() => setGrupo("nuevo")} className={`${claseBotonPrincipal} shrink-0`}>
          + Grupo
        </button>
      </div>

      <input
        type="search"
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        placeholder="Buscar grupo, opción o platillo…"
        aria-label="Buscar opciones"
        className={`${claseInput} mt-3`}
      />
      {busqueda.trim() && !visibles.length && <p className="mt-4 text-stone-500">Nada coincide con “{busqueda.trim()}”.</p>}

      <ul className="mt-4 space-y-4">
        {visibles.map(({ grupo: g, opciones, completo }) => {
          const usos = usadoEn(g.id);
          const activas = g.opciones.filter((o) => o.activa).length;
          return (
            <li key={g.id} className="rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
              <button onClick={() => setGrupo(g)} className="w-full px-4 pt-3 text-left" aria-label={`Editar grupo ${g.nombre}`}>
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-lg font-bold">{g.nombre}</span>
                  <span className="text-sm text-stone-500">{regla(g)}</span>
                </span>
                <span className="block text-xs text-stone-500">
                  {usos.length ? `En: ${usos.slice(0, 4).join(", ")}${usos.length > 4 ? ` y ${usos.length - 4} más` : ""}` : "No lo usa ningún platillo"}
                </span>
              </button>
              {activas < g.minimo && (
                <p className="mx-4 mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                  Necesita al menos {g.minimo} opción(es) disponibles; si no, esos platillos no se pueden pedir.
                </p>
              )}
              <ul className="mt-2 divide-y divide-stone-100 border-t border-stone-100">
                {opciones.map((o) => (
                  <li key={o.id} className="flex items-center gap-3 px-4 py-2">
                    <button onClick={() => setOpcion({ grupoId: g.id, opcion: o })} className="min-w-0 flex-1 py-1 text-left" aria-label={`Editar opción ${o.nombre}`}>
                      <span className={`font-medium ${o.activa ? "" : "text-stone-400 line-through"}`}>{o.nombre}</span>
                      {o.precioExtraCentavos > 0 && <span className="ml-2 text-sm text-stone-500">+{pesos(o.precioExtraCentavos)}</span>}
                    </button>
                    <Interruptor
                      encendido={o.activa}
                      si="Hay"
                      no="No hay"
                      etiqueta={`${g.nombre} ${o.nombre}`}
                      onClick={() => void hacer({ accion: "opcion.activa", id: o.id, activa: !o.activa })}
                    />
                  </li>
                ))}
              </ul>
              {!completo && g.opciones.length > opciones.length && (
                <p className="border-t border-stone-100 px-4 py-2 text-xs text-stone-500">
                  {g.opciones.length - opciones.length} opción(es) más que no coinciden con la búsqueda.
                </p>
              )}
              <button onClick={() => setOpcion({ grupoId: g.id, opcion: null })} className="w-full border-t border-stone-100 px-4 py-3 text-left font-semibold text-orange-700 active:bg-orange-50">
                + Opción en {g.nombre}
              </button>
            </li>
          );
        })}
      </ul>

      {grupo && <FormGrupo key={grupo === "nuevo" ? "nuevo" : grupo.id} grupo={grupo === "nuevo" ? null : grupo} hacer={hacer} onCerrar={() => setGrupo(null)} />}
      {opcion && (
        <FormOpcion
          key={opcion.opcion?.id ?? `nueva-${opcion.grupoId}`}
          grupoId={opcion.grupoId}
          grupoNombre={estado.grupos.find((g) => g.id === opcion.grupoId)?.nombre ?? ""}
          opcion={opcion.opcion}
          hacer={hacer}
          onCerrar={() => setOpcion(null)}
        />
      )}
    </section>
  );
}

const PRESETS = [
  { texto: "Obligatorio, una", minimo: 1, maximo: 1 },
  { texto: "Opcional, una", minimo: 0, maximo: 1 },
  { texto: "Opcional, varias", minimo: 0, maximo: 5 },
];

function FormGrupo({ grupo, hacer, onCerrar }: { grupo: AdminGrupo | null; hacer: Hacer; onCerrar: () => void }) {
  const [nombre, setNombre] = useState(grupo?.nombre ?? "");
  const [minimo, setMinimo] = useState(grupo?.minimo ?? 1);
  const [maximo, setMaximo] = useState(grupo?.maximo ?? 1);
  const valido = nombre.trim() !== "" && minimo >= 0 && maximo >= 1 && minimo <= maximo;

  async function guardar() {
    if (valido && (await hacer({ accion: "grupo.guardar", id: grupo?.id, nombre, minimo, maximo }))) onCerrar();
  }

  return (
    <Hoja
      titulo={grupo ? `Grupo: ${grupo.nombre}` : "Nuevo grupo de opciones"}
      onCerrar={onCerrar}
      pie={
        <>
          {grupo && (
            <BotonConfirmar
              texto="Borrar"
              pregunta="Se borra el grupo y sus opciones; esto no se puede deshacer. Si algún platillo lo usa, o si alguna opción ya se vendió, no se va a poder."
              onConfirmar={async () => {
                if (await hacer({ accion: "grupo.borrar", id: grupo.id })) onCerrar();
              }}
            />
          )}
          <span className="flex-1" />
          <button onClick={onCerrar} className={claseBotonSecundario}>
            Cancelar
          </button>
          <button onClick={() => void guardar()} disabled={!valido} className={claseBotonPrincipal}>
            Guardar
          </button>
        </>
      }
    >
      <Campo etiqueta="Nombre" ayuda="Lo ve el mesero y sale en el ticket: “Tamaño”, “Salsa”, “Término”.">
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} className={claseInput} autoFocus={!grupo} />
      </Campo>
      <div>
        <span className="mb-1 block text-sm font-semibold text-stone-700">¿Cuántas se eligen?</span>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.texto}
              onClick={() => (setMinimo(p.minimo), setMaximo(p.maximo))}
              aria-pressed={minimo === p.minimo && maximo === p.maximo}
              className={`rounded-full px-4 py-2 text-sm font-semibold ring-1 ${
                minimo === p.minimo && maximo === p.maximo ? "bg-stone-900 text-stone-50 ring-stone-900" : "ring-stone-300 active:bg-stone-100"
              }`}
            >
              {p.texto}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Campo etiqueta="Mínimo" ayuda="0 = opcional">
          <input type="number" min={0} max={20} value={minimo} onChange={(e) => setMinimo(Number(e.target.value))} className={claseInput} />
        </Campo>
        <Campo etiqueta="Máximo">
          <input type="number" min={1} max={20} value={maximo} onChange={(e) => setMaximo(Number(e.target.value))} className={claseInput} />
        </Campo>
      </div>
      {minimo > maximo && <p className="text-sm text-red-700">El mínimo no puede ser mayor que el máximo.</p>}
    </Hoja>
  );
}

function FormOpcion({
  grupoId,
  grupoNombre,
  opcion,
  hacer,
  onCerrar,
}: {
  grupoId: number;
  grupoNombre: string;
  opcion: AdminOpcion | null;
  hacer: Hacer;
  onCerrar: () => void;
}) {
  const [nombre, setNombre] = useState(opcion?.nombre ?? "");
  const [extra, setExtra] = useState(opcion ? aTextoPesos(opcion.precioExtraCentavos) : "0");
  const centavos = aCentavos(extra || "0");
  const valido = nombre.trim() !== "" && centavos !== null;

  async function guardar() {
    if (valido && (await hacer({ accion: "opcion.guardar", id: opcion?.id, grupoId, nombre, precioExtraCentavos: centavos }))) onCerrar();
  }

  return (
    <Hoja
      titulo={opcion ? `${grupoNombre}: ${opcion.nombre}` : `Nueva opción en ${grupoNombre}`}
      onCerrar={onCerrar}
      pie={
        <>
          {opcion && (
            <BotonConfirmar
              texto="Borrar"
              pregunta="Esto no se puede deshacer. Si ya se vendió alguna vez con esta opción, no se va a poder; usa “No hay” en vez de borrarla."
              onConfirmar={async () => {
                if (await hacer({ accion: "opcion.borrar", id: opcion.id })) onCerrar();
              }}
            />
          )}
          <span className="flex-1" />
          <button onClick={onCerrar} className={claseBotonSecundario}>
            Cancelar
          </button>
          <button onClick={() => void guardar()} disabled={!valido} className={claseBotonPrincipal}>
            Guardar
          </button>
        </>
      }
    >
      <Campo etiqueta="Nombre">
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} className={claseInput} autoFocus />
      </Campo>
      <Campo etiqueta="Cuesta extra (pesos)" ayuda="0 si no cambia el precio. Se suma al precio del platillo.">
        <input value={extra} onChange={(e) => setExtra(e.target.value)} inputMode="decimal" className={`${claseInput} ${centavos === null ? "border-red-500" : ""}`} />
      </Campo>
    </Hoja>
  );
}
