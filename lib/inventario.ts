import "server-only";
import crypto from "node:crypto";
import { z } from "zod";
import { db } from "./db";
import type { Empleado } from "./auth";
import { ErrorDeNegocio } from "./errores";
import { publicar } from "./eventos";
import { registrarMovimientoCaja } from "./efectivo";

// Inventario de insumos. Cada platillo (y cada opción que cambia lo que se cocina) tiene
// una receta; al enviar una comanda se descuenta lo que gasta, y si se cancela antes de
// que cocina la termine, se devuelve. Las existencias son teóricas: el conteo físico las
// corrige y muestra la diferencia (merma, porciones grandes, lo que se pierde).

export type Unidad = "g" | "ml" | "pieza";
export const UNIDADES: Unidad[] = ["g", "ml", "pieza"];

export type Insumo = {
  id: number;
  nombre: string;
  unidad: Unidad;
  stock: number;
  minimo: number;
  /** Por unidad base (por gramo, por ml, por pieza). null = no se ha capturado. */
  costoUnitarioCentavos: number | null;
  activo: boolean;
  /** Gastado en los últimos 7 días (ventas menos devoluciones). */
  usado7d: number;
  /** En cuántas recetas (platillos u opciones) aparece. */
  enRecetas: number;
  /** Dónde está (carnes frías, pan…); null = sin zona. */
  zonaId: number | null;
};
/** Una zona del almacén o la cocina; en el conteo los insumos van por zona, en este orden. */
export type Zona = { id: number; nombre: string; activa: boolean };
export type ItemReceta = { insumoId: number; cantidad: number };
export type ItemPreparacion = { preparacionId: number; cantidad: number };
/**
 * Una receta que no se vende sola (carne de hamburguesa, salsas) y se usa dentro de otras.
 * No tiene existencias: al vender se descuentan los insumos que lleva, en proporción a lo que rinde.
 */
export type Preparacion = {
  id: number;
  nombre: string;
  unidad: Unidad;
  /** Cuánto sale de la tanda que describe la receta (unidad base). */
  rinde: number;
  items: ItemReceta[];
  preparaciones: ItemPreparacion[];
  /** Por unidad base; sólo suma los insumos con costo capturado. */
  costoUnitarioCentavos: number;
  costoCompleto: boolean;
  /** En qué platillos, opciones u otras preparaciones va. */
  usadaEn: string[];
};
export type RecetaProducto = {
  productoId: number;
  nombre: string;
  categoria: string | null;
  precioCentavos: number;
  activo: boolean;
  /** Trae otros platillos: sin receta propia, gasta la de cada uno. */
  esCombo: boolean;
  items: ItemReceta[];
  preparaciones: ItemPreparacion[];
  /** Costo de los insumos con costo capturado. */
  costoCentavos: number;
  /** false si a algún insumo de la receta le falta el costo. */
  costoCompleto: boolean;
  /** Cuántos alcanzan con lo que hay. null si no tiene receta. */
  alcanza: number | null;
};
export type RecetaOpcion = { opcionId: number; grupo: string; nombre: string; activa: boolean; items: ItemReceta[]; preparaciones: ItemPreparacion[] };
export type Movimiento = {
  id: number;
  tipo: "venta" | "devolucion" | "compra" | "merma" | "conteo";
  cantidad: number;
  saldo: number;
  creadoEn: string;
  empleado: string | null;
  nota: string | null;
  comandaId: number | null;
  costoCentavos: number | null;
};
export type FilaConteo = {
  insumoId: number;
  nombre: string;
  unidad: Unidad;
  /** Lo que decía el sistema antes de contar. */
  teorico: number;
  contado: number;
  diferencia: number;
  /** Lo que se vendió entre que se contó y que se guardó (ya descontado del stock). */
  vendidoAlContar: number;
  /** Lo que vale la diferencia (negativo = faltante). null sin costo. */
  valorCentavos: number | null;
};
export type Conteo = { lote: string; creadoEn: string; empleado: string | null; nota: string | null; filas: FilaConteo[] };
export type EstadoInventario = {
  zonas: Zona[];
  insumos: Insumo[];
  preparaciones: Preparacion[];
  productos: RecetaProducto[];
  opciones: RecetaOpcion[];
  ultimoConteo: Conteo | null;
};

/** Evita que se acumulen errores de punto flotante (0.1 + 0.2…). */
const redondear = (x: number) => Math.round(x * 10_000) / 10_000;

// ---------- Movimientos ----------

type Registro = {
  insumoId: number;
  tipo: Movimiento["tipo"];
  cantidad: number;
  comandaId?: number | null;
  lineaId?: number | null;
  cancelacionId?: number | null;
  costoCentavos?: number | null;
  lote?: string | null;
  nota?: string | null;
  empleadoId?: number | null;
  contado?: number | null;
};

