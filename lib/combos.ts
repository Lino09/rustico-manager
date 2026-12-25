import "server-only";
import { db } from "./db";
import { ErrorDeNegocio } from "./errores";

// Un combo es un platillo que trae otros: unos siempre (alitas) y otros según lo que elija el
// cliente ("Peperoni" → Pizza Peperoni). El mesero lo pide como cualquier platillo con opciones;
// de aquí sale qué se cocina (ticket, pantalla, cuenta) y qué insumos gasta.

export type PlatilloDeCombo = {
  productoId: number;
  nombre: string;
  cantidad: number;
  /** Sólo va si se eligió esta opción del combo; null = siempre. */
  opcionId: number | null;
  /** Opciones ya decididas (Tamaño: Grande): no se preguntan ni se cobran aparte. */
  fijas: { id: number; grupoId: number; nombre: string }[];
  /** Grupos de opciones del platillo: lo que se elija de ellos en el combo es para él. */
  grupos: number[];
  disponible: boolean;
};

/** Lo que trae cada combo, en orden. Los platillos que no son combo no aparecen. */
export function combosDe(comboIds: number[] | "todos"): Map<number, PlatilloDeCombo[]> {
  const filas = db()
    .prepare(
      `SELECT cp.combo_id AS comboId, cp.producto_id AS productoId, p.nombre, cp.cantidad, cp.opcion_id AS opcionId,
              (SELECT json_group_array(json_object('id', o.id, 'grupoId', o.grupo_id, 'nombre', o.nombre)) FROM json_each(cp.fijas) f JOIN opciones o ON o.id = f.value) AS fijas,
              (SELECT json_group_array(grupo_id) FROM producto_grupos WHERE producto_id = p.id) AS grupos,
              p.activo = 1 AND p.agotado = 0 AS disponible
       FROM combo_platillos cp JOIN productos p ON p.id = cp.producto_id
       ${comboIds === "todos" ? "" : "WHERE cp.combo_id IN (SELECT value FROM json_each(?))"}
       ORDER BY cp.combo_id, cp.orden, cp.id`,
    )
    .all(...(comboIds === "todos" ? [] : [JSON.stringify(comboIds)])) as (Omit<PlatilloDeCombo, "fijas" | "grupos" | "disponible"> & {
    comboId: number;
    fijas: string;
    grupos: string;
    disponible: number;
  })[];
  const mapa = new Map<number, PlatilloDeCombo[]>();
  for (const { comboId, ...f } of filas) {
    if (!mapa.has(comboId)) mapa.set(comboId, []);
    mapa.get(comboId)!.push({ ...f, fijas: JSON.parse(f.fijas), grupos: JSON.parse(f.grupos), disponible: f.disponible === 1 });
  }
  return mapa;
}

type Elegida = { id: number; grupoId: number; grupo: string; nombre: string; precioExtraCentavos: number };
export type Detalle = { opcionId: number | null; grupo: string; nombre: string; precioExtraCentavos: number };

/**
 * Lo que va en un combo con lo que se eligió:
 * - `detalle`: un renglón por platillo ("Pizza Peperoni", "Alitas (BBQ)"). Se guarda como las
 *   opciones de cualquier platillo, así que ticket, cocina, cuenta y traspasos lo muestran sin saber de combos.
 * - `platillos`: con sus opciones, para descontar la receta de cada uno.
 */
