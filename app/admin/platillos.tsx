"use client";

import { useMemo, useState } from "react";
import type { AdminGrupo, AdminProducto, EstadoAdmin } from "@/lib/admin";
import { pesos } from "../mesero/almacen";
import { normalizar } from "../mesero/menu";
import {
  aCentavos,
  aTextoPesos,
  BotonConfirmar,
  Campo,
  claseBotonPrincipal,
  claseBotonSecundario,
  claseInput,
  Hoja,
  Interruptor,
  type Hacer,
} from "./ui";

const FUERA = -1; // filtro "Fuera del menú"

export function Platillos({ estado, hacer }: { estado: EstadoAdmin; hacer: Hacer }) {
  const [busqueda, setBusqueda] = useState("");
  const [filtro, setFiltro] = useState<number | null>(null);
  const [editando, setEditando] = useState<AdminProducto | "nuevo" | null>(null);

  const categoria = useMemo(() => new Map(estado.categorias.map((c) => [c.id, c])), [estado.categorias]);
  const grupo = useMemo(() => new Map(estado.grupos.map((g) => [g.id, g])), [estado.grupos]);

  const visibles = useMemo(() => {
    const q = normalizar(busqueda);
    return estado.productos.filter((p) => {
      if (q) {
        const texto = normalizar(`${p.nombre} ${p.codigo} ${p.descripcion ?? ""}`);
        return q.split(/\s+/).every((w) => texto.includes(w));
      }
      if (filtro === FUERA) return !p.activo;
      if (!p.activo) return false;
      return filtro == null || p.categoriaId === filtro;
    });
  }, [estado.productos, busqueda, filtro]);

  const agotados = estado.productos.filter((p) => p.activo && p.agotado).length;
  const fuera = estado.productos.filter((p) => !p.activo).length;

  return (
    <section>
      <div className="flex gap-2">
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar platillo o código…"
          aria-label="Buscar platillo"
          className={claseInput}
        />
        <button onClick={() => setEditando("nuevo")} className={`${claseBotonPrincipal} shrink-0`}>
          + Platillo
        </button>
      </div>

      {agotados > 0 && !busqueda && (
        <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
          Hoy agotados: <strong>{estado.productos.filter((p) => p.activo && p.agotado).map((p) => p.nombre).join(", ")}</strong>
        </p>
      )}

      {!busqueda.trim() && (
        <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Filtrar por categoría">
          {[
            { id: null as number | null, nombre: "Todo" },
            ...estado.categorias.filter((c) => c.activa),
            ...(fuera ? [{ id: FUERA, nombre: `Fuera del menú (${fuera})` }] : []),
          ].map((c) => (
            <button
              key={c.id ?? "todo"}
              role="tab"
              aria-selected={filtro === c.id}
              onClick={() => setFiltro(c.id)}
              className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${
                filtro === c.id ? "bg-stone-900 text-stone-50" : "bg-superficie text-stone-700 ring-1 ring-stone-200 active:bg-stone-100"
              }`}
            >
              {c.nombre}
            </button>
          ))}
        </div>
      )}

      <ul className="mt-3 space-y-2">
        {visibles.map((p, i) => {
          // Encabezado de categoría cuando se ve todo.
          const encabezado = filtro == null && !busqueda && (i === 0 || visibles[i - 1].categoriaId !== p.categoriaId);
          return (
            <li key={p.id}>
              {encabezado && (
                <h3 className="mb-1 mt-4 text-sm font-semibold uppercase tracking-wide text-stone-500">
                  {(p.categoriaId != null && categoria.get(p.categoriaId)?.nombre) || "Sin categoría"}
                </h3>
              )}
              <div className={`flex items-center gap-3 rounded-xl bg-superficie px-3 py-2 shadow-sm ring-1 ${p.agotado ? "ring-red-200" : "ring-stone-200"}`}>
                <button onClick={() => setEditando(p)} className="min-w-0 flex-1 py-1 text-left" aria-label={`Editar ${p.nombre}`}>
                  <span className={`block font-semibold ${p.activo ? "" : "text-stone-400 line-through"}`}>{p.nombre}</span>
                  <span className="block text-xs text-stone-500">
                    {pesos(p.precioCentavos)} · {p.codigo}
                    {p.grupos.length > 0 && ` · elige ${p.grupos.map((g) => grupo.get(g)?.nombre.toLowerCase()).join(", ")}`}
                  </span>
                </button>
                {p.activo ? (
                  <Interruptor
                    encendido={!p.agotado}
                    si="Hay"
                    no="Agotado"
                    etiqueta={p.nombre}
                    onClick={() => void hacer({ accion: "producto.agotado", id: p.id, agotado: !p.agotado })}
                  />
                ) : (
                  <button onClick={() => void hacer({ accion: "producto.activo", id: p.id, activo: true })} className={claseBotonSecundario}>
                    Volver al menú
                  </button>
                )}
              </div>
            </li>
          );
        })}
        {visibles.length === 0 && <li className="py-6 text-center text-stone-500">No hay platillos aquí.</li>}
      </ul>

      {editando && (
        <FormPlatillo
          key={editando === "nuevo" ? "nuevo" : editando.id}
          producto={editando === "nuevo" ? null : editando}
          categoriaInicial={filtro != null && filtro !== FUERA ? filtro : null}
          estado={estado}
          hacer={hacer}
          onCerrar={() => setEditando(null)}
        />
      )}
    </section>
  );
}

/** Cómo se describe un grupo en la lista de casillas: "Carne (Arrachera, Chistorra)". */
const resumenGrupo = (g: AdminGrupo) =>
  `${g.nombre} (${g.opciones
    .filter((o) => o.activa)
    .map((o) => o.nombre + (o.precioExtraCentavos ? ` +${aTextoPesos(o.precioExtraCentavos)}` : ""))
    .join(", ")})`;

function FormPlatillo({
  producto,
  categoriaInicial,
  estado,
  hacer,
  onCerrar,
}: {
  producto: AdminProducto | null;
  categoriaInicial: number | null;
  estado: EstadoAdmin;
  hacer: Hacer;
  onCerrar: () => void;
}) {
  const [nombre, setNombre] = useState(producto?.nombre ?? "");
  const [precio, setPrecio] = useState(producto ? aTextoPesos(producto.precioCentavos) : "");
  const [categoriaId, setCategoriaId] = useState<number | null>(producto ? producto.categoriaId : categoriaInicial);
  const [codigo, setCodigo] = useState(producto?.codigo ?? "");
  const [descripcion, setDescripcion] = useState(producto?.descripcion ?? "");
  const [grupos, setGrupos] = useState<number[]>(producto?.grupos ?? []);
  const [guardando, setGuardando] = useState(false);

  const centavos = aCentavos(precio);
  const valido = nombre.trim() !== "" && centavos !== null;

  async function guardar() {
    if (!valido || guardando) return;
    setGuardando(true);
    const ok = await hacer({
      accion: "producto.guardar",
      id: producto?.id,
      nombre,
      precioCentavos: centavos,
      categoriaId,
      codigo: codigo.trim() || undefined,
      descripcion: descripcion.trim() || null,
      grupos,
    });
    setGuardando(false);
    if (ok) onCerrar();
  }

  return (
    <Hoja
      titulo={producto ? producto.nombre : "Nuevo platillo"}
      onCerrar={onCerrar}
      pie={
        <>
          {producto?.activo && (
            <BotonConfirmar
              texto="Quitar del menú"
              pregunta="Ya no aparecerá en los teléfonos. Para algo que sólo se acabó hoy, usa “Agotado”."
              onConfirmar={async () => {
                if (await hacer({ accion: "producto.activo", id: producto.id, activo: false })) onCerrar();
              }}
            />
          )}
          {producto && !producto.activo && (
            <BotonConfirmar
              texto="Borrar para siempre"
              pregunta="Se borra por completo; esto no se puede deshacer. Si ya se vendió alguna vez, no se va a poder."
              onConfirmar={async () => {
                if (await hacer({ accion: "producto.borrar", id: producto.id })) onCerrar();
              }}
            />
          )}
          <span className="flex-1" />
          <button onClick={onCerrar} className={claseBotonSecundario}>
            Cancelar
          </button>
          <button onClick={() => void guardar()} disabled={!valido || guardando} className={claseBotonPrincipal}>
            {guardando ? "Guardando…" : "Guardar"}
          </button>
        </>
      }
    >
      <Campo etiqueta="Nombre" ayuda="Así sale en el ticket de cocina.">
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} className={claseInput} autoFocus={!producto} />
      </Campo>
      <div className="grid grid-cols-2 gap-3">
        <Campo etiqueta="Precio (pesos)">
          <input
            value={precio}
            onChange={(e) => setPrecio(e.target.value)}
            inputMode="decimal"
            placeholder="120"
            className={`${claseInput} ${precio && centavos === null ? "border-red-500" : ""}`}
          />
        </Campo>
        <Campo etiqueta="Código" ayuda={producto ? undefined : "Vacío: se pone solo"}>
          <input value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} maxLength={20} className={claseInput} />
        </Campo>
      </div>
      <Campo etiqueta="Categoría">
        <select
          value={categoriaId ?? ""}
          onChange={(e) => setCategoriaId(e.target.value ? Number(e.target.value) : null)}
          className={claseInput}
        >
          <option value="">Sin categoría</option>
          {estado.categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
              {c.activa ? "" : " (oculta)"}
            </option>
          ))}
        </select>
      </Campo>
      <Campo etiqueta="Descripción" ayuda="Opcional. Ingredientes, para que el mesero pueda contestar.">
        <textarea value={descripcion} onChange={(e) => setDescripcion(e.target.value)} rows={2} maxLength={300} className={claseInput} />
      </Campo>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-stone-700">Opciones que el mesero debe elegir</legend>
        <p className="mb-2 text-xs text-stone-500">Se crean y editan en la pestaña “Opciones”.</p>
        <div className="space-y-1">
          {estado.grupos.map((g) => (
            <label key={g.id} className="flex items-start gap-3 rounded-lg px-2 py-2 active:bg-stone-50">
              <input
                type="checkbox"
                checked={grupos.includes(g.id)}
                onChange={(e) => setGrupos((gs) => (e.target.checked ? [...gs, g.id] : gs.filter((x) => x !== g.id)))}
                className="mt-1 h-5 w-5 accent-orange-600"
              />
              <span className="text-sm">{resumenGrupo(g)}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </Hoja>
  );
}
