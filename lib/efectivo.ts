import "server-only";
import { db } from "./db";
import { ErrorDeNegocio } from "./errores";
import type { MovimientoCaja } from "./caja-tipos";

// Efectivo del cajón: lo que debe haber y lo que se saca o mete a medio turno.
// Aparte de caja.ts para que inventario (compras pagadas del cajón) lo use sin ciclos.

const pesos = (c: number) => (c / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

export function turnoAbiertoId(): number | null {
  return (db().prepare(`SELECT id FROM turnos WHERE cerrado_en IS NULL`).get() as { id: number } | undefined)?.id ?? null;
}

export function movimientosDeTurno(turnoId: number): MovimientoCaja[] {
  return (
    db()
      .prepare(
        `SELECT m.id, m.tipo, m.monto_centavos AS montoCentavos, m.motivo, e.nombre AS empleado, m.creado_en AS creadoEn,
                m.movimiento_inventario_id IS NOT NULL AS deCompra
         FROM movimientos_caja m JOIN empleados e ON e.id = m.empleado_id
         WHERE m.turno_id = ? AND m.anulado = 0 ORDER BY m.id`,
      )
      .all(turnoId) as (Omit<MovimientoCaja, "deCompra"> & { deCompra: number })[]
  ).map((m) => ({ ...m, deCompra: !!m.deCompra }));
}

/**
 * Lo que debe haber en el cajón ya pagadas las propinas (fondo común, se pagan en efectivo
 * también las de tarjeta): fondo + ventas y propinas en efectivo − todas las propinas
 * + entradas − salidas.
 */
export function efectivoEsperado(turnoId: number): number {
  const r = db()
    .prepare(
      `SELECT t.fondo_centavos
              + coalesce((SELECT sum(monto_centavos + propina_centavos) FROM pagos WHERE turno_id = t.id AND anulado = 0 AND metodo = 'efectivo'), 0)
              - coalesce((SELECT sum(propina_centavos) FROM pagos WHERE turno_id = t.id AND anulado = 0), 0)
              + coalesce((SELECT sum(CASE tipo WHEN 'entrada' THEN monto_centavos ELSE -monto_centavos END)
                          FROM movimientos_caja WHERE turno_id = t.id AND anulado = 0), 0) AS esperado
       FROM turnos t WHERE t.id = ?`,
    )
    .get(turnoId) as { esperado: number } | undefined;
  if (!r) throw new ErrorDeNegocio("Ese turno no existe", 404);
  return r.esperado;
}

/** Lo que hay en el cajón a medio turno: lo esperado más las propinas, que se pagan hasta el corte. */
function efectivoEnCajon(turnoId: number): number {
  const { propinas } = db()
    .prepare(`SELECT coalesce(sum(propina_centavos), 0) AS propinas FROM pagos WHERE turno_id = ? AND anulado = 0`)
    .get(turnoId) as { propinas: number };
  return efectivoEsperado(turnoId) + propinas;
}

/**
 * Registra una entrada o salida en el turno abierto. Llamar dentro de una transacción.
 * Devuelve el id; si el envioId ya se había registrado, devuelve ese sin hacer nada.
 */
export function registrarMovimientoCaja(m: {
  envioId: string;
  tipo: MovimientoCaja["tipo"];
  montoCentavos: number;
  motivo: string;
  empleadoId: number;
  movimientoInventarioId?: number;
}): number {
  const conexion = db();
  const previo = conexion.prepare(`SELECT id FROM movimientos_caja WHERE envio_id = ?`).get(m.envioId) as { id: number } | undefined;
  if (previo) return previo.id;
  const turnoId = turnoAbiertoId();
  if (!turnoId) throw new ErrorDeNegocio("No hay turno de caja abierto", 409, { sinTurno: true });
  if (m.tipo === "salida") {
    const hay = efectivoEnCajon(turnoId);
    if (m.montoCentavos > hay) throw new ErrorDeNegocio(`En el cajón debe haber ${pesos(hay)}; no alcanza para sacar ${pesos(m.montoCentavos)}`);
  }
  const { lastInsertRowid } = conexion
    .prepare(
      `INSERT INTO movimientos_caja (envio_id, turno_id, tipo, monto_centavos, motivo, movimiento_inventario_id, empleado_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(m.envioId, turnoId, m.tipo, m.montoCentavos, m.motivo, m.movimientoInventarioId ?? null, m.empleadoId);
  return Number(lastInsertRowid);
}

/** Se registró mal: deja de contar en el corte. Sólo del turno abierto. Llamar dentro de una transacción. */
export function anularMovimientoCaja(movimientoId: number, empleadoId: number) {
  const conexion = db();
  const m = conexion.prepare(`SELECT turno_id AS turnoId, tipo, monto_centavos AS monto, anulado FROM movimientos_caja WHERE id = ?`).get(movimientoId) as
    | { turnoId: number; tipo: MovimientoCaja["tipo"]; monto: number; anulado: number }
    | undefined;
  if (!m) throw new ErrorDeNegocio("Ese movimiento no existe", 404);
  if (m.anulado) return;
  if (m.turnoId !== turnoAbiertoId()) throw new ErrorDeNegocio("Ese movimiento es de un turno que ya tuvo corte", 409);
  // Anular una entrada es como sacar ese dinero: tiene que alcanzar.
  if (m.tipo === "entrada" && m.monto > efectivoEnCajon(m.turnoId)) {
    throw new ErrorDeNegocio("Sin esa entrada no alcanzaría el efectivo del cajón; revisa antes las salidas");
  }
  conexion
    .prepare(`UPDATE movimientos_caja SET anulado = 1, anulado_por = ?, anulado_en = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
    .run(empleadoId, movimientoId);
}