export function armarCombo(trae: PlatilloDeCombo[], elegidas: Elegida[]) {
  const van = trae.filter((p) => p.opcionId === null || elegidas.some((o) => o.id === p.opcionId));
  // Las que sólo dicen qué platillo va ("Peperoni") no se repiten como opción suya.
  const deEleccion = new Set(van.map((p) => p.opcionId));
  // Una misma elección puede ser para dos platillos (la salsa de alitas y boneless): se cobra una vez.
  const usadas = new Set<number>();
  const extra = (os: Elegida[]) => {
    const nuevas = os.filter((o) => !usadas.has(o.id));
    for (const o of nuevas) usadas.add(o.id);
    return nuevas.reduce((s, o) => s + o.precioExtraCentavos, 0);
  };
  const platillos: { productoId: number; opcionIds: number[]; cantidad: number; elegidoCon: number | null }[] = [];
  const detalle: Detalle[] = [];
  for (const p of van) {
    const suyas = elegidas.filter((o) => !deEleccion.has(o.id) && p.grupos.includes(o.grupoId) && !p.fijas.some((f) => f.grupoId === o.grupoId));
    // Lo fijo (la pizza grande) no se escribe: es así en todos los combos y en cocina ya lo saben.
    const nombres = suyas.map((o) => o.nombre).join(", ");
    detalle.push({
      opcionId: p.opcionId ?? suyas[0]?.id ?? null,
      grupo: "Combo",
      nombre: `${p.cantidad > 1 ? `${p.cantidad} ` : ""}${p.nombre}${nombres ? ` (${nombres})` : ""}`,
      precioExtraCentavos: extra(elegidas.filter((o) => o.id === p.opcionId || suyas.includes(o))),
    });
    platillos.push({ productoId: p.productoId, opcionIds: [...p.fijas, ...suyas].map((o) => o.id), cantidad: p.cantidad, elegidoCon: p.opcionId });
  }
  for (const o of elegidas) if (!usadas.has(o.id)) detalle.push({ opcionId: o.id, grupo: o.grupo, nombre: o.nombre, precioExtraCentavos: o.precioExtraCentavos });
  return { van, detalle, platillos };
}

/**
 * "Combo regular" o "Combo especial" (con algo que cuesta extra): así sale en cocina, la cuenta y el ticket.
 * Un combo sin opciones de costo extra, o que ya se llama "… especial", se queda con su nombre. El teléfono hace lo mismo (app/mesero/menu.ts).
 */
export function nombreDeCombo(comboId: number, nombre: string, elegidas: { precioExtraCentavos: number }[]): string {
  if (/especial/i.test(nombre)) return nombre;
  if (elegidas.some((o) => o.precioExtraCentavos > 0)) return `${nombre} especial`;
  const hayEspecial = db()
    .prepare(
      `SELECT 1 FROM producto_grupos pg JOIN opciones o ON o.grupo_id = pg.grupo_id AND o.activa = 1
       LEFT JOIN producto_opcion_extra x ON x.producto_id = pg.producto_id AND x.opcion_id = o.id
       WHERE pg.producto_id = ? AND coalesce(x.extra_centavos, o.precio_extra_centavos) > 0 LIMIT 1`,
    )
    .get(comboId);
  return hayEspecial ? `${nombre} regular` : nombre;
}

// ---------- Admin ----------

export type ComboAdmin = { productoId: number; cantidad: number; opcionId: number | null; fijas: number[] }[];

