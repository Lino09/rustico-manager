import "server-only";
import { z } from "zod";
import { db } from "./db";
import { despertarColaImpresion } from "./impresion/senal";
import { publicar } from "./eventos";
import type { Impresion } from "./eventos-tipos";

// ---------- Validación de entrada ----------

export const NuevaComandaSchema = z.object({
  envioId: z.uuid(),
  mesaId: z.number().int().positive(),
  lineas: z
    .array(
      z.object({
        productoId: z.number().int().positive(),
        cantidad: z.number().int().min(1).max(50),
        notas: z.string().trim().max(200).optional(),
      }),
    )
    .min(1)
    .max(100),
});
export type NuevaComanda = z.infer<typeof NuevaComandaSchema>;

// ---------- Tipos de salida ----------

export type Producto = { id: number; codigo: string; nombre: string; precioCentavos: number };
export type Mesa = { id: number; nombre: string };

export type LineaComanda = {
  id: number;
  productoId: number;
  nombre: string;
  cantidad: number;
  precioUnitarioCentavos: number;
  notas: string | null;
};

export type Comanda = {
  id: number;
  envioId: string;
  mesaId: number;
  mesa: string;
  estado: "abierta" | "cerrada" | "cancelada";
  totalCentavos: number;
  creadaEn: string;
  meseroId: number | null;
  /** Nombre de quien la tomó (null en comandas anteriores al login). */
  mesero: string | null;
  lineas: LineaComanda[];
  /** Estado del último ticket de cocina de esta comanda. */
  impresion: Impresion | null;
};

/** Lo que se guarda en `trabajos_impresion.contenido` para una comanda de cocina (sin precios). */
export type ContenidoComanda = {
  comandaId: number;
  mesa: string;
  creadaEn: string;
  mesero?: string | null;
  lineas: { cantidad: number; nombre: string; notas: string | null }[];
};

