import "server-only";
import { z } from "zod";
import { db } from "./db";
import { autorizarSupervisor, ROLES_SUPERVISOR, type Empleado } from "./auth";
import { comandaPorId, comandasDeCuentas, encolarTickets, ErrorDeNegocio, type Comanda } from "./comandas";
import { publicar } from "./eventos";
import { devolverCancelacion } from "./inventario";
import { despertarColaImpresion } from "./impresion/senal";
import type { ContenidoCuenta } from "./impresion/plantillas";
import { mensajesDelTicket } from "./ajustes";
import type { Pago } from "./caja-tipos";
import { calcularDescuentos, type Descuento, type FilaDescuento, type LineaDescontable } from "./descuentos-calculo";

const ahora = () => new Date().toISOString();

// ---------- Cuentas abiertas ----------

export type Cuenta = {
  id: number;
  mesaId: number;
  mesa: string;
  /** null = la cuenta normal de la mesa; texto = cuenta aparte ("Juan"). */
  nombre: string | null;
  estado: "abierta" | "cerrada" | "cancelada";
  abiertaEn: string;
  /** Cuándo se cobró o se cerró (null si sigue abierta). */
  cerradaEn: string | null;
  /** Quien la abrió (a quien le toca la propina). */
  mesero: string | null;
  /** Cuántas personas son (null = no se sabe). */
  personas: number | null;
  /** Suma de las rondas, sin lo cancelado ni los descuentos. */
  totalCentavos: number;
  /** Descuentos y cortesías vigentes, con lo que descuenta cada uno ahora. */
  descuentos: Descuento[];
  descuentoCentavos: number;
  /** Lo que hay que pagar: total − descuentos. */
  aPagarCentavos: number;
  /** Pagos ya hechos (cuenta pagada en partes), sin los anulados. */
  pagos: Pago[];
  pagadoCentavos: number;
  /** Lo que falta: a pagar − pagado. */
  pendienteCentavos: number;
  comandas: Comanda[];
};

type FilaCuenta = Omit<Cuenta, "comandas" | "totalCentavos" | "descuentos" | "descuentoCentavos" | "aPagarCentavos" | "pagos" | "pagadoCentavos" | "pendienteCentavos">;

/**
 * Una cuenta sin sus rondas: lo que necesitan los reportes, el corte y el historial. Armar las
 * rondas con sus platillos y opciones es lo caro, y en un reporte de meses son decenas de miles.
 */
export type CuentaResumen = Omit<Cuenta, "comandas">;

function filasDonde(where: string, args: unknown[]): FilaCuenta[] {
  return db()
    .prepare(
      `SELECT cu.id, cu.mesa_id AS mesaId, m.nombre AS mesa, cu.nombre, cu.estado, cu.abierta_en AS abiertaEn, cu.cerrada_en AS cerradaEn, e.nombre AS mesero, cu.personas
       FROM cuentas cu JOIN mesas m ON m.id = cu.mesa_id LEFT JOIN empleados e ON e.id = cu.abierta_por
       WHERE ${where}`,
    )
    .all(...args) as FilaCuenta[];
}

/** Totales, descuentos y pagos de una cuenta (`lineas`: las de sus rondas vivas, para las cortesías). */
function conSaldos(c: FilaCuenta, totalCentavos: number, filasDesc: FilaDescuento[], lineas: LineaDescontable[], ps: Pago[]): CuentaResumen {
  const d = calcularDescuentos(totalCentavos, filasDesc, lineas);
  const pagadoCentavos = ps.reduce((s, p) => s + p.montoCentavos, 0);
  const aPagarCentavos = totalCentavos - d.descuentoCentavos;
  return {
    ...c,
    totalCentavos,
    descuentos: d.descuentos,
    descuentoCentavos: d.descuentoCentavos,
    aPagarCentavos,
    pagos: ps,
    pagadoCentavos,
    pendienteCentavos: aPagarCentavos - pagadoCentavos,
  };
}

