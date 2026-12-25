"use client";

import { useMemo, useState } from "react";
import type { AdminGrupo, AdminProducto, EstadoAdmin } from "@/lib/admin";
import { nuevoUuid, pesos } from "../mesero/almacen";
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
                    {p.combo.length > 0 && " · combo"}
                    {p.grupos.length > 0 && ` · elige ${p.grupos.map((g) => grupo.get(g)?.nombre.toLowerCase()).join(", ")}`}
                  </span>
                  {p.activo && !p.agotado && p.falta.length > 0 && (
                    <span className="block text-xs font-semibold text-red-700">El mesero lo ve agotado: no hay {p.falta.join(", ")}</span>
                  )}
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
  const [combo, setCombo] = useState<Trae[]>(() => (producto?.combo ?? []).map((t) => ({ ...t, clave: nuevoUuid() })));
  const [extras, setExtras] = useState<Record<number, string>>(() =>
    Object.fromEntries(Object.entries(producto?.extras ?? {}).map(([id, c]) => [id, c ? aTextoPesos(c) : "0"])),
  );
  const [guardando, setGuardando] = useState(false);

  // Lo que falta decidir de cada platillo del combo (la salsa de las alitas) lo elige el mesero.
  const porElegir = gruposPorElegir(combo, estado);
  const gruposFinales = [...grupos, ...porElegir.filter((g) => !grupos.includes(g))];

  const centavos = aCentavos(precio);
  const valido = nombre.trim() !== "" && centavos !== null && combo.every((t) => t.productoId > 0) && Object.values(extras).every((x) => !x.trim() || aCentavos(x) !== null);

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
      grupos: gruposFinales,
      combo: combo.map(({ productoId, cantidad, opcionId, fijas }) => ({ productoId, cantidad, opcionId, fijas })),
      extras: Object.entries(extras)
        .filter(([, x]) => x.trim())
        .map(([id, x]) => ({ opcionId: Number(id), extraCentavos: aCentavos(x) ?? 0 })),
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
                checked={gruposFinales.includes(g.id)}
                disabled={porElegir.includes(g.id)}
                onChange={(e) => setGrupos((gs) => (e.target.checked ? [...gs, g.id] : gs.filter((x) => x !== g.id)))}
                className="mt-1 h-5 w-5 accent-orange-600"
              />
              <span className="text-sm">{resumenGrupo(g)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <ExtrasPropios grupos={estado.grupos.filter((g) => gruposFinales.includes(g.id))} extras={extras} setExtras={setExtras} />
      <EditorCombo productoId={producto?.id} combo={combo} setCombo={setCombo} grupos={gruposFinales} estado={estado} />
    </Hoja>
  );
}

type Trae = AdminProducto["combo"][number] & { clave: string };

const gruposPorElegir = (combo: Trae[], estado: EstadoAdmin): number[] => [
  ...new Set(
    combo.flatMap((t) => {
      const fijos = estado.grupos.filter((g) => g.opciones.some((o) => t.fijas.includes(o.id))).map((g) => g.id);
      const obligatorio = (id: number) => (estado.grupos.find((g) => g.id === id)?.minimo ?? 0) > 0;
      return (estado.productos.find((p) => p.id === t.productoId)?.grupos ?? []).filter((g) => obligatorio(g) && !fijos.includes(g));
    }),
  ),
];