export class ErrorDeNegocio extends Error {
  constructor(
    message: string,
    public status = 422,
    /** Datos extra para el cliente (se incluyen en la respuesta JSON). */
    public detalle: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

// ---------- Consultas ----------

export function listarMenu(): Producto[] {
  return db()
    .prepare(
      `SELECT id, codigo, nombre, precio_centavos AS precioCentavos
       FROM productos WHERE activo = 1 ORDER BY nombre`,
    )
    .all() as Producto[];
}

export function listarMesas(): Mesa[] {
  return db().prepare(`SELECT id, nombre FROM mesas WHERE activa = 1 ORDER BY id`).all() as Mesa[];
}

function lineasDe(comandaIds: number[]): Map<number, LineaComanda[]> {
  const mapa = new Map<number, LineaComanda[]>();
  if (comandaIds.length === 0) return mapa;
  const filas = db()
    .prepare(
      `SELECT id, comanda_id AS comandaId, producto_id AS productoId, nombre_producto AS nombre,
              cantidad, precio_unitario_centavos AS precioUnitarioCentavos, notas
       FROM comanda_lineas
       WHERE comanda_id IN (SELECT value FROM json_each(?))
       ORDER BY id`,
    )
    .all(JSON.stringify(comandaIds)) as (LineaComanda & { comandaId: number })[];
  for (const { comandaId, ...linea } of filas) {
    if (!mapa.has(comandaId)) mapa.set(comandaId, []);
    mapa.get(comandaId)!.push(linea);
  }
  return mapa;
}

const SELECT_COMANDA = `
  SELECT c.id, c.envio_id AS envioId, c.mesa_id AS mesaId, m.nombre AS mesa, c.estado,
         c.total_centavos AS totalCentavos, c.creada_en AS creadaEn,
         c.mesero_id AS meseroId, e.nombre AS mesero,
         t.estado AS impresionEstado, t.ultimo_error AS impresionError
  FROM comandas c
  JOIN mesas m ON m.id = c.mesa_id
  LEFT JOIN empleados e ON e.id = c.mesero_id
  LEFT JOIN trabajos_impresion t ON t.id = (
    SELECT id FROM trabajos_impresion
    WHERE comanda_id = c.id AND tipo = 'comanda' ORDER BY id DESC LIMIT 1
  )`;

type FilaComanda = Omit<Comanda, "lineas" | "impresion"> & {
  impresionEstado: string | null;
  impresionError: string | null;
};

/** Traduce el estado interno del trabajo al que ven los teléfonos. */
export function estadoImpresion(estado: string, error: string | null): Impresion {
  if (estado === "impreso") return { estado: "impreso", error: null };
  if (estado === "fallido") return { estado: "fallido", error };
  // pendiente/imprimiendo: si ya falló alguna vez, está reintentando
  return error ? { estado: "reintentando", error } : { estado: "en-cola", error: null };
}

function armar({ impresionEstado, impresionError, ...c }: FilaComanda, lineas: LineaComanda[]): Comanda {
  return {
    ...c,
    lineas,
    impresion: impresionEstado ? estadoImpresion(impresionEstado, impresionError) : null,
  };
}

export function listarComandasAbiertas(): Comanda[] {
  const comandas = db()
    .prepare(`${SELECT_COMANDA} WHERE c.estado = 'abierta' ORDER BY c.creada_en, c.id`)
    .all() as FilaComanda[];
  const lineas = lineasDe(comandas.map((c) => c.id));
  return comandas.map((c) => armar(c, lineas.get(c.id) ?? []));
}

function comandaPorEnvioId(envioId: string): Comanda | undefined {
  const c = db().prepare(`${SELECT_COMANDA} WHERE c.envio_id = ?`).get(envioId) as FilaComanda | undefined;
  if (!c) return undefined;
  return armar(c, lineasDe([c.id]).get(c.id) ?? []);
}

// ---------- Crear comanda (idempotente) ----------

/**
 * Crea la comanda, sus líneas y su trabajo de impresión en una sola transacción.
 * Si el `envioId` ya existe, devuelve la comanda existente sin crear nada:
 * el teléfono puede reintentar el envío cuantas veces quiera.
 */
export function crearComanda(
  entrada: NuevaComanda,
  meseroId: number,
): { comanda: Comanda; duplicada: boolean } {
  const conexion = db();

  const tx = conexion.transaction((e: NuevaComanda) => {
    const existente = comandaPorEnvioId(e.envioId);
    if (existente) return { comanda: existente, duplicada: true };

    const mesa = conexion
      .prepare(`SELECT id, nombre FROM mesas WHERE id = ? AND activa = 1`)
      .get(e.mesaId) as Mesa | undefined;
    if (!mesa) throw new ErrorDeNegocio(`La mesa ${e.mesaId} no existe o no está activa`);

    // Precios siempre desde la base, nunca desde el cliente.
    const ids = [...new Set(e.lineas.map((l) => l.productoId))];
    const productos = conexion
      .prepare(
        `SELECT id, nombre, precio_centavos AS precioCentavos FROM productos
         WHERE activo = 1 AND id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(ids)) as { id: number; nombre: string; precioCentavos: number }[];
    const porId = new Map(productos.map((p) => [p.id, p]));
    const faltantes = ids.filter((id) => !porId.has(id));
    if (faltantes.length) {
      // Nombres para el mesero, aunque el producto ya esté desactivado.
      const nombres = conexion
        .prepare(`SELECT id, nombre FROM productos WHERE id IN (SELECT value FROM json_each(?))`)
        .all(JSON.stringify(faltantes)) as { id: number; nombre: string }[];
      const nombre = new Map(nombres.map((p) => [p.id, p.nombre]));
      throw new ErrorDeNegocio(
        `Ya no hay: ${faltantes.map((id) => nombre.get(id) ?? `producto #${id}`).join(", ")}`,
        422,
        { productosNoDisponibles: faltantes },
      );
    }

    const total = e.lineas.reduce((s, l) => s + porId.get(l.productoId)!.precioCentavos * l.cantidad, 0);

    const { lastInsertRowid } = conexion
      .prepare(`INSERT INTO comandas (envio_id, mesa_id, total_centavos, mesero_id) VALUES (?, ?, ?, ?)`)
      .run(e.envioId, mesa.id, total, meseroId);
    const comandaId = Number(lastInsertRowid);

    const insertarLinea = conexion.prepare(
      `INSERT INTO comanda_lineas
         (comanda_id, producto_id, nombre_producto, precio_unitario_centavos, cantidad, notas)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const l of e.lineas) {
      const p = porId.get(l.productoId)!;
      insertarLinea.run(comandaId, p.id, p.nombre, p.precioCentavos, l.cantidad, l.notas || null);
    }

    const comanda = comandaPorEnvioId(e.envioId)!;
    const contenido: ContenidoComanda = {
      comandaId,
      mesa: mesa.nombre,
      creadaEn: comanda.creadaEn,
      mesero: comanda.mesero,
      lineas: comanda.lineas.map((l) => ({ cantidad: l.cantidad, nombre: l.nombre, notas: l.notas })),
    };
    conexion
      .prepare(`INSERT INTO trabajos_impresion (tipo, comanda_id, contenido) VALUES ('comanda', ?, ?)`)
      .run(comandaId, JSON.stringify(contenido));

    // Releer para incluir el trabajo de impresión recién creado.
    return { comanda: comandaPorEnvioId(e.envioId)!, duplicada: false };
  });

  // `immediate` toma el candado de escritura desde el inicio: dos envíos simultáneos
  // con el mismo envioId no pueden pasar ambos la verificación de "existente".
  const resultado = tx.immediate(entrada) as { comanda: Comanda; duplicada: boolean };
  if (!resultado.duplicada) {
    publicar({ tipo: "comanda.creada", comanda: resultado.comanda });
    despertarColaImpresion();
  }
  return resultado;
}