function cuentasDonde(where: string, ...args: unknown[]): Cuenta[] {
  const filas = filasDonde(where, args);
  const ids = filas.map((c) => c.id);
  const comandas = comandasDeCuentas(ids);
  const pagos = pagosDeCuentas(ids);
  const descuentos = filasDescuento(ids);
  return filas.map((c) => {
    const cs = comandas.get(c.id) ?? [];
    const totalCentavos = cs.reduce((s, x) => s + x.totalCentavos, 0);
    const lineas = cs.filter((x) => x.estado !== "cancelada").flatMap((x) => x.lineas);
    return { ...conSaldos(c, totalCentavos, descuentos.get(c.id) ?? [], lineas, pagos.get(c.id) ?? []), comandas: cs };
  });
}

/** Lo mismo que `cuentasDonde` sin armar las rondas: los totales salen de la base y los platillos sólo se leen si hay descuentos. */
function resumenesDonde(where: string, ...args: unknown[]): CuentaResumen[] {
  const filas = filasDonde(where, args);
  const ids = filas.map((c) => c.id);
  if (!ids.length) return [];
  const conexion = db();
  const totales = new Map(
    (
      conexion
        .prepare(`SELECT cuenta_id AS id, sum(total_centavos) AS total FROM comandas WHERE cuenta_id IN (SELECT value FROM json_each(?)) GROUP BY cuenta_id`)
        .all(JSON.stringify(ids)) as { id: number; total: number }[]
    ).map((t) => [t.id, t.total]),
  );
  const pagos = pagosDeCuentas(ids);
  const descuentos = filasDescuento(ids);
  const lineas = new Map<number, LineaDescontable[]>();
  if (descuentos.size) {
    const filasLinea = conexion
      .prepare(
        `SELECT co.cuenta_id AS cuentaId, l.id, l.nombre_producto AS nombre, l.precio_unitario_centavos AS precioUnitarioCentavos, l.cantidad, l.cancelada
         FROM comanda_lineas l JOIN comandas co ON co.id = l.comanda_id
         WHERE co.estado != 'cancelada' AND co.cuenta_id IN (SELECT value FROM json_each(?)) ORDER BY l.id`,
      )
      .all(JSON.stringify([...descuentos.keys()])) as (LineaDescontable & { cuentaId: number })[];
    for (const { cuentaId, ...l } of filasLinea) {
      if (!lineas.has(cuentaId)) lineas.set(cuentaId, []);
      lineas.get(cuentaId)!.push(l);
    }
  }
  return filas.map((c) => conSaldos(c, totales.get(c.id) ?? 0, descuentos.get(c.id) ?? [], lineas.get(c.id) ?? [], pagos.get(c.id) ?? []));
}

/** Descuentos vigentes (no quitados) de varias cuentas. */
function filasDescuento(cuentaIds: number[]): Map<number, FilaDescuento[]> {
  const mapa = new Map<number, FilaDescuento[]>();
  if (!cuentaIds.length) return mapa;
  const filas = db()
    .prepare(
      `SELECT d.id, d.cuenta_id AS cuentaId, d.tipo, d.porcentaje, d.monto_centavos AS montoFijoCentavos, d.linea_id AS lineaId,
              d.cantidad, d.motivo, e.nombre AS empleado, a.nombre AS autorizo, d.creado_en AS creadoEn
       FROM descuentos d JOIN empleados e ON e.id = d.empleado_id JOIN empleados a ON a.id = d.autorizo_id
       WHERE d.quitado = 0 AND d.cuenta_id IN (SELECT value FROM json_each(?)) ORDER BY d.id`,
    )
    .all(JSON.stringify(cuentaIds)) as FilaDescuento[];
  for (const f of filas) {
    if (!mapa.has(f.cuentaId)) mapa.set(f.cuentaId, []);
    mapa.get(f.cuentaId)!.push(f);
  }
  return mapa;
}