/** Mueve existencias y deja el registro con el saldo. `fijarEn`: el conteo deja el stock exacto. Va dentro de una transacción. */
/** Devuelve el id del movimiento. */
function mover(r: Registro, fijarEn?: number): number {
  const c = db();
  const { stock } = c.prepare(`SELECT stock FROM insumos WHERE id = ?`).get(r.insumoId) as { stock: number };
  const saldo = fijarEn ?? redondear(stock + r.cantidad);
  c.prepare(`UPDATE insumos SET stock = ? WHERE id = ?`).run(saldo, r.insumoId);
  const { lastInsertRowid } = c.prepare(
    `INSERT INTO movimientos_inventario
       (insumo_id, tipo, cantidad, saldo, comanda_id, linea_id, cancelacion_id, costo_centavos, lote, nota, empleado_id, contado)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    r.insumoId,
    r.tipo,
    redondear(r.cantidad),
    saldo,
    r.comandaId ?? null,
    r.lineaId ?? null,
    r.cancelacionId ?? null,
    r.costoCentavos ?? null,
    r.lote ?? null,
    r.nota ?? null,
    r.empleadoId ?? null,
    r.contado ?? null,
  );
  return Number(lastInsertRowid);
}

// ---------- Preparaciones ----------

type Lleva = { rinde: number; items: ItemReceta[]; preparaciones: ItemPreparacion[] };

function leerPreparaciones(): Map<number, Lleva & { nombre: string; unidad: Unidad }> {
  const c = db();
  const mapa = new Map(
    (c.prepare(`SELECT id, nombre, unidad, rinde FROM preparaciones ORDER BY nombre`).all() as { id: number; nombre: string; unidad: Unidad; rinde: number }[]).map(
      ({ id, ...p }) => [id, { ...p, items: [] as ItemReceta[], preparaciones: [] as ItemPreparacion[] }],
    ),
  );
  if (!mapa.size) return mapa;
  for (const f of c.prepare(`SELECT preparacion_id AS de, insumo_id AS insumoId, usa_id AS usaId, cantidad FROM preparacion_items ORDER BY id`).all() as {
    de: number;
    insumoId: number | null;
    usaId: number | null;
    cantidad: number;
  }[]) {
    if (f.insumoId != null) mapa.get(f.de)!.items.push({ insumoId: f.insumoId, cantidad: f.cantidad });
    else mapa.get(f.de)!.preparaciones.push({ preparacionId: f.usaId!, cantidad: f.cantidad });
  }
  return mapa;
}

/** Una receta en puros insumos: cada preparación se cambia por lo que lleva. No hay vueltas: se revisa al guardar. */
function enInsumos(receta: Omit<Lleva, "rinde">, todas: Map<number, Lleva>, veces = 1, total = new Map<number, number>()): Map<number, number> {
  for (const it of receta.items) total.set(it.insumoId, (total.get(it.insumoId) ?? 0) + it.cantidad * veces);
  for (const p of receta.preparaciones) {
    const prep = todas.get(p.preparacionId)!;
    enInsumos(prep, todas, (veces * p.cantidad) / prep.rinde, total);
  }
  return total;
}

/** Receta por dueño (producto u opción) en puros insumos, sólo los activos. */
function recetasDe(columna: "producto_id" | "opcion_id", ids: number[]): Map<number, ItemReceta[]> {
  const mapa = new Map<number, ItemReceta[]>();
  if (!ids.length) return mapa;
  const filas = db()
    .prepare(
      `SELECT r.${columna} AS dueno, r.insumo_id AS insumoId, r.cantidad
       FROM recetas r JOIN insumos i ON i.id = r.insumo_id AND i.activo = 1
       WHERE r.${columna} IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(ids)) as { dueno: number; insumoId: number; cantidad: number }[];
  for (const { dueno, ...item } of filas) {
    if (!mapa.has(dueno)) mapa.set(dueno, []);
    mapa.get(dueno)!.push(item);
  }
  const conPreparacion = db()
    .prepare(
      `SELECT ${columna} AS dueno, preparacion_id AS preparacionId, cantidad FROM receta_preparaciones
       WHERE ${columna} IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(ids)) as { dueno: number; preparacionId: number; cantidad: number }[];
  if (conPreparacion.length) {
    const todas = leerPreparaciones();
    const activos = new Set(db().prepare(`SELECT id FROM insumos WHERE activo = 1`).pluck().all() as number[]);
    for (const { dueno, ...p } of conPreparacion) {
      for (const [insumoId, cantidad] of enInsumos({ items: [], preparaciones: [p] }, todas)) {
        if (!activos.has(insumoId)) continue;
        if (!mapa.has(dueno)) mapa.set(dueno, []);
        mapa.get(dueno)!.push({ insumoId, cantidad });
      }
    }
  }
  return mapa;
}

/**
 * Descuenta lo que gasta una comanda nueva. Se llama dentro de la transacción que la crea:
 * si algo falla, no se crea ni la comanda ni el descuento. Nunca bloquea la venta: si el
 * stock teórico queda en negativo, el conteo lo corrige.
 */
export function descontarVenta(
  comandaId: number,
  lineas: {
    lineaId: number;
    productoId: number;
    cantidad: number;
    opcionIds: number[];
    /** Si es un combo, lo que trae: se descuenta la receta de cada platillo. */
    combo?: { productoId: number; cantidad: number; opcionIds: number[]; elegidoCon: number | null }[];
  }[],
  empleadoId: number,
) {
  const deProducto = recetasDe("producto_id", [...new Set(lineas.flatMap((l) => [l.productoId, ...(l.combo ?? []).map((p) => p.productoId)]))]);
  const deOpcion = recetasDe("opcion_id", [...new Set(lineas.flatMap((l) => [...l.opcionIds, ...(l.combo ?? []).flatMap((p) => [...p.opcionIds, ...(p.elegidoCon ? [p.elegidoCon] : [])])]))]);
  for (const l of lineas) {
    const porInsumo = new Map<number, number>();
    // Un combo con receta propia (capturada en Inventario) gasta ésa, no además la de sus platillos.
    // Si un platillo no tiene receta pero la opción con que se eligió ("Clásica") sí, se gasta la de la opción.
    const partes = l.combo && !deProducto.has(l.productoId)
      ? l.combo.map((p) => (p.elegidoCon && !deProducto.has(p.productoId) ? { ...p, opcionIds: [...p.opcionIds, p.elegidoCon] } : p))
      : [{ productoId: l.productoId, cantidad: 1, opcionIds: l.opcionIds }];
    for (const p of partes) {
      // Por platillo: "sin pan" en uno que no lleva pan no debe sumar pan ni restarle al de junto.
      const suyo = new Map<number, number>();
      for (const it of [...(deProducto.get(p.productoId) ?? []), ...p.opcionIds.flatMap((o) => deOpcion.get(o) ?? [])]) {
        suyo.set(it.insumoId, (suyo.get(it.insumoId) ?? 0) + it.cantidad);
      }
      for (const [insumoId, n] of suyo) if (n > 0) porInsumo.set(insumoId, (porInsumo.get(insumoId) ?? 0) + n * p.cantidad);
    }
    for (const [insumoId, porPieza] of porInsumo) {
      mover({ insumoId, tipo: "venta", cantidad: -porPieza * l.cantidad, comandaId, lineaId: l.lineaId, empleadoId });
    }
  }
}

/**
 * Devuelve lo de piezas canceladas que cocina no había terminado. Devuelve exactamente la
 * parte proporcional de lo que se descontó en la venta (aunque la receta haya cambiado).
 */
export function devolverCancelacion(
  cancelacionId: number,
  comandaId: number,
  partes: { lineaId: number; piezas: number }[],
  empleadoId: number,
) {
  // Una línea que se partió al pasar piezas a otra cuenta es una "familia": la venta quedó
  // registrada en la original y se reparte por pieza entre todas.
  const c = db();
  const familia = `SELECT id FROM comanda_lineas
                   WHERE coalesce(origen_linea_id, id) = (SELECT coalesce(origen_linea_id, id) FROM comanda_lineas WHERE id = ?)`;
  const gastado = c.prepare(
    `SELECT insumo_id AS insumoId, -sum(cantidad) AS cantidad FROM movimientos_inventario
     WHERE linea_id IN (${familia}) AND tipo = 'venta' GROUP BY insumo_id`,
  );
  const piezasFamilia = c.prepare(`SELECT sum(cantidad) AS n FROM comanda_lineas WHERE id IN (${familia})`);
  for (const p of partes) {
    const { n: deTotal } = piezasFamilia.get(p.lineaId) as { n: number };
    for (const g of gastado.all(p.lineaId) as { insumoId: number; cantidad: number }[]) {
      const cantidad = (g.cantidad * p.piezas) / deTotal;
      if (cantidad > 0) mover({ insumoId: g.insumoId, tipo: "devolucion", cantidad, comandaId, lineaId: p.lineaId, cancelacionId, empleadoId });
    }
  }
}

// ---------- Consultas para Admin ----------

export function estadoInventario(): EstadoInventario {
  const c = db();
  const hace7d = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const insumos = (
    c
      .prepare(
        `SELECT i.id, i.nombre, i.unidad, i.stock, i.minimo, i.costo_unitario_centavos AS costoUnitarioCentavos, i.activo, i.zona_id AS zonaId,
                coalesce((SELECT -sum(m.cantidad) FROM movimientos_inventario m
                          WHERE m.insumo_id = i.id AND m.tipo IN ('venta', 'devolucion') AND m.creado_en >= ?), 0) AS usado7d,
                (SELECT count(*) FROM recetas r WHERE r.insumo_id = i.id)
                  + (SELECT count(*) FROM preparacion_items t WHERE t.insumo_id = i.id) AS enRecetas
         FROM insumos i ORDER BY i.activo DESC, i.nombre`,
      )
      .all(hace7d) as (Omit<Insumo, "activo"> & { activo: number })[]
  ).map((i) => ({ ...i, activo: i.activo === 1, usado7d: redondear(i.usado7d) }));
  const porId = new Map(insumos.map((i) => [i.id, i]));

  const todas = c.prepare(`SELECT producto_id AS productoId, opcion_id AS opcionId, insumo_id AS insumoId, cantidad FROM recetas ORDER BY id`).all() as {
    productoId: number | null;
    opcionId: number | null;
    insumoId: number;
    cantidad: number;
  }[];
  const itemsDe = (campo: "productoId" | "opcionId", id: number) =>
    todas.filter((r) => r[campo] === id).map(({ insumoId, cantidad }) => ({ insumoId, cantidad }));
  const usos = c.prepare(`SELECT producto_id AS productoId, opcion_id AS opcionId, preparacion_id AS preparacionId, cantidad FROM receta_preparaciones ORDER BY id`).all() as {
    productoId: number | null;
    opcionId: number | null;
    preparacionId: number;
    cantidad: number;
  }[];
  const preparacionesDe = (campo: "productoId" | "opcionId", id: number) =>
    usos.filter((r) => r[campo] === id).map(({ preparacionId, cantidad }) => ({ preparacionId, cantidad }));
  const preps = leerPreparaciones();
  const costoDe = (gasto: Map<number, number>) => {
    let costo = 0;
    let completo = gasto.size > 0;
    for (const [insumoId, n] of gasto) {
      const unitario = porId.get(insumoId)!.costoUnitarioCentavos;
      if (unitario == null) completo = false;
      else costo += unitario * n;
    }
    return { costo, completo };
  };

  const productos = (
    c
      .prepare(
        `SELECT p.id AS productoId, p.nombre, ca.nombre AS categoria, p.precio_centavos AS precioCentavos, p.activo,
                EXISTS (SELECT 1 FROM combo_platillos WHERE combo_id = p.id) AS esCombo
         FROM productos p LEFT JOIN categorias ca ON ca.id = p.categoria_id
         ORDER BY p.activo DESC, ca.orden IS NULL, ca.orden, p.orden, p.nombre`,
      )
      .all() as { productoId: number; nombre: string; categoria: string | null; precioCentavos: number; activo: number; esCombo: number }[]
  ).map((p) => {
    const items = itemsDe("productoId", p.productoId);
    const preparaciones = preparacionesDe("productoId", p.productoId);
    const gasto = enInsumos({ items, preparaciones }, preps);
    const { costo, completo } = costoDe(gasto);
    let alcanza: number | null = null;
    for (const [insumoId, cantidad] of gasto) {
      const ins = porId.get(insumoId)!;
      if (!ins.activo) continue;
      const n = Math.max(0, Math.floor(ins.stock / cantidad + 1e-9));
      alcanza = alcanza == null ? n : Math.min(alcanza, n);
    }
    return { ...p, activo: p.activo === 1, esCombo: p.esCombo === 1, items, preparaciones, costoCentavos: Math.round(costo), costoCompleto: completo, alcanza };
  });

  const opciones = (
    c
      .prepare(
        `SELECT o.id AS opcionId, g.nombre AS grupo, o.nombre, o.activa
         FROM opciones o JOIN grupos_opciones g ON g.id = o.grupo_id ORDER BY g.nombre, o.orden, o.id`,
      )
      .all() as { opcionId: number; grupo: string; nombre: string; activa: number }[]
  ).map((o) => ({ ...o, activa: o.activa === 1, items: itemsDe("opcionId", o.opcionId), preparaciones: preparacionesDe("opcionId", o.opcionId) }));

  const preparaciones = [...preps].map(([id, p]) => {
    const { costo, completo } = costoDe(enInsumos(p, preps));
    return { id, ...p, costoUnitarioCentavos: costo / p.rinde, costoCompleto: completo, usadaEn: dondeVa(id) };
  });

  const zonas = (
    c.prepare(`SELECT id, nombre, activa FROM zonas_inventario ORDER BY orden, nombre`).all() as (Omit<Zona, "activa"> & { activa: number })[]
  ).map((z) => ({ ...z, activa: z.activa === 1 }));
  return { zonas, insumos, preparaciones, productos, opciones, ultimoConteo: ultimoConteo(porId) };
}

function dondeVa(preparacionId: number): string[] {
  return db()
    .prepare(
      `SELECT p.nombre FROM receta_preparaciones r JOIN productos p ON p.id = r.producto_id WHERE r.preparacion_id = @id
       UNION SELECT g.nombre || ': ' || o.nombre FROM receta_preparaciones r JOIN opciones o ON o.id = r.opcion_id
             JOIN grupos_opciones g ON g.id = o.grupo_id WHERE r.preparacion_id = @id
       UNION SELECT p.nombre FROM preparacion_items t JOIN preparaciones p ON p.id = t.preparacion_id WHERE t.usa_id = @id`,
    )
    .pluck()
    .all({ id: preparacionId }) as string[];
}

/**
 * Lo mismo que ve Admin en "Conteo", para cocina: sin costos ni recetas, nada más lo que
 * necesita para decir cuánto queda de cada cosa. También para que no viaje dinero al navegador.
 */
export function estadoConteoCocina(): EstadoInventario {
  const { zonas, insumos, ultimoConteo } = estadoInventario();
  return {
    zonas,
    insumos: insumos.map((i) => ({ ...i, costoUnitarioCentavos: null })),
    preparaciones: [],
    productos: [],
    opciones: [],
    ultimoConteo: ultimoConteo && { ...ultimoConteo, filas: ultimoConteo.filas.map((f) => ({ ...f, valorCentavos: null })) },
  };
}

function ultimoConteo(porId: Map<number, Insumo>): Conteo | null {
  const c = db();
  const ultimo = c
    .prepare(
      `SELECT m.lote, m.creado_en AS creadoEn, e.nombre AS empleado, m.nota FROM movimientos_inventario m
       LEFT JOIN empleados e ON e.id = m.empleado_id WHERE m.tipo = 'conteo' ORDER BY m.id DESC LIMIT 1`,
    )
    .get() as Omit<Conteo, "filas"> | undefined;
  if (!ultimo) return null;
  const filas = (
    c.prepare(`SELECT insumo_id AS insumoId, cantidad, saldo, contado FROM movimientos_inventario WHERE lote = ? ORDER BY id`).all(ultimo.lote) as {
      insumoId: number;
      cantidad: number;
      saldo: number;
      contado: number | null;
    }[]
  ).map((m) => {
    const ins = porId.get(m.insumoId)!;
    // Lo que había según el sistema en el momento de contar = contado − diferencia.
    const contado = m.contado ?? m.saldo;
    return {
      insumoId: m.insumoId,
      nombre: ins.nombre,
      unidad: ins.unidad,
      teorico: redondear(contado - m.cantidad),
      contado,
      diferencia: m.cantidad,
      vendidoAlContar: redondear(contado - m.saldo),
      valorCentavos: ins.costoUnitarioCentavos == null ? null : Math.round(m.cantidad * ins.costoUnitarioCentavos),
    };
  });
  return { ...ultimo, filas };
}

export function movimientosDe(insumoId: number, limite = 60): Movimiento[] {
  return db()
    .prepare(
      `SELECT m.id, m.tipo, m.cantidad, m.saldo, m.creado_en AS creadoEn, e.nombre AS empleado, m.nota,
              m.comanda_id AS comandaId, m.costo_centavos AS costoCentavos
       FROM movimientos_inventario m LEFT JOIN empleados e ON e.id = m.empleado_id
       WHERE m.insumo_id = ? ORDER BY m.id DESC LIMIT ?`,
    )
    .all(insumoId, limite) as Movimiento[];
}

// ---------- Acciones de Admin ----------

const id = z.number().int().positive();
const cantidadPositiva = z.number().finite().positive("La cantidad debe ser mayor a cero").max(10_000_000);
const nota = z.string().trim().max(200).optional();

export const AccionInventarioSchema = z.discriminatedUnion("accion", [
  z.object({
    accion: z.literal("insumo.guardar"),
    id: id.optional(),
    nombre: z.string().trim().min(1, "Falta el nombre").max(60),
    /** Al crear, obligatoria. Al editar, si cambia se convierte como en `insumo.unidad`. */
    unidad: z.enum(UNIDADES).optional(),
    minimo: z.number().finite().min(0).max(10_000_000),
    costoUnitarioCentavos: z.number().finite().min(0).max(100_000_000).nullable().optional(),
    /** null = sin zona; sin el campo (pantallas viejas) se queda donde estaba. */
    zonaId: id.nullable().optional(),
  }),
  z.object({ accion: z.literal("insumo.activo"), id, activo: z.boolean() }),
  z.object({ accion: z.literal("zona.guardar"), id: id.optional(), nombre: z.string().trim().min(1, "Falta el nombre").max(40) }),
  z.object({ accion: z.literal("zona.activa"), id, activa: z.boolean() }),
  z.object({ accion: z.literal("zona.mover"), id, hacia: z.union([z.literal(-1), z.literal(1)]) }),
  /** Corregir cómo se mide (también desde cocina). Ver cambiarUnidad. */
  z.object({ accion: z.literal("insumo.unidad"), id, unidad: z.enum(UNIDADES) }),
  z.object({
    accion: z.literal("receta.guardar"),
    productoId: id.optional(),
    opcionId: id.optional(),
    items: z
      .array(z.object({ insumoId: id, cantidad: z.number().finite().min(-1_000_000).max(1_000_000) }))
      .max(40),
    /** Sin el campo (pantallas viejas) las preparaciones de la receta se quedan como estaban. */
    preparaciones: z
      .array(z.object({ preparacionId: id, cantidad: z.number().finite().min(-1_000_000).max(1_000_000) }))
      .max(40)
      .optional(),
  }),
  /** Receta que no se vende sola: lo que lleva la tanda y cuánto rinde. */
  z.object({
    accion: z.literal("preparacion.guardar"),
    id: id.optional(),
    nombre: z.string().trim().min(1, "Falta el nombre").max(60),
    unidad: z.enum(UNIDADES),
    rinde: cantidadPositiva,
    items: z.array(z.object({ insumoId: id, cantidad: cantidadPositiva })).max(40),
    preparaciones: z.array(z.object({ preparacionId: id, cantidad: cantidadPositiva })).max(40),
  }),
  z.object({ accion: z.literal("preparacion.borrar"), id }),
  /** Aceptar lo que sugiere lib/ajustes-receta.ts. `de`: lo que decía la receta al calcularlo. */
  z.object({
    accion: z.literal("receta.ajustar"),
    insumoId: id,
    cambios: z
      .array(z.object({ tipo: z.enum(["producto", "opcion", "preparacion"]), id, de: z.number().finite(), a: z.number().finite().min(-1_000_000).max(1_000_000) }))
      .min(1, "Elige qué recetas cambiar")
      .max(500),
  }),
  /** Entrada de mercancía. Con costo, actualiza el costo unitario (último precio de compra). */
  z.object({
    accion: z.literal("compra"),
    insumoId: id,
    cantidad: cantidadPositiva,
    costoTotalCentavos: z.number().int().min(0).max(100_000_000).optional(),
    nota,
    /** Se pagó con dinero del cajón: queda como salida de efectivo del turno abierto. */
    pagadoDeCaja: z.boolean().optional(),
  }),
  /** Lo que se tira, se quema, se cae… */
  z.object({ accion: z.literal("merma"), insumoId: id, cantidad: cantidadPositiva, nota: z.string().trim().min(3, "Escribe qué pasó").max(200) }),
  /** Conteo físico: el stock queda en lo contado y se registra la diferencia. */
  z.object({
    accion: z.literal("conteo"),
    filas: z
      .array(
        z.object({
          insumoId: id,
          contado: z.number().finite().min(0).max(10_000_000),
          /** Cuándo se escribió ese número: lo vendido después ya no estaba en lo contado. */
          contadoEn: z.iso.datetime().optional(),
        }),
      )
      .min(1, "No contaste nada")
      .max(500),
    nota,
  }),
]);
export type AccionInventario = z.infer<typeof AccionInventarioSchema>;

function exigirInsumo(insumoId: number): { unidad: Unidad; activo: number } {
  const i = db().prepare(`SELECT unidad, activo FROM insumos WHERE id = ?`).get(insumoId) as { unidad: Unidad; activo: number } | undefined;
  if (!i) throw new ErrorDeNegocio("Ese insumo ya no existe; recarga la pantalla", 404);
  return i;
}

/**
 * Cambia la unidad de un insumo (se dio de alta como peso y era por pieza, por ejemplo).
 * g, ml y pieza no se convierten entre sí, así que se conserva lo que la gente escribió:
 * - existencia, mínimo, costo, compras, mermas y conteos se capturan en la unidad grande
 *   (kg, L, pz): "50 kg" pasa a "50 pz", y el costo por kg pasa a ser el costo por pieza;
 * - las recetas se capturan en la base (g, ml, pz): "1 g" pasa a "1 pz", no se tocan.
 * Lo vendido antes del cambio salió con la unidad equivocada: después conviene un conteo.
 */
const FACTOR_GRANDE: Record<Unidad, number> = { g: 1000, ml: 1000, pieza: 1 };
function cambiarUnidad(insumoId: number, nueva: Unidad) {
  const c = db();
  const { unidad } = exigirInsumo(insumoId);
  if (unidad === nueva) return;
  const k = FACTOR_GRANDE[nueva] / FACTOR_GRANDE[unidad];
  c.prepare(
    `UPDATE insumos SET unidad = ?, stock = stock * ?, minimo = minimo * ?, costo_unitario_centavos = costo_unitario_centavos / ? WHERE id = ?`,
  ).run(nueva, k, k, k, insumoId);
  c.prepare(`UPDATE movimientos_inventario SET cantidad = cantidad * ?, saldo = saldo * ?, contado = contado * ? WHERE insumo_id = ?`).run(
    k,
    k,
    k,
    insumoId,
  );
}

function exigirPreparacion(preparacionId: number) {
  if (!db().prepare(`SELECT 1 FROM preparaciones WHERE id = ?`).get(preparacionId)) throw new ErrorDeNegocio("Esa preparación ya no existe; recarga la pantalla", 404);
}

const hayRepetidos = (ids: number[]) => new Set(ids).size !== ids.length;

function exigirZona(zonaId: number) {
  if (!db().prepare(`SELECT 1 FROM zonas_inventario WHERE id = ?`).get(zonaId)) throw new ErrorDeNegocio("Esa zona ya no existe; recarga la pantalla", 404);
}

const CAMBIAN_RECETAS = new Set<AccionInventario["accion"]>(["receta.guardar", "receta.ajustar", "preparacion.guardar", "insumo.activo", "insumo.guardar", "insumo.unidad"]);

/** Cuánto gasta de cada insumo cada platillo y opción, como texto para comparar antes y después de un cambio. */
function gastoPorInsumo(): Map<number, string> {
  const c = db();
  const total = new Map<number, string>();
  const unidades = new Map((c.prepare(`SELECT id, unidad FROM insumos`).all() as { id: number; unidad: string }[]).map((i) => [i.id, i.unidad]));
  for (const [columna, tabla] of [["producto_id", "productos"], ["opcion_id", "opciones"]] as const) {
    const ids = c.prepare(`SELECT id FROM ${tabla} ORDER BY id`).pluck().all() as number[];
    const recetas = recetasDe(columna, ids);
    for (const dueno of ids) {
      const suma = new Map<number, number>();
      for (const it of recetas.get(dueno) ?? []) suma.set(it.insumoId, (suma.get(it.insumoId) ?? 0) + it.cantidad);
      for (const [insumoId, n] of suma) total.set(insumoId, `${total.get(insumoId) ?? unidades.get(insumoId)}|${columna}${dueno}:${redondear(n)}`);
    }
  }
  return total;
}

export function ejecutarAccionInventario(a: AccionInventario, yo: Empleado) {
  const c = db();
  let tocoCaja: boolean | void;
  try {
    tocoCaja = c
      .transaction(() => {
        if (!CAMBIAN_RECETAS.has(a.accion)) return aplicar(a, yo);
        const antes = gastoPorInsumo();
        const r = aplicar(a, yo);
        const despues = gastoPorInsumo();
        const marcar = c.prepare(`UPDATE insumos SET receta_cambio_en = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`);
        for (const id of new Set([...antes.keys(), ...despues.keys()])) if (antes.get(id) !== despues.get(id)) marcar.run(id);
        return r;
      })
      .immediate();
  } catch (e) {
    if ((e as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") {
      throw new ErrorDeNegocio(a.accion === "zona.guardar" ? "Ya hay una zona con ese nombre" : a.accion === "preparacion.guardar" ? "Ya hay una preparación con ese nombre" : "Ya hay un insumo con ese nombre", 409);
    }
    throw e;
  }
  if (tocoCaja) publicar({ tipo: "turno" }); // la pantalla de caja recalcula lo que debe haber
}

/** Devuelve true si registró una salida de efectivo en caja. */
function aplicar(a: AccionInventario, yo: Empleado): boolean | void {
  const c = db();
  switch (a.accion) {
    case "insumo.guardar":
      if (a.id == null) {
        if (!a.unidad) throw new ErrorDeNegocio("Elige la unidad (g, ml o pieza)");
        if (a.zonaId != null) exigirZona(a.zonaId);
        c.prepare(`INSERT INTO insumos (nombre, unidad, minimo, costo_unitario_centavos, zona_id) VALUES (?, ?, ?, ?, ?)`).run(
          a.nombre,
          a.unidad,
          a.minimo,
          a.costoUnitarioCentavos ?? null,
          a.zonaId ?? null,
        );
      } else {
        exigirInsumo(a.id);
        if (a.unidad) cambiarUnidad(a.id, a.unidad);
        if (a.zonaId !== undefined) {
          if (a.zonaId !== null) exigirZona(a.zonaId);
          c.prepare(`UPDATE insumos SET zona_id = ? WHERE id = ?`).run(a.zonaId, a.id);
        }
        c.prepare(`UPDATE insumos SET nombre = ?, minimo = ?, costo_unitario_centavos = ? WHERE id = ?`).run(
          a.nombre,
          a.minimo,
          a.costoUnitarioCentavos ?? null,
          a.id,
        );
      }
      return;

    case "zona.guardar":
      if (a.id == null) {
        const { n } = c.prepare(`SELECT coalesce(max(orden) + 1, 0) AS n FROM zonas_inventario`).get() as { n: number };
        c.prepare(`INSERT INTO zonas_inventario (nombre, orden) VALUES (?, ?)`).run(a.nombre, n);
      } else {
        exigirZona(a.id);
        c.prepare(`UPDATE zonas_inventario SET nombre = ? WHERE id = ?`).run(a.nombre, a.id);
      }
      return;

    case "zona.activa": {
      exigirZona(a.id);
      const { n } = c.prepare(`SELECT count(*) AS n FROM insumos WHERE zona_id = ? AND activo = 1`).get(a.id) as { n: number };
      // Si se ocultara con insumos, quedarían en una zona que ya no se ve.
      if (!a.activa && n > 0) throw new ErrorDeNegocio(`Esa zona tiene ${n} insumo${n === 1 ? "" : "s"}; pásalos a otra antes de ocultarla`, 409);
      c.prepare(`UPDATE zonas_inventario SET activa = ? WHERE id = ?`).run(a.activa ? 1 : 0, a.id);
      return;
    }

    case "zona.mover": {
      const ids = (c.prepare(`SELECT id FROM zonas_inventario ORDER BY orden, nombre`).all() as { id: number }[]).map((f) => f.id);
      const i = ids.indexOf(a.id);
      if (i < 0) throw new ErrorDeNegocio("Esa zona ya no existe; recarga la pantalla", 404);
      const j = i + a.hacia;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      const poner = c.prepare(`UPDATE zonas_inventario SET orden = ? WHERE id = ?`);
      ids.forEach((x, n) => poner.run(n, x));
      return;
    }

    case "insumo.unidad":
      exigirInsumo(a.id);
      cambiarUnidad(a.id, a.unidad);
      return;

    case "insumo.activo":
      exigirInsumo(a.id);
      c.prepare(`UPDATE insumos SET activo = ? WHERE id = ?`).run(a.activo ? 1 : 0, a.id);
      return;

    case "receta.guardar": {
      if ((a.productoId == null) === (a.opcionId == null)) throw new ErrorDeNegocio("La receta es de un platillo o de una opción", 400);
      const deProducto = a.productoId != null;
      const dueno = (deProducto ? a.productoId : a.opcionId)!;
      if (!c.prepare(`SELECT 1 FROM ${deProducto ? "productos" : "opciones"} WHERE id = ?`).get(dueno)) {
        throw new ErrorDeNegocio("Ya no existe; recarga la pantalla", 404);
      }
      const items = a.items.filter((it) => it.cantidad !== 0);
      if (new Set(items.map((it) => it.insumoId)).size !== items.length) throw new ErrorDeNegocio("Hay un insumo repetido en la receta");
      for (const it of items) {
        exigirInsumo(it.insumoId);
        if (deProducto && it.cantidad < 0) throw new ErrorDeNegocio("En un platillo las cantidades van en positivo");
      }
      c.prepare(`DELETE FROM recetas WHERE ${deProducto ? "producto_id" : "opcion_id"} = ?`).run(dueno);
      const insertar = c.prepare(`INSERT INTO recetas (producto_id, opcion_id, insumo_id, cantidad) VALUES (?, ?, ?, ?)`);
      for (const it of items) insertar.run(deProducto ? dueno : null, deProducto ? null : dueno, it.insumoId, it.cantidad);

      if (a.preparaciones) {
        const preps = a.preparaciones.filter((p) => p.cantidad !== 0);
        if (hayRepetidos(preps.map((p) => p.preparacionId))) throw new ErrorDeNegocio("Hay una preparación repetida en la receta");
        c.prepare(`DELETE FROM receta_preparaciones WHERE ${deProducto ? "producto_id" : "opcion_id"} = ?`).run(dueno);
        const poner = c.prepare(`INSERT INTO receta_preparaciones (producto_id, opcion_id, preparacion_id, cantidad) VALUES (?, ?, ?, ?)`);
        for (const p of preps) {
          exigirPreparacion(p.preparacionId);
          if (deProducto && p.cantidad < 0) throw new ErrorDeNegocio("En un platillo las cantidades van en positivo");
          poner.run(deProducto ? dueno : null, deProducto ? null : dueno, p.preparacionId, p.cantidad);
        }
      }
      return;
    }

    case "preparacion.guardar": {
      if (!a.items.length && !a.preparaciones.length) throw new ErrorDeNegocio("Agrega lo que lleva");
      if (hayRepetidos(a.items.map((it) => it.insumoId)) || hayRepetidos(a.preparaciones.map((p) => p.preparacionId))) {
        throw new ErrorDeNegocio("Hay algo repetido en la receta");
      }
      a.items.forEach((it) => exigirInsumo(it.insumoId));
      a.preparaciones.forEach((p) => exigirPreparacion(p.preparacionId));
      let suya = a.id;
      if (suya == null) {
        suya = Number(c.prepare(`INSERT INTO preparaciones (nombre, unidad, rinde) VALUES (?, ?, ?)`).run(a.nombre, a.unidad, a.rinde).lastInsertRowid);
      } else {
        exigirPreparacion(suya);
        // Si algo que lleva ya la lleva a ella, nunca se acabaría de calcular.
        const vuelta = c
          .prepare(
            `WITH RECURSIVE lleva(id) AS (
               SELECT value FROM json_each(?) UNION SELECT t.usa_id FROM preparacion_items t JOIN lleva ON t.preparacion_id = lleva.id WHERE t.usa_id IS NOT NULL
             ) SELECT 1 FROM lleva WHERE id = ?`,
          )
          .get(JSON.stringify(a.preparaciones.map((p) => p.preparacionId)), suya);
        if (vuelta) throw new ErrorDeNegocio("Una preparación no puede llevarse a sí misma, ni a otra que la lleve", 409);
        c.prepare(`UPDATE preparaciones SET nombre = ?, unidad = ?, rinde = ? WHERE id = ?`).run(a.nombre, a.unidad, a.rinde, suya);
        c.prepare(`DELETE FROM preparacion_items WHERE preparacion_id = ?`).run(suya);
      }
      const poner = c.prepare(`INSERT INTO preparacion_items (preparacion_id, insumo_id, usa_id, cantidad) VALUES (?, ?, ?, ?)`);
      for (const it of a.items) poner.run(suya, it.insumoId, null, it.cantidad);
      for (const p of a.preparaciones) poner.run(suya, null, p.preparacionId, p.cantidad);
      return;
    }

    case "receta.ajustar": {
      exigirInsumo(a.insumoId);
      for (const x of a.cambios) {
        const [tabla, columna] = x.tipo === "preparacion" ? ["preparacion_items", "preparacion_id"] : ["recetas", x.tipo === "producto" ? "producto_id" : "opcion_id"];
        const fila = c.prepare(`SELECT id, cantidad FROM ${tabla} WHERE ${columna} = ? AND insumo_id = ?`).get(x.id, a.insumoId) as { id: number; cantidad: number } | undefined;
        if (!fila || fila.cantidad !== x.de) throw new ErrorDeNegocio("Una receta cambió mientras tanto; vuelve a calcular", 409);
        if (Math.sign(x.a) !== Math.sign(x.de)) throw new ErrorDeNegocio("Esa cantidad no se puede poner en la receta");
        c.prepare(`UPDATE ${tabla} SET cantidad = ? WHERE id = ?`).run(x.a, fila.id);
      }
      return;
    }

    case "preparacion.borrar": {
      exigirPreparacion(a.id);
      const va = dondeVa(a.id);
      if (va.length) throw new ErrorDeNegocio(`Va en ${va.slice(0, 3).join(", ")}${va.length > 3 ? ` y ${va.length - 3} más` : ""}; quítala de ahí primero`, 409);
      c.prepare(`DELETE FROM preparaciones WHERE id = ?`).run(a.id);
      return;
    }

    case "compra": {
      exigirInsumo(a.insumoId);
      const movimientoId = mover({
        insumoId: a.insumoId,
        tipo: "compra",
        cantidad: a.cantidad,
        costoCentavos: a.costoTotalCentavos ?? null,
        nota: a.nota || null,
        empleadoId: yo.id,
      });
      if (a.costoTotalCentavos != null) {
        c.prepare(`UPDATE insumos SET costo_unitario_centavos = ? WHERE id = ?`).run(a.costoTotalCentavos / a.cantidad, a.insumoId);
      }
      if (a.pagadoDeCaja) {
        if (!a.costoTotalCentavos) throw new ErrorDeNegocio("Para pagarla del cajón escribe cuánto costó");
        const { nombre } = c.prepare(`SELECT nombre FROM insumos WHERE id = ?`).get(a.insumoId) as { nombre: string };
        registrarMovimientoCaja({
          envioId: crypto.randomUUID(),
          tipo: "salida",
          montoCentavos: a.costoTotalCentavos,
          motivo: `Compra: ${nombre}${a.nota ? ` (${a.nota})` : ""}`.slice(0, 200),
          empleadoId: yo.id,
          movimientoInventarioId: movimientoId,
        });
        return true;
      }
      return;
    }

    case "merma":
      exigirInsumo(a.insumoId);
      mover({ insumoId: a.insumoId, tipo: "merma", cantidad: -a.cantidad, nota: a.nota, empleadoId: yo.id });
      return;

    case "conteo": {
      if (new Set(a.filas.map((f) => f.insumoId)).size !== a.filas.length) throw new ErrorDeNegocio("Hay un insumo contado dos veces");
      const lote = crypto.randomUUID();
      const ahora = Date.now();
      // Ventas (menos devoluciones) de un insumo desde un momento. Sólo eso pasa solo mientras se cuenta;
      // compras y merma las captura el admin, que no las hace a medio conteo.
      const vendidoDesde = c.prepare(
        `SELECT coalesce(-sum(cantidad), 0) AS v FROM movimientos_inventario
         WHERE insumo_id = ? AND tipo IN ('venta', 'devolucion') AND creado_en > ?`,
      );
      for (const f of a.filas) {
        exigirInsumo(f.insumoId);
        const { stock } = c.prepare(`SELECT stock FROM insumos WHERE id = ?`).get(f.insumoId) as { stock: number };
        // Un reloj de teléfono adelantado o un borrador de hace días no deben descontar de más:
        // sólo cuenta si fue en las últimas 12 horas.
        const en = f.contadoEn ? Date.parse(f.contadoEn) : NaN;
        const vendido =
          Number.isFinite(en) && en < ahora && ahora - en <= 12 * 3_600_000
            ? (vendidoDesde.get(f.insumoId, new Date(en).toISOString()) as { v: number }).v
            : 0;
        // Hay ahora lo contado menos lo que salió después; la diferencia es contra lo que había al contar.
        const saldo = redondear(f.contado - vendido);
        mover({ insumoId: f.insumoId, tipo: "conteo", cantidad: saldo - stock, lote, nota: a.nota || null, empleadoId: yo.id, contado: f.contado }, saldo);
      }
      return;
    }
  }
}

/** Insumos en o debajo de su mínimo, el más escaso primero (reportes y ticket de corte). */
export function insumosEnMinimo(): { id: number; nombre: string; unidad: string; stock: number; minimo: number }[] {
  return db()
    .prepare(
      `SELECT id, nombre, unidad, stock, minimo FROM insumos
       WHERE activo = 1 AND minimo > 0 AND stock <= minimo ORDER BY stock / minimo, nombre`,
    )
    .all() as { id: number; nombre: string; unidad: string; stock: number; minimo: number }[];
}