/** Guarda lo que trae un combo ([] = platillo normal). Va dentro de la transacción de quien lo llama. */
export function guardarCombo(comboId: number, gruposDelCombo: number[], trae: ComboAdmin) {
  const c = db();
  c.prepare(`DELETE FROM combo_platillos WHERE combo_id = ?`).run(comboId);
  if (!trae.length) return;
  const enOtro = combosQueLlevan(comboId);
  if (enOtro) throw new ErrorDeNegocio(`Este platillo ya va en ${enOtro}; no puede ser combo también`, 409);
  const insertar = c.prepare(`INSERT INTO combo_platillos (combo_id, producto_id, cantidad, opcion_id, fijas, orden) VALUES (?, ?, ?, ?, ?, ?)`);
  const grupoDe = c.prepare(`SELECT grupo_id AS id FROM opciones WHERE id = ?`);
  trae.forEach((p, orden) => {
    const prod = c.prepare(`SELECT nombre, EXISTS (SELECT 1 FROM combo_platillos WHERE combo_id = productos.id) AS esCombo FROM productos WHERE id = ?`).get(p.productoId) as
      | { nombre: string; esCombo: number }
      | undefined;
    if (!prod) throw new ErrorDeNegocio("Un platillo del combo ya no existe; recarga la pantalla", 404);
    if (p.productoId === comboId || prod.esCombo) throw new ErrorDeNegocio(`${prod.nombre} es un combo; no puede ir dentro de otro`);
    if (p.opcionId !== null && !gruposDelCombo.includes((grupoDe.get(p.opcionId) as { id: number } | undefined)?.id ?? 0)) {
      throw new ErrorDeNegocio(`${prod.nombre}: depende de una opción que el combo ya no tiene`);
    }
    const suyos = c
      .prepare(`SELECT g.id, g.nombre, g.minimo, g.maximo FROM producto_grupos pg JOIN grupos_opciones g ON g.id = pg.grupo_id WHERE pg.producto_id = ?`)
      .all(p.productoId) as { id: number; nombre: string; minimo: number; maximo: number }[];
    const fijas = [...new Set(p.fijas)].map((id) => ({ id, grupoId: (grupoDe.get(id) as { id: number } | undefined)?.id }));
    if (fijas.some((f) => !suyos.some((g) => g.id === f.grupoId))) throw new ErrorDeNegocio(`${prod.nombre}: una opción fija ya no es suya; elígela de nuevo`);
    for (const g of suyos) {
      const n = fijas.filter((f) => f.grupoId === g.id).length;
      if (n > g.maximo || (n > 0 && n < g.minimo)) throw new ErrorDeNegocio(`${prod.nombre}: revisa ${g.nombre}`);
      if (n === 0 && g.minimo > 0 && !gruposDelCombo.includes(g.id)) {
        throw new ErrorDeNegocio(`${prod.nombre}: falta decidir ${g.nombre}; déjala fija o que la elija el mesero`);
      }
    }
    insertar.run(comboId, p.productoId, p.cantidad, p.opcionId, JSON.stringify(fijas.map((f) => f.id)), orden);
  });
}

/** Nombres de los combos que llevan este platillo, o "" si ninguno. `enMenu`: sólo los que siguen en el menú. */
export function combosQueLlevan(productoId: number, enMenu = false): string {
  const filas = db()
    .prepare(`SELECT DISTINCT p.nombre FROM combo_platillos cp JOIN productos p ON p.id = cp.combo_id WHERE cp.producto_id = ?${enMenu ? " AND p.activo = 1" : ""}`)
    .all(productoId) as { nombre: string }[];
  return filas.map((f) => f.nombre).join(", ");
}

/** Combos donde esta opción está fija (Tamaño: Grande), o "" si ninguno. */
export function combosConOpcionFija(opcionId: number): string {
  const filas = db()
    .prepare(
      `SELECT DISTINCT p.nombre FROM combo_platillos cp JOIN productos p ON p.id = cp.combo_id
       WHERE EXISTS (SELECT 1 FROM json_each(cp.fijas) WHERE value = ?)`,
    )
    .all(opcionId) as { nombre: string }[];
  return filas.map((f) => f.nombre).join(", ");
}

// ---------- Extras propios de un platillo ----------

/** Por platillo, lo que cobra de más por cada opción cuando no es lo normal de la opción. */
export function extrasPropios(productoIds: number[] | "todos"): Map<number, Record<number, number>> {
  const filas = db()
    .prepare(
      `SELECT producto_id AS productoId, opcion_id AS opcionId, extra_centavos AS extra FROM producto_opcion_extra
       ${productoIds === "todos" ? "" : "WHERE producto_id IN (SELECT value FROM json_each(?))"}`,
    )
    .all(...(productoIds === "todos" ? [] : [JSON.stringify(productoIds)])) as { productoId: number; opcionId: number; extra: number }[];
  const mapa = new Map<number, Record<number, number>>();
  for (const f of filas) {
    if (!mapa.has(f.productoId)) mapa.set(f.productoId, {});
    mapa.get(f.productoId)![f.opcionId] = f.extra;
  }
  return mapa;
}