export function listarCuentasAbiertas(): Cuenta[] {
  return cuentasDonde(`cu.estado = 'abierta' ORDER BY m.orden, m.id, cu.id`);
}

/**
 * Cuentas que se cerraron entre dos momentos (las cobradas de un turno, también las que no
 * pagaron nada por ser cortesía completa), la más reciente primero.
 */
export function listarCuentasCerradas(desde: string, hasta: string | null = null): Cuenta[] {
  return cuentasDonde(DONDE_CERRADAS, desde, hasta, hasta);
}

const DONDE_CERRADAS = `cu.estado = 'cerrada' AND cu.cerrada_en >= ? AND (? IS NULL OR cu.cerrada_en <= ?) ORDER BY cu.cerrada_en DESC, cu.id DESC`;

/** Como `listarCuentasCerradas`, sin las rondas: para reportes y cortes. */
export function listarResumenesCerrados(desde: string, hasta: string | null = null): CuentaResumen[] {
  return resumenesDonde(DONDE_CERRADAS, desde, hasta, hasta);
}

/** Cuentas que se abrieron entre dos instantes [desde, hasta), en el orden en que se abrieron (historial de Admin). */
export function listarCuentasAbiertasEntre(desdeIso: string, hastaIso: string): CuentaResumen[] {
  return resumenesDonde(`cu.abierta_en >= ? AND cu.abierta_en < ? ORDER BY cu.abierta_en, cu.id`, desdeIso, hastaIso);
}

export function cuentaPorId(id: number): Cuenta | undefined {
  return cuentasDonde(`cu.id = ?`, id)[0];
}

function pagosDeCuentas(cuentaIds: number[]): Map<number, Pago[]> {
  const mapa = new Map<number, Pago[]>();
  if (!cuentaIds.length) return mapa;
  const filas = db()
    .prepare(
      `SELECT p.id, p.cuenta_id AS cuentaId, p.metodo, p.monto_centavos AS montoCentavos, p.propina_centavos AS propinaCentavos,
              p.recibido_centavos AS recibidoCentavos, e.nombre AS empleado, p.creado_en AS creadoEn
       FROM pagos p JOIN empleados e ON e.id = p.empleado_id
       WHERE p.anulado = 0 AND p.cuenta_id IN (SELECT value FROM json_each(?)) ORDER BY p.id`,
    )
    .all(JSON.stringify(cuentaIds)) as Pago[];
  for (const p of filas) {
    if (!mapa.has(p.cuentaId)) mapa.set(p.cuentaId, []);
    mapa.get(p.cuentaId)!.push(p);
  }
  return mapa;
}

export type Saldo = { totalCentavos: number; descuentoCentavos: number; aPagarCentavos: number; pagadoCentavos: number; pendienteCentavos: number };

/** Total, descuentos y pagado de una cuenta, directo de la base (para validar dentro de transacciones). */
export function saldoDeCuenta(cuentaId: number): Saldo {
  const conexion = db();
  const { totalCentavos, pagadoCentavos } = conexion
    .prepare(
      `SELECT (SELECT coalesce(sum(total_centavos), 0) FROM comandas WHERE cuenta_id = ?) AS totalCentavos,
              (SELECT coalesce(sum(monto_centavos), 0) FROM pagos WHERE cuenta_id = ? AND anulado = 0) AS pagadoCentavos`,
    )
    .get(cuentaId, cuentaId) as { totalCentavos: number; pagadoCentavos: number };
  const filas = filasDescuento([cuentaId]).get(cuentaId) ?? [];
  let descuentoCentavos = 0;
  if (filas.length) {
    const lineas = conexion
      .prepare(
        `SELECT l.id, l.nombre_producto AS nombre, l.precio_unitario_centavos AS precioUnitarioCentavos, l.cantidad, l.cancelada
         FROM comanda_lineas l JOIN comandas c ON c.id = l.comanda_id WHERE c.cuenta_id = ? AND c.estado != 'cancelada'`,
      )
      .all(cuentaId) as LineaDescontable[];
    descuentoCentavos = calcularDescuentos(totalCentavos, filas, lineas).descuentoCentavos;
  }
  const aPagarCentavos = totalCentavos - descuentoCentavos;
  return { totalCentavos, descuentoCentavos, aPagarCentavos, pagadoCentavos, pendienteCentavos: aPagarCentavos - pagadoCentavos };
}

