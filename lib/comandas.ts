import "server-only";
import { z } from "zod";
import { armarCombo, combosDe, extrasPropios, nombreDeCombo } from "./combos";
import { db } from "./db";
import { despertarColaImpresion } from "./impresion/senal";
import { publicar } from "./eventos";
import { ErrorDeNegocio } from "./errores";
import { descontarVenta } from "./inventario";
import { partesLocales } from "./fechas";
import type { Impresion } from "./eventos-tipos";

// ---------- Validación de entrada ----------

/**
 * A qué cuenta va la ronda:
 * - "mesa": a la cuenta abierta de la mesa (se crea si no hay). Lo normal.
 * - "existente": a una cuenta concreta (cuando la mesa tiene varias).
 * - "nueva": cuenta aparte en la misma mesa (pagan por separado, para llevar).
 */
export const DestinoCuentaSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("mesa") }),
  z.object({ tipo: z.literal("existente"), id: z.number().int().positive() }),
  z.object({ tipo: z.literal("nueva"), nombre: z.string().trim().max(40) }),
]);
export type DestinoCuenta = z.infer<typeof DestinoCuentaSchema>;

export const NuevaComandaSchema = z.object({
  envioId: z.uuid(),
  mesaId: z.number().int().positive(),
  // Envíos guardados en teléfonos antes de que existieran las cuentas no lo traen.
  cuenta: DestinoCuentaSchema.default({ tipo: "mesa" }),
  /**
   * Cuántas personas son (sólo cuenta en la primera ronda de una cuenta). Si no viene, se toma
   * el número de platillos de esa ronda sin contar bebidas. 0 = el mesero no sabe: se queda sin dato.
   */
  personas: z.number().int().min(0).max(99).optional(),
  lineas: z
    .array(
      z.object({
        productoId: z.number().int().positive(),
        cantidad: z.number().int().min(1).max(50),
        notas: z.string().trim().max(200).optional(),
        /** Ids de las opciones elegidas (tamaño, salsa, término…). */
        opciones: z.array(z.number().int().positive()).max(30).default([]),
        /** Va incluido con otro platillo de la comanda (fruta con el almuerzo): en $0. */
        incluido: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(100),
});
export type NuevaComanda = z.infer<typeof NuevaComandaSchema>;

// ---------- Tipos de salida ----------

export type Producto = {
  id: number;
  codigo: string;
  nombre: string;
  precioCentavos: number;
  categoriaId: number | null;
  descripcion: string | null;
  /** Está en el menú pero hoy no hay: se muestra, pero no se puede pedir. */
  agotado: boolean;
  /** Ids de los grupos de opciones que hay que elegir, en orden. */
  grupos: number[];
  /** Sólo combos: opciones que hoy no se pueden elegir porque su platillo está agotado. */
  opcionesAgotadas?: number[];
  /** Trae otros platillos: se nombra "regular" o "especial" según lo elegido. */
  esCombo?: boolean;
  /** Opciones que en este platillo cuestan distinto de lo normal (id → centavos). */
  extras?: Record<number, number>;
};
/**
 * esBebida: sus platillos no cuentan para estimar cuántas personas son.
 * incluye: productos que van con cada platillo de la categoría (fruta, café…); al enviar se confirma cuántos.
 */
export type Categoria = { id: number; nombre: string; esBebida: boolean; incluye: number[] };
export type Opcion = { id: number; nombre: string; precioExtraCentavos: number };
export type GrupoOpciones = { id: number; nombre: string; minimo: number; maximo: number; opciones: Opcion[] };
export type Menu = { categorias: Categoria[]; grupos: GrupoOpciones[]; productos: Producto[] };
export type Mesa = { id: number; nombre: string };

export type OpcionElegida = { grupo: string; nombre: string; precioExtraCentavos: number };

export type LineaComanda = {
  id: number;
  productoId: number;
  nombre: string;
  cantidad: number;
  /** Precio base + extras de las opciones. */
  precioUnitarioCentavos: number;
  notas: string | null;
  opciones: OpcionElegida[];
  /** Piezas canceladas (0..cantidad). */
  cancelada: number;
  /** Su categoría está marcada "es bebida": va al ticket de caja, no al de cocina. */
  esBebida: boolean;
  /** Va incluido con otro platillo (fruta con el almuerzo): en $0 y en su sección del ticket. */
  incluido: boolean;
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
  cuentaId: number | null;
  /** Nombre de la cuenta si es "aparte" ("Juan", "Llevar 3"); null si es la de la mesa. */
  cuenta: string | null;
  /** 1 = primera ronda de la cuenta, 2 = segunda… */
  ronda: number;
  /** Cuándo cocina la marcó lista (o el sistema la dio por servida); null = pendiente en cocina. */
  listaEn: string | null;
  /** true = nadie de cocina la marcó: se dio por servida sola (ver lib/cocina.ts). */
  listaAuto: boolean;
  /** Ronda pasada desde otra cuenta: la comanda de cocina de donde vienen sus platillos. */
  origenComandaId: number | null;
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
  cuenta?: string | null;
  ronda?: number;
  /** Copia pedida a mano: el ticket lo dice en grande. */
  reimpresion?: boolean;
  lineas: { cantidad: number; nombre: string; notas: string | null; opciones?: string[]; incluido?: boolean }[];
};

/**
 * Contenido de un ticket de esta comanda: sólo lo que sigue en pie (sin lo cancelado).
 * Las bebidas van aparte, en el ticket de caja (ver `TIPOS_CAJA` en impresion/cola.ts):
 * `soloBebidas` elige cuál de los dos tickets se está armando.
 */
export function contenidoDe(c: Comanda, reimpresion = false, soloBebidas = false): ContenidoComanda {
  return {
    comandaId: c.id,
    mesa: c.mesa,
    creadaEn: c.creadaEn,
    mesero: c.mesero,
    cuenta: c.cuenta,
    ronda: c.ronda,
    ...(reimpresion ? { reimpresion: true } : {}),
    lineas: c.lineas
      .filter((l) => l.cantidad > l.cancelada)
      .filter((l) => l.esBebida === soloBebidas)
      .map((l) => ({
        cantidad: l.cantidad - l.cancelada,
        nombre: l.nombre,
        notas: l.notas,
        opciones: l.opciones.map((o) => o.nombre),
        ...(l.incluido ? { incluido: true } : {}),
      })),
  };
}

/**
 * Encola los tickets de una comanda: el de cocina sólo si hay algo que cocinar y el de
 * bebidas sólo si hay bebidas (un pedido de puras bebidas no saca un papel vacío en cocina).
 * Devuelve cuántos encoló. Va dentro de la transacción de quien lo llama.
 */
export function encolarTickets(c: Comanda, reimpresion = false): number {
  const insertar = db().prepare(`INSERT INTO trabajos_impresion (tipo, comanda_id, contenido) VALUES (?, ?, ?)`);
  let n = 0;
  for (const [tipo, soloBebidas] of [["comanda", false], ["bebidas", true]] as const) {
    const contenido = contenidoDe(c, reimpresion, soloBebidas);
    if (!contenido.lineas.length) continue;
    insertar.run(tipo, c.id, JSON.stringify(contenido));
    n++;
  }
  return n;
}

// Vive en su propio módulo para que otros (inventario) lo usen sin importar éste.
export { ErrorDeNegocio };

// ---------- Consultas ----------

export function listarMenu(): Menu {
  const conexion = db();
  const categorias = conexion
    // Sin categorías vacías: un botón que no lleva a nada sólo confunde al mesero.
    .prepare(
      `SELECT id, nombre, es_bebida AS esBebida,
              (SELECT json_group_array(i.producto_id) FROM categoria_incluye i
                 JOIN productos p ON p.id = i.producto_id AND p.activo = 1 WHERE i.categoria_id = c.id) AS incluye
       FROM categorias c
       WHERE activa = 1 AND EXISTS (SELECT 1 FROM productos p WHERE p.categoria_id = c.id AND p.activo = 1)
       ORDER BY orden, nombre`,
    )
    .all()
    .map((c) => {
      const f = c as Omit<Categoria, "esBebida" | "incluye"> & { esBebida: number; incluye: string };
      return { ...f, esBebida: f.esBebida === 1, incluye: JSON.parse(f.incluye) as number[] };
    });
  const combos = combosDe("todos");
  const extras = extrasPropios("todos");
  const productos = (
    conexion
      .prepare(
        `SELECT p.id, p.codigo, p.nombre, p.precio_centavos AS precioCentavos,
                p.categoria_id AS categoriaId, p.descripcion, p.agotado,
                (SELECT json_group_array(grupo_id) FROM
                   (SELECT grupo_id FROM producto_grupos WHERE producto_id = p.id ORDER BY orden)) AS grupos
         FROM productos p
         LEFT JOIN categorias c ON c.id = p.categoria_id
         WHERE p.activo = 1
         ORDER BY c.orden IS NULL, c.orden, p.orden, p.nombre`,
      )
      .all() as (Omit<Producto, "grupos" | "agotado"> & { grupos: string; agotado: number })[]
  ).map((p) => {
    const trae = combos.get(p.id) ?? [];
    const sinOpcion = trae.filter((x) => !x.disponible && x.opcionId !== null).map((x) => x.opcionId!);
    return {
      ...p,
      // Un combo se agota con cualquiera de los platillos que siempre trae.
      agotado: p.agotado === 1 || trae.some((x) => !x.disponible && x.opcionId === null),
      grupos: JSON.parse(p.grupos) as number[],
      ...(trae.length ? { esCombo: true } : {}),
      ...(extras.has(p.id) ? { extras: extras.get(p.id) } : {}),
      ...(sinOpcion.length ? { opcionesAgotadas: sinOpcion } : {}),
    };
  });

  const usados = [...new Set(productos.flatMap((p) => p.grupos))];
  const grupos = conexion
    .prepare(
      `SELECT id, nombre, minimo, maximo FROM grupos_opciones
       WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id`,
    )
    .all(JSON.stringify(usados)) as Omit<GrupoOpciones, "opciones">[];
  const opciones = conexion
    .prepare(
      `SELECT id, grupo_id AS grupoId, nombre, precio_extra_centavos AS precioExtraCentavos
       FROM opciones WHERE activa = 1 AND grupo_id IN (SELECT value FROM json_each(?))
       ORDER BY orden, id`,
    )
    .all(JSON.stringify(usados)) as (Opcion & { grupoId: number })[];
  return {
    categorias,
    productos,
    grupos: grupos.map((g) => ({
      ...g,
      opciones: opciones
        .filter((o) => o.grupoId === g.id)
        .map((o) => ({ id: o.id, nombre: o.nombre, precioExtraCentavos: o.precioExtraCentavos })),
    })),
  };
}

export function listarMesas(): Mesa[] {
  return db().prepare(`SELECT id, nombre FROM mesas WHERE activa = 1 ORDER BY orden, id`).all() as Mesa[];
}

function lineasDe(comandaIds: number[]): Map<number, LineaComanda[]> {
  const mapa = new Map<number, LineaComanda[]>();
  if (comandaIds.length === 0) return mapa;
  const filas = db()
    .prepare(
      `SELECT comanda_lineas.id, comanda_lineas.comanda_id AS comandaId, comanda_lineas.producto_id AS productoId,
              comanda_lineas.nombre_producto AS nombre, comanda_lineas.cantidad,
              comanda_lineas.precio_unitario_centavos AS precioUnitarioCentavos, comanda_lineas.notas, comanda_lineas.cancelada,
              comanda_lineas.incluido, COALESCE(categorias.es_bebida, 0) AS esBebida
       FROM comanda_lineas
       LEFT JOIN productos ON productos.id = comanda_lineas.producto_id
       LEFT JOIN categorias ON categorias.id = productos.categoria_id
       WHERE comanda_lineas.comanda_id IN (SELECT value FROM json_each(?))
       ORDER BY comanda_lineas.id`,
    )
    .all(JSON.stringify(comandaIds)) as (Omit<LineaComanda, "opciones" | "esBebida" | "incluido"> & {
    comandaId: number;
    esBebida: number;
    incluido: number;
  })[];
  const opciones = db()
    .prepare(
      `SELECT o.linea_id AS lineaId, o.grupo, o.nombre, o.precio_extra_centavos AS precioExtraCentavos
       FROM comanda_linea_opciones o
       JOIN comanda_lineas l ON l.id = o.linea_id
       WHERE l.comanda_id IN (SELECT value FROM json_each(?))
       ORDER BY o.id`,
    )
    .all(JSON.stringify(comandaIds)) as (OpcionElegida & { lineaId: number })[];
  const opcionesDe = new Map<number, OpcionElegida[]>();
  for (const { lineaId, ...o } of opciones) {
    if (!opcionesDe.has(lineaId)) opcionesDe.set(lineaId, []);
    opcionesDe.get(lineaId)!.push(o);
  }
  for (const { comandaId, esBebida, incluido, ...linea } of filas) {
    if (!mapa.has(comandaId)) mapa.set(comandaId, []);
    mapa.get(comandaId)!.push({ ...linea, esBebida: esBebida === 1, incluido: incluido === 1, opciones: opcionesDe.get(linea.id) ?? [] });
  }
  return mapa;
}

const SELECT_COMANDA = `
  SELECT c.id, c.envio_id AS envioId, c.mesa_id AS mesaId, m.nombre AS mesa, c.estado,
         c.total_centavos AS totalCentavos, c.creada_en AS creadaEn,
         c.mesero_id AS meseroId, e.nombre AS mesero,
         c.cuenta_id AS cuentaId, cu.nombre AS cuenta, c.lista_en AS listaEn, c.lista_auto AS listaAuto, c.origen_comanda_id AS origenComandaId,
         CASE WHEN c.cuenta_id IS NULL THEN 1 ELSE
           (SELECT count(*) FROM comandas r WHERE r.cuenta_id = c.cuenta_id AND r.id <= c.id) END AS ronda,
         t.estado AS impresionEstado, t.ultimo_error AS impresionError
  FROM comandas c
  JOIN mesas m ON m.id = c.mesa_id
  LEFT JOIN empleados e ON e.id = c.mesero_id
  LEFT JOIN cuentas cu ON cu.id = c.cuenta_id
  LEFT JOIN trabajos_impresion t ON t.id = (
    SELECT id FROM trabajos_impresion
    -- El de cocina; si la comanda es de puras bebidas no tiene, y se ve el de bebidas.
    WHERE comanda_id = c.id AND tipo IN ('comanda', 'bebidas') ORDER BY tipo = 'comanda' DESC, id DESC LIMIT 1
  )`;

type FilaComanda = Omit<Comanda, "lineas" | "impresion" | "listaAuto"> & {
  listaAuto: number;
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

function armar({ impresionEstado, impresionError, listaAuto, ...c }: FilaComanda, lineas: LineaComanda[]): Comanda {
  return {
    ...c,
    listaAuto: listaAuto === 1,
    lineas,
    impresion: impresionEstado ? estadoImpresion(impresionEstado, impresionError) : null,
  };
}

function comandasDonde(where: string, ...args: unknown[]): Comanda[] {
  const comandas = db().prepare(`${SELECT_COMANDA} WHERE ${where}`).all(...args) as FilaComanda[];
  const lineas = lineasDe(comandas.map((c) => c.id));
  return comandas.map((c) => armar(c, lineas.get(c.id) ?? []));
}

/**
 * Lo que cocina tiene pendiente: todo lo que no ha marcado como listo (incluye canceladas sin "enterado").
 * Sin las comandas de puras bebidas: esas no pasan por cocina (van al ticket de caja).
 */
export function listarComandasPendientes(): Comanda[] {
  return comandasDonde(`c.lista_en IS NULL ORDER BY c.creada_en, c.id`).filter((c) => c.lineas.some((l) => !l.esBebida));
}

export function comandaPorId(id: number): Comanda | undefined {
  return comandasDonde(`c.id = ?`, id)[0];
}

function comandaPorEnvioId(envioId: string): Comanda | undefined {
  return comandasDonde(`c.envio_id = ?`, envioId)[0];
}

/** Comandas de varias cuentas, agrupadas por cuenta. */
export function comandasDeCuentas(cuentaIds: number[]): Map<number, Comanda[]> {
  const mapa = new Map<number, Comanda[]>();
  if (!cuentaIds.length) return mapa;
  for (const c of comandasDonde(`c.cuenta_id IN (SELECT value FROM json_each(?)) ORDER BY c.id`, JSON.stringify(cuentaIds))) {
    if (!mapa.has(c.cuentaId!)) mapa.set(c.cuentaId!, []);
    mapa.get(c.cuentaId!)!.push(c);
  }
  return mapa;
}

// ---------- Opciones: validación ----------

type OpcionValida = { id: number; grupoId: number; grupo: string; nombre: string; precioExtraCentavos: number };

/**
 * Revisa que cada línea traiga opciones válidas para su platillo: que existan, estén
 * activas, pertenezcan a sus grupos y que se respete el mínimo y máximo de cada grupo.
 * Devuelve, por línea, las opciones elegidas en el orden de los grupos.
 */
function validarOpciones(
  lineas: NuevaComanda["lineas"],
  porId: Map<number, { id: number; nombre: string }>,
): OpcionValida[][] {
  const conexion = db();
  const productoIds = [...porId.keys()];
  const gruposDe = new Map<number, { id: number; nombre: string; minimo: number; maximo: number }[]>();
  const filasGrupos = conexion
    .prepare(
      `SELECT pg.producto_id AS productoId, g.id, g.nombre, g.minimo, g.maximo
       FROM producto_grupos pg JOIN grupos_opciones g ON g.id = pg.grupo_id
       WHERE pg.producto_id IN (SELECT value FROM json_each(?))
       ORDER BY pg.orden`,
    )
    .all(JSON.stringify(productoIds)) as { productoId: number; id: number; nombre: string; minimo: number; maximo: number }[];
  for (const { productoId, ...g } of filasGrupos) {
    if (!gruposDe.has(productoId)) gruposDe.set(productoId, []);
    gruposDe.get(productoId)!.push(g);
  }

  const opcionIds = [...new Set(lineas.flatMap((l) => l.opciones))];
  const opciones = new Map(
    (
      conexion
        .prepare(
          `SELECT o.id, o.grupo_id AS grupoId, g.nombre AS grupo, o.nombre, o.precio_extra_centavos AS precioExtraCentavos
           FROM opciones o JOIN grupos_opciones g ON g.id = o.grupo_id
           WHERE o.activa = 1 AND o.id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify(opcionIds)) as OpcionValida[]
    ).map((o) => [o.id, o]),
  );

  const extras = extrasPropios(productoIds);
  return lineas.map((l) => {
    const producto = porId.get(l.productoId)!;
    const grupos = gruposDe.get(l.productoId) ?? [];
    if (new Set(l.opciones).size !== l.opciones.length) {
      throw new ErrorDeNegocio(`${producto.nombre}: hay una opción repetida`);
    }
    const elegidas = l.opciones.map((id) => opciones.get(id));
    if (elegidas.some((o) => !o || !grupos.some((g) => g.id === o.grupoId))) {
      throw new ErrorDeNegocio(`${producto.nombre}: una de las opciones ya no está disponible; elígela de nuevo`, 422, {
        opcionesNoDisponibles: true,
      });
    }
    const resultado: OpcionValida[] = [];
    for (const g of grupos) {
      const delGrupo = (elegidas as OpcionValida[]).filter((o) => o.grupoId === g.id);
      if (delGrupo.length < g.minimo) {
        throw new ErrorDeNegocio(
          g.minimo === 1 ? `${producto.nombre}: elige ${g.nombre}` : `${producto.nombre}: elige al menos ${g.minimo} en ${g.nombre}`,
        );
      }
      if (delGrupo.length > g.maximo) {
        throw new ErrorDeNegocio(`${producto.nombre}: máximo ${g.maximo} en ${g.nombre}`);
      }
      resultado.push(...delGrupo.map((o) => ({ ...o, precioExtraCentavos: extras.get(l.productoId)?.[o.id] ?? o.precioExtraCentavos })));
    }
    return resultado;
  });
}

// ---------- Cuenta a la que va una ronda ----------

/**
 * Cuenta aparte sin nombre: la hora del pedido ("21:05"), para distinguirla. Si en la mesa ya hay
 * una abierta con esa hora, "21:05 (2)". Se calcula dentro de la transacción de la comanda: dos
 * meseros a la vez no sacan el mismo.
 */
function nombreAutomatico(mesa: Mesa): string {
  const p = partesLocales(Date.now());
  const hora = `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
  const abiertas = new Set(
    (db().prepare(`SELECT nombre FROM cuentas WHERE mesa_id = ? AND estado = 'abierta'`).all(mesa.id) as { nombre: string | null }[]).map((c) => c.nombre),
  );
  if (!abiertas.has(hora)) return hora;
  let n = 2;
  while (abiertas.has(`${hora} (${n})`)) n++;
  return `${hora} (${n})`;
}

function resolverCuenta(destino: DestinoCuenta, mesa: Mesa, meseroId: number): number {
  const conexion = db();
  const abrir = (nombre: string | null) =>
    Number(
      conexion.prepare(`INSERT INTO cuentas (mesa_id, nombre, abierta_por) VALUES (?, ?, ?)`).run(mesa.id, nombre, meseroId)
        .lastInsertRowid,
    );

  if (destino.tipo === "nueva") return abrir(destino.nombre || nombreAutomatico(mesa));

  if (destino.tipo === "existente") {
    const c = conexion.prepare(`SELECT mesa_id AS mesaId, estado FROM cuentas WHERE id = ?`).get(destino.id) as
      | { mesaId: number; estado: string }
      | undefined;
    if (!c || c.mesaId !== mesa.id) throw new ErrorDeNegocio("Esa cuenta no es de esta mesa; vuelve a elegirla", 422, { cuentaInvalida: true });
    if (c.estado !== "abierta") {
      throw new ErrorDeNegocio(`La cuenta de ${mesa.nombre} ya se cerró; envíala a una cuenta nueva`, 422, { cuentaInvalida: true });
    }
    return destino.id;
  }

  const abiertas = conexion.prepare(`SELECT id FROM cuentas WHERE mesa_id = ? AND estado = 'abierta'`).all(mesa.id) as { id: number }[];
  if (abiertas.length === 0) return abrir(null);
  if (abiertas.length === 1) return abiertas[0].id;
  throw new ErrorDeNegocio(`${mesa.nombre} tiene ${abiertas.length} cuentas abiertas; elige a cuál va`, 422, { cuentaInvalida: true });
}

// ---------- Crear comanda (idempotente) ----------

/**
 * Crea la comanda, sus líneas y su trabajo de impresión en una sola transacción.
 * Si el `envioId` ya existe, devuelve la comanda existente sin crear nada:
 * el teléfono puede reintentar el envío cuantas veces quiera.
 */
/**
 * Un incluido (fruta con el almuerzo) sólo vale si en la misma comanda va un platillo de una
 * categoría que lo incluye; si no, sería un platillo gratis. Cuántos los decide el mesero.
 */
function validarIncluidos(lineas: NuevaComanda["lineas"], porId: Map<number, { nombre: string; categoriaId: number | null }>) {
  const incluidos = lineas.filter((l) => l.incluido);
  if (!incluidos.length) return;
  if (incluidos.some((l) => l.opciones.length)) throw new ErrorDeNegocio("Lo incluido no lleva opciones");
  const categorias = [...new Set(lineas.filter((l) => !l.incluido).map((l) => porId.get(l.productoId)!.categoriaId))].filter((c) => c != null);
  const permitidos = new Set(
    (
      db()
        .prepare(`SELECT producto_id AS id FROM categoria_incluye WHERE categoria_id IN (SELECT value FROM json_each(?))`)
        .all(JSON.stringify(categorias)) as { id: number }[]
    ).map((f) => f.id),
  );
  const ajenos = incluidos.filter((l) => !permitidos.has(l.productoId));
  if (ajenos.length) {
    throw new ErrorDeNegocio(`No va incluido con lo que se pidió: ${ajenos.map((l) => porId.get(l.productoId)!.nombre).join(", ")}`);
  }
}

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
        `SELECT p.id, p.nombre, p.precio_centavos AS precioCentavos, coalesce(c.es_bebida, 0) AS esBebida, p.categoria_id AS categoriaId
         FROM productos p LEFT JOIN categorias c ON c.id = p.categoria_id
         WHERE p.activo = 1 AND p.agotado = 0 AND p.id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(ids)) as { id: number; nombre: string; precioCentavos: number; esBebida: number; categoriaId: number | null }[];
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

    validarIncluidos(e.lineas, porId);
    const elegidas = validarOpciones(e.lineas, porId);
    const combos = combosDe(ids);
    const armados = e.lineas.map((l, i) => {
      const trae = combos.get(l.productoId);
      if (!trae) return null;
      const combo = armarCombo(trae, elegidas[i]);
      const falta = combo.van.find((p) => !p.disponible);
      if (falta) {
        const nombre = porId.get(l.productoId)!.nombre;
        throw new ErrorDeNegocio(`${nombre}: ya no hay ${falta.nombre}${falta.opcionId === null ? "" : "; elige otra"}`, 422, { opcionesNoDisponibles: true });
      }
      return combo;
    });
    const precioDe = (i: number) =>
      e.lineas[i].incluido ? 0 : porId.get(e.lineas[i].productoId)!.precioCentavos + elegidas[i].reduce((s, o) => s + o.precioExtraCentavos, 0);
    const total = e.lineas.reduce((s, l, i) => s + precioDe(i) * l.cantidad, 0);

    const cuentaId = resolverCuenta(e.cuenta, mesa, meseroId);
    const { lastInsertRowid } = conexion
      .prepare(`INSERT INTO comandas (envio_id, mesa_id, total_centavos, mesero_id, cuenta_id) VALUES (?, ?, ?, ?, ?)`)
      .run(e.envioId, mesa.id, total, meseroId, cuentaId);
    const comandaId = Number(lastInsertRowid);

    const insertarLinea = conexion.prepare(
      `INSERT INTO comanda_lineas
         (comanda_id, producto_id, nombre_producto, precio_unitario_centavos, cantidad, notas, incluido)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertarOpcion = conexion.prepare(
      `INSERT INTO comanda_linea_opciones (linea_id, opcion_id, grupo, nombre, precio_extra_centavos)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const paraInventario = e.lineas.map((l, i) => {
      const p = porId.get(l.productoId)!;
      const { lastInsertRowid: lineaId } = insertarLinea.run(comandaId, p.id, armados[i] ? nombreDeCombo(p.id, p.nombre, elegidas[i]) : p.nombre, precioDe(i), l.cantidad, l.notas || null, l.incluido ? 1 : 0);
      const detalle = armados[i]?.detalle ?? elegidas[i].map((o) => ({ ...o, opcionId: o.id }));
      for (const o of detalle) insertarOpcion.run(lineaId, o.opcionId, o.grupo, o.nombre, o.precioExtraCentavos);
      return { lineaId: Number(lineaId), productoId: p.id, cantidad: l.cantidad, opcionIds: elegidas[i].map((o) => o.id), combo: armados[i]?.platillos };
    });
    // Lo que gasta de cada insumo (carne, pan…), en la misma transacción.
    descontarVenta(comandaId, paraInventario, meseroId);

    // Primera ronda de la cuenta: cuántas personas son (lo que dijo el mesero o los platillos sin bebidas).
    const { previas } = conexion.prepare(`SELECT count(*) AS previas FROM comandas WHERE cuenta_id = ? AND id != ?`).get(cuentaId, comandaId) as {
      previas: number;
    };
    if (previas === 0) {
      const comida = e.lineas.reduce((s, l) => s + (porId.get(l.productoId)!.esBebida || l.incluido ? 0 : l.cantidad), 0);
      const personas = Math.min(99, e.personas ?? comida);
      if (personas > 0) conexion.prepare(`UPDATE cuentas SET personas = ? WHERE id = ? AND personas IS NULL`).run(personas, cuentaId);
    }

    encolarTickets(comandaPorEnvioId(e.envioId)!);

    // Releer para incluir los trabajos de impresión recién creados.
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
