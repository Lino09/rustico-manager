import "server-only";
import { z } from "zod";
import { db } from "./db";
import { autorizarSupervisor, ROLES_SUPERVISOR, type Empleado } from "./auth";
import { comandaPorId, comandasDeCuentas, contenidoDe, ErrorDeNegocio, type Comanda } from "./comandas";
import { publicar } from "./eventos";
import { despertarColaImpresion } from "./impresion/senal";

// ---------- Cuentas abiertas ----------

export type Cuenta = {
  id: number;
  mesaId: number;
  mesa: string;
  /** null = la cuenta normal de la mesa; texto = cuenta aparte ("Juan"). */
  nombre: string | null;
  abiertaEn: string;
  /** Suma de las rondas, sin lo cancelado. */
  totalCentavos: number;
  comandas: Comanda[];
};

export function listarCuentasAbiertas(): Cuenta[] {
  const filas = db()
    .prepare(
      `SELECT cu.id, cu.mesa_id AS mesaId, m.nombre AS mesa, cu.nombre, cu.abierta_en AS abiertaEn
       FROM cuentas cu JOIN mesas m ON m.id = cu.mesa_id
       WHERE cu.estado = 'abierta' ORDER BY m.orden, m.id, cu.id`,
    )
    .all() as Omit<Cuenta, "comandas" | "totalCentavos">[];
  const comandas = comandasDeCuentas(filas.map((c) => c.id));
  return filas.map((c) => {
    const cs = comandas.get(c.id) ?? [];
    return { ...c, comandas: cs, totalCentavos: cs.reduce((s, x) => s + x.totalCentavos, 0) };
  });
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

const ahora = () => new Date().toISOString();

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
    conexion
      .prepare(`UPDATE comandas SET lista_en = ? WHERE id = ?`)
      .run(a.lista ? ahora() : null, a.comandaId);
  }

  if (a.accion === "reimprimir") {
    const c = exigirComanda(a.comandaId);
    if (c.estado === "cancelada") throw new ErrorDeNegocio("Esa comanda está cancelada; no hay nada que reimprimir");
    conexion
      .prepare(`INSERT INTO trabajos_impresion (tipo, comanda_id, contenido) VALUES ('comanda', ?, ?)`)
      .run(c.id, JSON.stringify(contenidoDe(c, true)));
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
  publicar({ tipo: "comanda.actualizada", comanda });
  if (a.accion !== "lista") despertarColaImpresion();
  return comanda;
}

/** Devuelve true si este envioId ya se había procesado (no hace nada). */
function cancelar(a: Extract<AccionComanda, { accion: "cancelar" }>, yo: Empleado, autorizo: Empleado): boolean {
  const conexion = db();
  if (conexion.prepare(`SELECT 1 FROM cancelaciones WHERE envio_id = ?`).get(a.envioId)) return true;

  const c = exigirComanda(a.comandaId);
  if (c.estado === "cancelada") throw new ErrorDeNegocio("Esa comanda ya estaba cancelada");

  // Qué se cancela: una línea (todas o algunas piezas) o todo lo que queda.
  let afectadas: { lineaId: number; nombre: string; opciones: string[]; cantidad: number }[];
  if (a.lineaId != null) {
    const l = c.lineas.find((x) => x.id === a.lineaId);
    if (!l) throw new ErrorDeNegocio("Ese platillo no es de esta comanda", 404);
    const quedan = l.cantidad - l.cancelada;
    const cantidad = a.cantidad ?? quedan;
    if (quedan === 0) throw new ErrorDeNegocio(`${l.nombre} ya estaba cancelado`);
    if (cantidad > quedan) throw new ErrorDeNegocio(`Sólo quedan ${quedan} de ${l.nombre}`);
    afectadas = [{ lineaId: l.id, nombre: l.nombre, opciones: l.opciones.map((o) => `${o.grupo}: ${o.nombre}`), cantidad }];
  } else {
    afectadas = c.lineas
      .filter((l) => l.cantidad > l.cancelada)
      .map((l) => ({ lineaId: l.id, nombre: l.nombre, opciones: l.opciones.map((o) => `${o.grupo}: ${o.nombre}`), cantidad: l.cantidad - l.cancelada }));
  }

  const sumar = conexion.prepare(`UPDATE comanda_lineas SET cancelada = cancelada + ? WHERE id = ?`);
  for (const x of afectadas) sumar.run(x.cantidad, x.lineaId);
  conexion
    .prepare(
      `INSERT INTO cancelaciones (envio_id, comanda_id, linea_id, cantidad, motivo, empleado_id, autorizo_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(a.envioId, c.id, a.lineaId ?? null, afectadas.reduce((s, x) => s + x.cantidad, 0), a.motivo, yo.id, autorizo.id);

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

  // Aviso impreso para cocina.
  const contenido: ContenidoCancelacion = {
    comandaId: c.id,
    mesa: c.mesa,
    cuenta: c.cuenta,
    ronda: c.ronda,
    creadaEn: ahora(),
    completa: quedan === 0,
    motivo: a.motivo,
    pidio: yo.nombre,
    autorizo: autorizo.id === yo.id ? null : autorizo.nombre,
    lineas: afectadas.map(({ cantidad, nombre, opciones }) => ({ cantidad, nombre, opciones })),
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