// ---------- Ticket de la cuenta (lo que se le lleva al cliente) ----------

export const NOMBRE_RESTAURANTE = process.env.RESTAURANTE_NOMBRE || "Rústico Grill House";

/** Junta lo pedido en todas las rondas: "3 Nachos" en vez de "1 + 2 Nachos". Sin lo cancelado. */
export function contenidoCuenta(c: Cuenta): ContenidoCuenta {
  const lineas = new Map<string, ContenidoCuenta["lineas"][number]>();
  for (const comanda of c.comandas) {
    for (const l of comanda.lineas) {
      const cantidad = l.cantidad - l.cancelada;
      if (cantidad <= 0) continue;
      // Lo incluido (fruta con el almuerzo) sale en $0 y dice por qué.
      const detalle = l.incluido ? "incluido" : l.opciones.map((o) => o.nombre).join(", ");
      const clave = `${l.nombre}|${detalle}|${l.precioUnitarioCentavos}`;
      const previa = lineas.get(clave);
      if (previa) {
        previa.cantidad += cantidad;
        previa.importeCentavos += cantidad * l.precioUnitarioCentavos;
      } else {
        lineas.set(clave, { cantidad, nombre: l.nombre, detalle: detalle || null, importeCentavos: cantidad * l.precioUnitarioCentavos });
      }
    }
  }
  return {
    restaurante: NOMBRE_RESTAURANTE,
    cuentaId: c.id,
    mesa: c.mesa,
    cuenta: c.nombre,
    mesero: c.mesero,
    impresaEn: ahora(),
    lineas: [...lineas.values()],
    subtotalCentavos: c.totalCentavos,
    descuentos: c.descuentos.map((d) => ({ texto: d.descripcion, montoCentavos: d.montoCentavos })),
    totalCentavos: c.aPagarCentavos,
    pagos: c.pagos.map((p) => ({
      metodo: p.metodo,
      montoCentavos: p.montoCentavos,
      propinaCentavos: p.propinaCentavos,
      cambioCentavos: p.recibidoCentavos == null ? 0 : p.recibidoCentavos - p.montoCentavos - p.propinaCentavos,
    })),
    pendienteCentavos: c.pendienteCentavos,
    mensajes: mensajesDelTicket(NOMBRE_RESTAURANTE, c.id),
  };
}

/** Manda a imprimir la cuenta. La puede pedir cualquiera con sesión (el mesero la lleva a la mesa). */
export function imprimirCuenta(cuentaId: number): Cuenta {
  const c = cuentaPorId(cuentaId);
  if (!c) throw new ErrorDeNegocio("Esa cuenta no existe", 404);
  if (c.estado === "cancelada") throw new ErrorDeNegocio("Esa cuenta se canceló completa; no hay nada que cobrar");
  if (!c.comandas.length) throw new ErrorDeNegocio("Esa cuenta todavía no tiene nada");
  db()
    .prepare(`INSERT INTO trabajos_impresion (tipo, comanda_id, contenido) VALUES ('cuenta', NULL, ?)`)
    .run(JSON.stringify(contenidoCuenta(c)));
  despertarColaImpresion();
  return c;
}

// ---------- Acciones sobre una comanda ya enviada ----------