/** Cuánto sube cada opción sólo en este platillo: "Clásica +$15" puede ser $0 en el combo. */
function ExtrasPropios({
  grupos,
  extras,
  setExtras,
}: {
  grupos: AdminGrupo[];
  extras: Record<number, string>;
  setExtras: (f: (e: Record<number, string>) => Record<number, string>) => void;
}) {
  if (!grupos.length) return null;
  return (
    <details open={Object.values(extras).some((x) => x.trim())} className="rounded-xl p-3 ring-1 ring-stone-200">
      <summary className="cursor-pointer text-sm font-semibold text-stone-700">Cuánto sube cada opción en este platillo</summary>
      <p className="my-2 text-xs text-stone-500">Vacío: lo normal de la opción (en gris). Pon 0 para que aquí no suba. Los demás platillos no cambian.</p>
      {grupos.map((g) => (
        <div key={g.id} className="mt-3">
          <p className="mb-1 text-sm font-semibold">{g.nombre}</p>
          <ul className="space-y-1">
            {g.opciones.filter((o) => o.activa || extras[o.id]).map((o) => (
              <li key={o.id} className="flex items-center gap-3">
                <span className={`min-w-0 flex-1 text-sm ${o.activa ? "" : "text-stone-400 line-through"}`}>{o.nombre}</span>
                <span className="text-sm text-stone-500">+$</span>
                <input
                  value={extras[o.id] ?? ""}
                  onChange={(e) => setExtras((x) => ({ ...x, [o.id]: e.target.value }))}
                  inputMode="decimal"
                  placeholder={o.precioExtraCentavos ? aTextoPesos(o.precioExtraCentavos) : "0"}
                  aria-label={`Cuánto sube ${o.nombre} (${g.nombre})`}
                  className={`${claseInput} w-24! shrink-0 ${extras[o.id]?.trim() && aCentavos(extras[o.id]) === null ? "border-red-500" : ""}`}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </details>
  );
}

/** Lo que trae un combo: siempre, o sólo si el cliente elige cierta opción. */
function EditorCombo({
  productoId,
  combo,
  setCombo,
  grupos,
  estado,
}: {
  productoId?: number;
  combo: Trae[];
  setCombo: (f: (c: Trae[]) => Trae[]) => void;
  grupos: number[];
  estado: EstadoAdmin;
}) {
  const cambiar = (clave: string, cambio: Partial<Trae>) => setCombo((c) => c.map((t) => (t.clave === clave ? { ...t, ...cambio } : t)));
  const elegibles = estado.productos.filter((p) => p.id !== productoId && p.combo.length === 0 && (p.activo || combo.some((t) => t.productoId === p.id)));
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold text-stone-700">¿Es un combo? Platillos que trae</legend>
      <p className="mb-2 text-xs text-stone-500">Se cobra el precio de arriba. Cocina ve cada platillo y el inventario descuenta la receta de cada uno.</p>
      <ul className="space-y-2">
        {combo.map((t, i) => {
          const p = estado.productos.find((x) => x.id === t.productoId);
          return (
            <li key={t.clave} className="space-y-2 rounded-xl p-2 ring-1 ring-stone-200">
              <div className="flex gap-2">
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={t.cantidad}
                  onChange={(e) => cambiar(t.clave, { cantidad: Math.min(20, Math.max(1, Math.trunc(Number(e.target.value)) || 1)) })}
                  aria-label={`Cantidad del platillo ${i + 1}`}
                  className={`${claseInput} w-16! shrink-0`}
                />
                <select
                  value={t.productoId || ""}
                  onChange={(e) => cambiar(t.clave, { productoId: Number(e.target.value), fijas: [] })}
                  aria-label={`Platillo ${i + 1} del combo`}
                  className={claseInput}
                >
                  <option value="" disabled>
                    Elige un platillo…
                  </option>
                  {elegibles.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.nombre}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setCombo((c) => c.filter((x) => x.clave !== t.clave))}
                  aria-label={`Quitar ${p?.nombre ?? "platillo"} del combo`}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-2xl leading-none text-stone-500 active:bg-stone-100"
                >
                  ×
                </button>
              </div>
              <select
                value={t.opcionId ?? ""}
                onChange={(e) => cambiar(t.clave, { opcionId: e.target.value ? Number(e.target.value) : null })}
                aria-label={`Cuándo va ${p?.nombre ?? "el platillo"}`}
                className={claseInput}
              >
                <option value="">Va siempre</option>
                {estado.grupos
                  .filter((g) => grupos.includes(g.id) || g.opciones.some((o) => o.id === t.opcionId))
                  .flatMap((g) => g.opciones.filter((o) => o.activa || o.id === t.opcionId).map((o) => (
                    <option key={o.id} value={o.id}>
                      Sólo si eligen {g.nombre}: {o.nombre}
                    </option>
                  )))}
              </select>
              {p?.grupos.map((gid) => {
                const g = estado.grupos.find((x) => x.id === gid);
                if (!g) return null;
                const deEste = (id: number) => g.opciones.some((o) => o.id === id);
                return (
                  <select
                    key={gid}
                    value={t.fijas.find(deEste) ?? ""}
                    onChange={(e) => cambiar(t.clave, { fijas: [...t.fijas.filter((id) => !deEste(id)), ...(e.target.value ? [Number(e.target.value)] : [])] })}
                    aria-label={`${g.nombre} de ${p.nombre}`}
                    className={claseInput}
                  >
                    <option value="">{g.nombre}: {grupos.includes(gid) || g.minimo > 0 ? "la elige el mesero" : "no se pregunta"}</option>
                    {g.opciones.filter((o) => o.activa || t.fijas.includes(o.id)).map((o) => (
                      <option key={o.id} value={o.id}>
                        {g.nombre}: siempre {o.nombre}
                      </option>
                    ))}
                  </select>
                );
              })}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={() => setCombo((c) => [...c, { clave: nuevoUuid(), productoId: 0, cantidad: 1, opcionId: null, fijas: [] }])}
        className={`${claseBotonSecundario} mt-2`}
      >
        + Platillo al combo
      </button>
    </fieldset>
  );
}
