// Reglas del menú del lado del teléfono. El servidor vuelve a revisar todo y es
// quien pone el precio final; esto sólo sirve para avisar antes de enviar.
import type { GrupoOpciones, Opcion, Producto } from "./almacen";

export type IndiceMenu = {
  producto: Map<number, Producto>;
  grupo: Map<number, GrupoOpciones>;
  /** Opción → su grupo. */
  opcion: Map<number, Opcion & { grupoId: number }>;
};

export function indexar(productos: Producto[], grupos: GrupoOpciones[]): IndiceMenu {
  return {
    producto: new Map(productos.map((p) => [p.id, p])),
    grupo: new Map(grupos.map((g) => [g.id, g])),
    opcion: new Map(grupos.flatMap((g) => g.opciones.map((o) => [o.id, { ...o, grupoId: g.id }] as const))),
  };
}

/** Qué le falta a una selección: null si está completa y es válida. */
export function faltaPara(p: Producto, opciones: number[], ix: IndiceMenu): string | null {
  for (const id of opciones) {
    const o = ix.opcion.get(id);
    if (!o || !p.grupos.includes(o.grupoId)) return "Una opción ya no existe; elige de nuevo";
    if (p.opcionesAgotadas?.includes(id)) return `Hoy no hay ${o.nombre}; elige otra`;
  }
  for (const gid of p.grupos) {
    const g = ix.grupo.get(gid);
    if (!g) return "El menú cambió; elige de nuevo";
    const n = opciones.filter((id) => ix.opcion.get(id)?.grupoId === gid).length;
    if (n < g.minimo) return g.minimo === 1 ? `Elige ${g.nombre.toLowerCase()}` : `Elige al menos ${g.minimo} en ${g.nombre}`;
    if (n > g.maximo) return `Máximo ${g.maximo} en ${g.nombre}`;
  }
  return null;
}

/** Lo que sube una opción en este platillo (puede ser distinto de lo normal de la opción). */
export const extraDe = (p: Producto, id: number, ix: IndiceMenu): number => p.extras?.[id] ?? ix.opcion.get(id)?.precioExtraCentavos ?? 0;

export const tieneExtras = (p: Producto, ix: IndiceMenu): boolean =>
  p.grupos.some((g) => ix.grupo.get(g)?.opciones.some((o) => extraDe(p, o.id, ix) > 0));

export function precioUnitario(p: Producto, opciones: number[], ix: IndiceMenu): number {
  return p.precioCentavos + opciones.reduce((s, id) => s + extraDe(p, id, ix), 0);
}

/** "Combo regular" / "Combo especial", como lo nombra el servidor (nombreDeCombo en lib/combos.ts). */
export function nombreCon(p: Producto, opciones: number[], ix: IndiceMenu): string {
  if (!p.esCombo || /especial/i.test(p.nombre)) return p.nombre;
  if (opciones.some((id) => extraDe(p, id, ix) > 0)) return `${p.nombre} especial`;
  return tieneExtras(p, ix) ? `${p.nombre} regular` : p.nombre;
}

/** Opciones ordenadas como en el menú (grupo y luego opción): así se comparan y se muestran igual. */
export function ordenarOpciones(p: Producto, opciones: number[], ix: IndiceMenu): number[] {
  const pos = (id: number) => {
    const o = ix.opcion.get(id);
    if (!o) return [Infinity, id];
    const g = ix.grupo.get(o.grupoId);
    return [p.grupos.indexOf(o.grupoId), g ? g.opciones.findIndex((x) => x.id === id) : id];
  };
  return [...opciones].sort((a, b) => {
    const [ga, oa] = pos(a), [gb, ob] = pos(b);
    return ga - gb || oa - ob;
  });
}

export const etiquetasDe = (opciones: number[], ix: IndiceMenu, guardadas?: string[]) =>
  opciones.every((id) => ix.opcion.has(id)) ? opciones.map((id) => ix.opcion.get(id)!.nombre) : (guardadas ?? []);

/** Para buscar sin importar acentos ni mayúsculas: "champinon" encuentra "Champiñón". */
export const normalizar = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/**
 * Los platillos que ve el mesero: los que coinciden con la búsqueda (todas las palabras, en nombre,
 * código o descripción) o, sin búsqueda, los de la categoría. Lo agotado va al final, en el mismo
 * orden del menú: sigue a la vista (para que sepan que no hay), pero no estorba al buscar.
 */
export function productosParaMostrar(productos: Producto[], busqueda: string, categoriaId: number | null): Producto[] {
  const q = normalizar(busqueda);
  let lista: Producto[];
  if (q) {
    const palabras = q.split(/\s+/);
    lista = productos.filter((p) => {
      const texto = normalizar(`${p.nombre} ${p.codigo} ${p.descripcion ?? ""}`);
      return palabras.every((w) => texto.includes(w));
    });
  } else {
    lista = categoriaId == null ? productos : productos.filter((p) => p.categoriaId === categoriaId);
  }
  return [...lista.filter((p) => !p.agotado), ...lista.filter((p) => p.agotado)];
}