const id = z.number().int().positive();
export const AccionComandaSchema = z.discriminatedUnion("accion", [
  /** Cocina la terminó (o "enterado" en una cancelada). lista:false = deshacer. */
  z.object({ accion: z.literal("lista"), comandaId: id, lista: z.boolean() }),
  z.object({ accion: z.literal("reimprimir"), comandaId: id }),
  z.object({
    accion: z.literal("cancelar"),
    envioId: z.uuid(),
    comandaId: id,
    /** Sin lineaId se cancela la comanda completa. */
    lineaId: id.optional(),
    cantidad: z.number().int().min(1).max(50).optional(),
    motivo: z.string().trim().min(3, "Escribe el motivo").max(200),
    /**
     * ¿Cocina ya lo había preparado? Se pregunta si cocina no la marcó lista: sí = se gastaron
     * los insumos (merma); no = regresan al inventario. Sin respuesta: como si no, salvo que
     * ya se haya dado por servida.
     */
    preparada: z.boolean().optional(),
    /** Si quien cancela es mesero: un supervisor (caja/admin) pone su PIN. */
    autoriza: z.object({ empleadoId: id, pin: z.string().max(12) }).optional(),
  }),
]);
export type AccionComanda = z.infer<typeof AccionComandaSchema>;

/** Quién puede hacer cada cosa. Cancelar se revisa aparte (requiere autorización). */
const PUEDE: Record<"lista" | "reimprimir", Empleado["rol"][]> = {
  lista: ["cocina", "admin", "caja"],
  reimprimir: ["mesero", "cocina", "caja", "admin"],
};

function exigirComanda(comandaId: number): Comanda {
  const c = comandaPorId(comandaId);
  if (!c) throw new ErrorDeNegocio("Esa comanda no existe", 404);
  return c;
}

/** Ejecuta la acción y devuelve la comanda como quedó. Publica el cambio a todos. */
export function ejecutarAccionComanda(a: AccionComanda, yo: Empleado): Comanda {
  if (a.accion !== "cancelar" && !PUEDE[a.accion].includes(yo.rol)) {
    throw new ErrorDeNegocio("Tu usuario no puede hacer esto", 403);
  }
  const conexion = db();

  if (a.accion === "lista") {
    exigirComanda(a.comandaId);
    const en = a.lista ? ahora() : null;
    conexion.prepare(`UPDATE comandas SET lista_en = ?, lista_auto = 0 WHERE id = ?`).run(en, a.comandaId);
    // Lo que se pasó a otra cuenta salió de esta misma preparación: queda igual.
    const pasadas = conexion.prepare(`SELECT id FROM comandas WHERE origen_comanda_id = ?`).all(a.comandaId) as { id: number }[];
    for (const p of pasadas) {
      conexion.prepare(`UPDATE comandas SET lista_en = ?, lista_auto = 0 WHERE id = ?`).run(en, p.id);
      publicar({ tipo: "comanda.actualizada", comanda: exigirComanda(p.id), silenciosa: true });
    }
  }

  if (a.accion === "reimprimir") {
    const c = exigirComanda(a.comandaId);
    if (c.estado === "cancelada") throw new ErrorDeNegocio("Esa comanda está cancelada; no hay nada que reimprimir");
    if (!encolarTickets(c, true)) {
      throw new ErrorDeNegocio("Ya se canceló todo lo de esa comanda; no hay nada que reimprimir");
    }
  }

  if (a.accion === "cancelar") {
    // La autorización va FUERA de la transacción: si fuera dentro, un error posterior
    // desharía también el conteo de PIN fallidos y se podría adivinar sin bloqueo.
    let autorizo: Empleado = yo;
    if (!ROLES_SUPERVISOR.includes(yo.rol)) {
      if (!a.autoriza) throw new ErrorDeNegocio("Para cancelar hace falta que autorice caja o un administrador", 403, { pideAutorizacion: true });
      autorizo = autorizarSupervisor(a.autoriza.empleadoId, a.autoriza.pin);
    }
    const repetida = conexion.transaction(() => cancelar(a, yo, autorizo)).immediate();
    if (repetida) return exigirComanda(a.comandaId); // reintento del mismo envío: ya estaba hecho
  }

  const comanda = exigirComanda(a.comandaId);
  // Sólo "lista" es noticia para el mesero; cancelar o reimprimir una ya lista no.
  publicar({ tipo: "comanda.actualizada", comanda, silenciosa: a.accion !== "lista" });
  if (a.accion !== "lista") despertarColaImpresion();
  return comanda;
}

