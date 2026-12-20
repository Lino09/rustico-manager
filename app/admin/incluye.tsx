"use client";

import { useMemo, useState } from "react";
import type { AdminCategoria, EstadoAdmin } from "@/lib/admin";
import { pesos } from "../mesero/almacen";
import { claseBotonPrincipal, claseInput, Hoja, type Hacer } from "./ui";

/** Sin acentos ni mayúsculas, para buscar "cafe" y encontrar "Café". */
const normal = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** "Incluye: Fruta, Café" debajo de la categoría; al tocarlo se eligen. */
export function BotonIncluye({ categoria, estado, onAbrir }: { categoria: AdminCategoria; estado: EstadoAdmin; onAbrir: () => void }) {
  const nombres = categoria.incluye.map((id) => estado.productos.find((p) => p.id === id)?.nombre).filter(Boolean);
  return (
    <button
      onClick={onAbrir}
      className="min-h-11 rounded-full px-3 text-left text-sm ring-1 ring-stone-300 active:bg-stone-100"
      aria-label={`Qué incluye ${categoria.nombre}`}
    >
      {nombres.length ? (
        <>
          <span className="text-stone-500">Incluye:</span> <span className="font-semibold">{nombres.join(", ")}</span>
        </>
      ) : (
        <span className="text-stone-600">+ Incluye…</span>
      )}
    </button>
  );
}

/**
 * Qué va con cada platillo de la categoría (fruta y café con el almuerzo). Al enviar, el mesero
 * confirma cuántos; van en $0 y salen en la comanda en su sección "INCLUYE".
 */
export function HojaIncluye({ categoria, estado, hacer, onCerrar }: { categoria: AdminCategoria; estado: EstadoAdmin; hacer: Hacer; onCerrar: () => void }) {
  const [elegidos, setElegidos] = useState<number[]>(categoria.incluye);
  const [buscar, setBuscar] = useState("");
  const nombreCategoria = new Map(estado.categorias.map((c) => [c.id, c.nombre]));
  const candidatos = useMemo(() => {
    const q = normal(buscar.trim());
    return estado.productos
      .filter((p) => p.activo && p.categoriaId !== categoria.id)
      .filter((p) => !q || normal(p.nombre).includes(q) || elegidos.includes(p.id))
      .sort((a, b) => Number(elegidos.includes(b.id)) - Number(elegidos.includes(a.id)) || a.nombre.localeCompare(b.nombre, "es"));
  }, [estado.productos, categoria.id, buscar, elegidos]);

  const cambiar = (id: number) => setElegidos((e) => (e.includes(id) ? e.filter((x) => x !== id) : [...e, id]));
  const guardar = async () => {
    if (await hacer({ accion: "categoria.incluye", id: categoria.id, productoIds: elegidos })) onCerrar();
  };

  return (
    <Hoja
      titulo={`¿Qué incluye ${categoria.nombre}?`}
      onCerrar={onCerrar}
      pie={
        <button onClick={() => void guardar()} className={`${claseBotonPrincipal} w-full`}>
          Guardar{elegidos.length ? ` (${elegidos.length})` : ""}
        </button>
      }
    >
      <p className="mb-3 text-sm text-stone-600">
        Lo que va con cada platillo de {categoria.nombre} sin costo, por ejemplo fruta y café. Al enviar a cocina el mesero confirma cuántos (ya
        puestos uno por platillo); van en $0 y en la comanda salen abajo, en &ldquo;INCLUYE&rdquo;. Lo que es bebida sale en el ticket de bebidas.
      </p>
      <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar platillo…" className={claseInput} aria-label="Buscar platillo" />
      <ul className="mt-3 divide-y divide-stone-100 rounded-2xl bg-superficie ring-1 ring-stone-200">
        {candidatos.map((p) => {
          const conOpciones = p.grupos.length > 0;
          const marcado = elegidos.includes(p.id);
          return (
            <li key={p.id}>
              <label className={`flex min-h-12 items-center gap-3 px-4 py-2 ${conOpciones ? "opacity-50" : ""}`}>
                <input type="checkbox" className="h-5 w-5 accent-orange-700" checked={marcado} disabled={conOpciones && !marcado} onChange={() => cambiar(p.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{p.nombre}</span>
                  <span className="block text-xs text-stone-500">
                    {[p.categoriaId != null ? nombreCategoria.get(p.categoriaId) : null, conOpciones ? "tiene opciones: no se puede incluir" : `${pesos(p.precioCentavos)} pedido aparte`]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
        {candidatos.length === 0 && <li className="px-4 py-6 text-center text-stone-500">No hay platillos con ese nombre.</li>}
      </ul>
    </Hoja>
  );
}
