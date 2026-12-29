import "server-only";
import { db } from "./db";
import type { Unidad } from "./inventario";

// Compara lo que las recetas dicen que se gastó con lo que de verdad se gastó según los conteos,
// y sugiere cuánto debería llevar cada receta. Sólo se calcula cuando Admin lo pide y no cambia nada.
//
// Entre dos conteos:  gasto real = lo descontado por ventas − la diferencia del segundo conteo
// (si faltó, la diferencia es negativa y el gasto real fue mayor). Compras y merma ya están en el
// stock, así que no estorban. Se reparte parejo entre las recetas que llevan el insumo: de un solo
// número (faltó 1 kg de queso) no se puede saber cuál platillo se pasó.

export type LugarReceta = { tipo: "producto" | "opcion" | "preparacion"; id: number; nombre: string; cantidad: number; sugerida: number };
export type Ajuste = {
  insumoId: number;
  nombre: string;
  unidad: Unidad;
  /**
   * ajustar: hay sugerencia · cuadra: menos de 5% · varia: unas veces falta y otras sobra ·
   * revisar: la diferencia es demasiada para ser la receta · piezas: no se sugieren fracciones ·
   * conteos: faltan conteos desde el último cambio de receta.
   */
  estado: "ajustar" | "cuadra" | "varia" | "revisar" | "piezas" | "conteos";
  /** Periodos entre conteos que se usaron. */
  periodos: number;
  desde: string | null;
  segunRecetas: number;
  real: number;
  /** Lo que vale la diferencia (positivo = se gastó de más). null sin costo. */
  valorCentavos: number | null;
  /** En qué platillos se fue, el mayor primero (parte del total, 0 a 1). */
  platillos: { nombre: string; parte: number }[];
  lugares: LugarReceta[];
};
export type Ajustes = {
  ajustes: Ajuste[];
  /** Vendidos en el periodo sin descontar nada: lo que gastan se le carga a los demás. */
  sinReceta: { nombre: string; piezas: number }[];
};

const MAX_PERIODOS = 8; // lo de hace meses ya no dice cómo se cocina hoy
const TOLERANCIA = 0.05;

/** Como se mide en cocina: 153.2 → 155, 46.4 → 46, 7.13 → 7.1. */
export function redondearCantidad(n: number): number {
  const a = Math.abs(n);
  const paso = a >= 100 ? 5 : a >= 10 ? 1 : 0.1;
  return Math.round(Math.round(n / paso) * paso * 10) / 10;
}