/** Devuelve true si este envioId ya se había procesado (no hace nada). */
function cancelar(a: Extract<AccionComanda, { accion: "cancelar" }>, yo: Empleado, autorizo: Empleado): boolean {
  const conexion = db();
  if (conexion.prepare(`SELECT 1 FROM cancelaciones WHERE envio_id = ?`).get(a.envioId)) return true;

  const c = exigirComanda(a.comandaId);
  if (c.estado === "cancelada") throw new ErrorDeNegocio("Esa comanda ya estaba cancelada");
  // Si cocina la marcó lista, ya se hizo. Si no, lo dice quien cancela; sin respuesta,
  // vale lo que diga el sistema (dada por servida = hecha).
  const preparada = (c.listaEn !== null && !c.listaAuto) || (a.preparada ?? c.listaEn !== null);
  const estadoCuenta = c.cuentaId == null ? null : (conexion.prepare(`SELECT estado FROM cuentas WHERE id = ?`).get(c.cuentaId) as { estado: string }).estado;
  if (estadoCuenta && estadoCuenta !== "abierta") {
    throw new ErrorDeNegocio("Esa cuenta ya se cobró. Para cancelar, caja tiene que anular el pago primero.", 409);
  }

  // Qué se cancela: una línea (todas o algunas piezas) o todo lo que queda.
  let afectadas: { lineaId: number; nombre: string; opciones: string[]; cantidad: number; precio: number }[];
  if (a.lineaId != null) {
    const l = c.lineas.find((x) => x.id === a.lineaId);
    if (!l) throw new ErrorDeNegocio("Ese platillo no es de esta comanda", 404);
    const quedan = l.cantidad - l.cancelada;
    const cantidad = a.cantidad ?? quedan;
    if (quedan === 0) throw new ErrorDeNegocio(`${l.nombre} ya estaba cancelado`);
    if (cantidad > quedan) throw new ErrorDeNegocio(`Sólo quedan ${quedan} de ${l.nombre}`);
    afectadas = [
      {
        lineaId: l.id,
        nombre: l.nombre,
        opciones: l.opciones.map((o) => o.nombre),
        cantidad,
        precio: l.precioUnitarioCentavos,
      },
    ];
  } else {
    afectadas = c.lineas
      .filter((l) => l.cantidad > l.cancelada)
      .map((l) => ({
        lineaId: l.id,
        nombre: l.nombre,
        opciones: l.opciones.map((o) => o.nombre),
        cantidad: l.cantidad - l.cancelada,
        precio: l.precioUnitarioCentavos,
      }));
  }

  const sumar = conexion.prepare(`UPDATE comanda_lineas SET cancelada = cancelada + ? WHERE id = ?`);
  for (const x of afectadas) sumar.run(x.cantidad, x.lineaId);
  const { lastInsertRowid: cancelacionId } = conexion
    .prepare(
      `INSERT INTO cancelaciones (envio_id, comanda_id, linea_id, cantidad, motivo, empleado_id, autorizo_id, monto_centavos, preparada)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      a.envioId,
      c.id,
      a.lineaId ?? null,
      afectadas.reduce((s, x) => s + x.cantidad, 0),
      a.motivo,
      yo.id,
      autorizo.id,
      afectadas.reduce((s, x) => s + x.cantidad * x.precio, 0),
      preparada ? 1 : 0,
    );
  // Si no se había preparado, los insumos vuelven al inventario. Si ya estaba hecho,
  // se gastaron: no se devuelven (cuenta como merma en el siguiente conteo).
  if (!preparada) {
    devolverCancelacion(
      Number(cancelacionId),
      c.id,
      afectadas.map((x) => ({ lineaId: x.lineaId, piezas: x.cantidad })),
      yo.id,
    );
  }

  // Total sin lo cancelado; si ya no queda nada, la comanda entera queda cancelada.
  const { total, quedan } = conexion
    .prepare(
      `SELECT coalesce(sum(precio_unitario_centavos * (cantidad - cancelada)), 0) AS total,
              coalesce(sum(cantidad - cancelada), 0) AS quedan
       FROM comanda_lineas WHERE comanda_id = ?`,
    )
    .get(c.id) as { total: number; quedan: number };
  conexion
    .prepare(`UPDATE comandas SET total_centavos = ?, estado = CASE WHEN ? = 0 THEN 'cancelada' ELSE estado END WHERE id = ?`)
    .run(total, quedan, c.id);

  if (c.cuentaId != null) {
    const saldo = saldoDeCuenta(c.cuentaId);
    if (saldo.pendienteCentavos < 0) {
      // La transacción se deshace completa.
      throw new ErrorDeNegocio("Ya se pagó parte de esta cuenta y quedaría pagado de más. Caja tiene que anular un pago primero.", 409);
    }
    // Se canceló todo y no hay pagos: la cuenta se cierra sola y la mesa queda libre.
    const vivas = conexion.prepare(`SELECT count(*) AS n FROM comandas WHERE cuenta_id = ? AND estado != 'cancelada'`).get(c.cuentaId) as { n: number };
    if (vivas.n === 0 && saldo.pagadoCentavos === 0) {
      conexion
        .prepare(`UPDATE cuentas SET estado = 'cancelada', cerrada_en = ?, cerrada_por = ? WHERE id = ?`)
        .run(ahora(), autorizo.id, c.cuentaId);
    }
  }

  // Aviso impreso para cocina, sólo con lo que se cocina: las bebidas no pasan por ahí.
  const deCocina = afectadas.filter((x) => !c.lineas.find((l) => l.id === x.lineaId)!.esBebida);
  if (!deCocina.length) return false;
  // "Cancelar todo" para cocina = ya no le queda ningún platillo de esta comanda.
  const quedanEnCocina = c.lineas.some(
    (l) => !l.esBebida && l.cantidad - l.cancelada - (afectadas.find((x) => x.lineaId === l.id)?.cantidad ?? 0) > 0,
  );
  const contenido: ContenidoCancelacion = {
    comandaId: c.id,
    mesa: c.mesa,
    cuenta: c.cuenta,
    ronda: c.ronda,
    creadaEn: ahora(),
    completa: !quedanEnCocina,
    motivo: a.motivo,
    pidio: yo.nombre,
    autorizo: autorizo.id === yo.id ? null : autorizo.nombre,
    lineas: deCocina.map(({ cantidad, nombre, opciones }) => ({ cantidad, nombre, opciones })),
  };
  conexion
    .prepare(`INSERT INTO trabajos_impresion (tipo, comanda_id, contenido) VALUES ('cambio', ?, ?)`)
    .run(c.id, JSON.stringify(contenido));
  return false;
}

/** Contenido del ticket "CANCELAR" (tipo 'cambio' en la cola de impresión). */
export type ContenidoCancelacion = {
  comandaId: number;
  mesa: string;
  cuenta: string | null;
  ronda: number;
  creadaEn: string;
  /** Se canceló todo lo que quedaba de la comanda. */
  completa: boolean;
  motivo: string;
  pidio: string;
  autorizo: string | null;
  lineas: { cantidad: number; nombre: string; opciones: string[] }[];
};