export function calcularAjustes(): Ajustes {
  const c = db();
  const insumos = c
    .prepare(`SELECT id, nombre, unidad, costo_unitario_centavos AS costo, receta_cambio_en AS cambio FROM insumos WHERE activo = 1 ORDER BY nombre`)
    .all() as { id: number; nombre: string; unidad: Unidad; costo: number | null; cambio: string | null }[];
  const lugaresDe = c.prepare(
    `SELECT 'producto' AS tipo, p.id, p.nombre, r.cantidad FROM recetas r JOIN productos p ON p.id = r.producto_id WHERE r.insumo_id = @id
     UNION ALL SELECT 'opcion', o.id, g.nombre || ': ' || o.nombre, r.cantidad FROM recetas r JOIN opciones o ON o.id = r.opcion_id
               JOIN grupos_opciones g ON g.id = o.grupo_id WHERE r.insumo_id = @id
     UNION ALL SELECT 'preparacion', p.id, p.nombre || ' (la tanda)', t.cantidad FROM preparacion_items t
               JOIN preparaciones p ON p.id = t.preparacion_id WHERE t.insumo_id = @id
     ORDER BY 1, 3`,
  );
  const conteosDe = c.prepare(
    `SELECT id, cantidad, creado_en AS en FROM movimientos_inventario
     WHERE insumo_id = ? AND tipo = 'conteo' AND creado_en >= ? ORDER BY id DESC LIMIT ${MAX_PERIODOS + 1}`,
  );
  const vendido = c
    .prepare(
      `SELECT coalesce(-sum(cantidad), 0) FROM movimientos_inventario
       WHERE insumo_id = ? AND tipo IN ('venta', 'devolucion') AND id > ? AND id < ?`,
    )
    .pluck();
  const enPlatillos = c.prepare(
    `SELECT p.nombre, -sum(m.cantidad) AS gasto FROM movimientos_inventario m
     JOIN comanda_lineas l ON l.id = m.linea_id JOIN productos p ON p.id = l.producto_id
     WHERE m.insumo_id = ? AND m.tipo IN ('venta', 'devolucion') AND m.id > ? AND m.id < ?
     GROUP BY p.id HAVING gasto > 0 ORDER BY gasto DESC LIMIT 3`,
  );

  const ajustes: Ajuste[] = [];
  let primero: string | null = null;
  for (const i of insumos) {
    const lugares = lugaresDe.all({ id: i.id }) as Omit<LugarReceta, "sugerida">[];
    if (!lugares.length) continue;
    const conteos = (conteosDe.all(i.id, i.cambio ?? "") as { id: number; cantidad: number; en: string }[]).reverse();
    const base = { insumoId: i.id, nombre: i.nombre, unidad: i.unidad };
    const periodos = conteos.slice(1).map((fin, n) => {
      const segun = vendido.get(i.id, conteos[n].id, fin.id) as number;
      return { segun, real: segun - fin.cantidad };
    });
    if (!periodos.length) {
      ajustes.push({ ...base, estado: "conteos", periodos: 0, desde: conteos[0]?.en ?? null, segunRecetas: 0, real: 0, valorCentavos: null, platillos: [], lugares: [] });
      continue;
    }
    const segun = periodos.reduce((s, p) => s + p.segun, 0);
    const real = periodos.reduce((s, p) => s + p.real, 0);
    const factor = segun > 0 ? real / segun : 0;
    const veces = periodos.filter((p) => p.segun > 0).map((p) => p.real / p.segun);
    const varia = veces.some((f) => f > 1 + TOLERANCIA) && veces.some((f) => f < 1 - TOLERANCIA);
    const sugeridos = lugares.map((l) => ({ ...l, sugerida: redondearCantidad(l.cantidad * factor) })).filter((l) => l.sugerida !== 0 && l.sugerida !== l.cantidad);

    let estado: Ajuste["estado"];
    if (segun <= 0 ? real !== 0 : factor < 0.67 || factor > 1.5) estado = "revisar";
    else if (varia) estado = "varia"; // antes que "cuadra": el promedio puede tapar un faltante y un sobrante
    else if (Math.abs(real - segun) <= segun * TOLERANCIA) estado = "cuadra";
    else if (i.unidad === "pieza") estado = "piezas";
    else estado = sugeridos.length ? "ajustar" : "cuadra";

    const desde = conteos[0];
    const hasta = conteos.at(-1)!;
    if (!primero || desde.en < primero) primero = desde.en;
    ajustes.push({
      ...base,
      estado,
      periodos: periodos.length,
      desde: desde.en,
      segunRecetas: segun,
      real,
      valorCentavos: i.costo == null ? null : Math.round((real - segun) * i.costo),
      platillos: (enPlatillos.all(i.id, desde.id, hasta.id) as { nombre: string; gasto: number }[]).map((p) => ({ nombre: p.nombre, parte: segun > 0 ? p.gasto / segun : 0 })),
      lugares: estado === "ajustar" ? sugeridos : [],
    });
  }
  // Primero lo que más dinero mueve.
  ajustes.sort((a, b) => Math.abs(b.valorCentavos ?? 0) - Math.abs(a.valorCentavos ?? 0));

  const sinReceta = primero
    ? (c
        .prepare(
          `SELECT p.nombre, sum(l.cantidad - l.cancelada) AS piezas
           FROM comandas co JOIN comanda_lineas l ON l.comanda_id = co.id JOIN productos p ON p.id = l.producto_id
           WHERE co.creada_en >= ? AND l.cantidad > l.cancelada
             AND NOT EXISTS (SELECT 1 FROM movimientos_inventario m WHERE m.linea_id = coalesce(l.origen_linea_id, l.id) AND m.tipo = 'venta')
           GROUP BY p.id ORDER BY piezas DESC, p.nombre`,
        )
        .all(primero) as Ajustes["sinReceta"])
    : [];
  return { ajustes, sinReceta };
}
