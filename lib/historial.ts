import "server-only";
// Historial de Admin: las cuentas de un día y sus tickets tal como se mandaron a imprimir.
// Cada trabajo de impresión guarda el contenido con el que se imprimió; aquí se vuelve a pasar
// por la plantilla y se parte en renglones igual que en la impresora.

import { db } from "./db";
import { ErrorDeNegocio } from "./errores";
import { cuentaPorId, listarCuentasAbiertasEntre, type CuentaResumen } from "./cuentas";
import { NOMBRE_METODO } from "./caja-tipos";
import { diaDeNegocio, esFecha, rangoDeDias, ZONA } from "./fechas";
import { renderizar } from "./impresion/plantillas";
import { renglonesDeTicket } from "./impresion/salida";
import { TIPOS_CAJA } from "./impresion/cola";
import { nombreCuenta } from "./formato";
import type { CuentaDelDia, CuentaHistorial, DiaHistorial, MovimientoCuenta, TicketHistorial } from "./historial-tipos";

type FilaTrabajo = {
  id: number;
  tipo: string;
  contenido: string;
  estado: TicketHistorial["estado"];
  creadoEn: string;
  impresoEn: string | null;
  error: string | null;
  posibleDuplicado: number;
};

const COLUMNAS = `t.id, t.tipo, t.contenido, t.estado, t.creado_en AS creadoEn, t.impreso_en AS impresoEn, t.ultimo_error AS error,
  t.posible_duplicado AS posibleDuplicado`;

function tituloTicket(tipo: string, c: Record<string, unknown>): string {
  const num = typeof c.comandaId === "number" ? ` #${c.comandaId}` : "";
  switch (tipo) {
    case "comanda":
      return `Comanda${num}${c.reimpresion ? " (reimpresión)" : ""}`;
    case "bebidas":
      return `Bebidas${num}${c.reimpresion ? " (reimpresión)" : ""}`;
    case "cambio":
      return c.aviso === "traspaso" ? "Cambio de mesa" : `Cancelación${num}`;
    case "cuenta":
      return Array.isArray(c.pagos) && c.pagos.length && c.pendienteCentavos === 0 ? "Comprobante de pago" : "Cuenta";
    case "corte":
      return "Corte de caja";
    case "nota":
    case "aviso":
      return c.titulo === "AVISO" ? "Aviso" : "Nota para caja";
    default:
      return tipo;
  }
}

function ticket(f: FilaTrabajo): TicketHistorial {
  let contenido: Record<string, unknown> = {};
  try {
    contenido = JSON.parse(f.contenido) ?? {};
  } catch {}
  let renglones: TicketHistorial["renglones"];
  try {
    renglones = renglonesDeTicket(renderizar(f.tipo, f.contenido, f.posibleDuplicado === 1));
  } catch {
    renglones = [{ texto: "(No se pudo leer este ticket)" }];
  }
  return {
    id: f.id,
    titulo: tituloTicket(f.tipo, contenido),
    impresora: TIPOS_CAJA.includes(f.tipo) ? "caja" : "cocina",
    creadoEn: f.creadoEn,
    estado: f.estado,
    impresoEn: f.impresoEn,
    error: f.estado === "fallido" ? f.error : null,
    renglones,
  };
}

function nombresDeCuentas(ids: number[]): Map<number, string> {
  if (!ids.length) return new Map();
  const filas = db()
    .prepare(`SELECT cu.id, m.nombre AS mesa, cu.nombre FROM cuentas cu JOIN mesas m ON m.id = cu.mesa_id WHERE cu.id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(ids)) as { id: number; mesa: string; nombre: string | null }[];
  return new Map(filas.map((f) => [f.id, nombreCuenta(f)]));
}

function resumen(cuentas: CuentaResumen[]): CuentaDelDia[] {
  const unidas = new Map<number, number>();
  if (cuentas.length) {
    const filas = db()
      .prepare(`SELECT id, unida_a AS unidaA FROM cuentas WHERE unida_a IS NOT NULL AND id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(cuentas.map((c) => c.id))) as { id: number; unidaA: number }[];
    for (const f of filas) unidas.set(f.id, f.unidaA);
  }
  const nombres = nombresDeCuentas([...new Set(unidas.values())]);
  return cuentas.map((c) => {
    const unidaA = unidas.get(c.id);
    return {
      id: c.id,
      nombre: nombreCuenta(c),
      mesero: c.mesero,
      estado: c.estado,
      abiertaEn: c.abiertaEn,
      cerradaEn: c.cerradaEn,
      aPagarCentavos: c.aPagarCentavos,
      pagadoCentavos: c.pagadoCentavos,
      unidaA: unidaA ? { id: unidaA, nombre: nombres.get(unidaA) ?? `Cuenta ${unidaA}` } : null,
    };
  });
}

/** Las cuentas que se abrieron en el día de negocio `fecha` y los cortes de caja impresos ese día. */
export function historialDelDia(fecha: string): DiaHistorial {
  if (!esFecha(fecha)) throw new ErrorDeNegocio("Fecha inválida: usa AAAA-MM-DD", 400);
  const { desdeIso, hastaIso } = rangoDeDias(fecha, fecha);
  const cortes = db()
    .prepare(`SELECT ${COLUMNAS} FROM trabajos_impresion t WHERE t.tipo = 'corte' AND t.creado_en >= ? AND t.creado_en < ? ORDER BY t.creado_en, t.id`)
    .all(desdeIso, hastaIso) as FilaTrabajo[];
  return { fecha, hoy: diaDeNegocio(Date.now()), zona: ZONA, cuentas: resumen(listarCuentasAbiertasEntre(desdeIso, hastaIso)), cortes: cortes.map(ticket) };
}

/**
 * Los tickets de una cuenta, en orden: las comandas y bebidas de sus rondas (también las que se le
 * pasaron de otra cuenta), sus cancelaciones, los avisos de cambio de mesa y las cuentas impresas
 * (también las de cuentas que se juntaron con ésta). Entre ellos, los platillos que se pasaron.
 */
export function historialDeCuenta(cuentaId: number): CuentaHistorial {
  const c = cuentaPorId(cuentaId);
  if (!c) throw new ErrorDeNegocio("Esa cuenta no existe", 404);
  const trabajos = db()
    .prepare(
      `WITH cs(id) AS (
         SELECT id FROM comandas WHERE cuenta_id = :cuenta
         UNION SELECT origen_comanda_id FROM comandas WHERE cuenta_id = :cuenta AND origen_comanda_id IS NOT NULL
       ),
       cus(id) AS (SELECT :cuenta UNION SELECT id FROM cuentas WHERE unida_a = :cuenta)
       SELECT ${COLUMNAS} FROM trabajos_impresion t
       WHERE t.comanda_id IN (SELECT id FROM cs)
          OR (t.tipo = 'cuenta' AND json_extract(t.contenido, '$.cuentaId') IN (SELECT id FROM cus))
          OR (t.tipo = 'cambio' AND t.comanda_id IS NULL
              AND EXISTS (SELECT 1 FROM json_each(t.contenido, '$.comandas') j WHERE json_extract(j.value, '$.comandaId') IN (SELECT id FROM cs)))
       ORDER BY t.creado_en, t.id`,
    )
    .all({ cuenta: cuentaId }) as FilaTrabajo[];

  const traspasos = db()
    .prepare(
      `SELECT tr.tipo, tr.cuenta_origen_id AS origen, tr.cuenta_destino_id AS destino, e.nombre AS empleado, tr.creado_en AS creadoEn,
              mo.nombre AS mesaOrigen, md.nombre AS mesaDestino
       FROM traspasos tr JOIN empleados e ON e.id = tr.empleado_id
       JOIN mesas mo ON mo.id = tr.mesa_origen_id JOIN mesas md ON md.id = tr.mesa_destino_id
       WHERE tr.cuenta_origen_id = ? OR tr.cuenta_destino_id = ? ORDER BY tr.creado_en, tr.id`,
    )
    .all(cuentaId, cuentaId) as {
    tipo: "platillos" | "mesa" | "juntar";
    origen: number;
    destino: number;
    empleado: string;
    creadoEn: string;
    mesaOrigen: string;
    mesaDestino: string;
  }[];
  const nombres = nombresDeCuentas(traspasos.map((t) => (t.origen === cuentaId ? t.destino : t.origen)));
  const movimientos: MovimientoCuenta[] = traspasos.map((t) => {
    const salio = t.origen === cuentaId;
    const otra = salio ? t.destino : t.origen;
    const nombre = nombres.get(otra) ?? `Cuenta ${otra}`;
    const texto =
      t.tipo === "juntar"
        ? salio
          ? `Se juntó con ${nombre}`
          : `Se le juntó ${nombre}`
        : t.tipo === "mesa"
          ? `Se cambió de ${t.mesaOrigen} a ${t.mesaDestino}`
          : salio
            ? `Pasó platillos a ${nombre}`
            : `Recibió platillos de ${nombre}`;
    return { creadoEn: t.creadoEn, texto, empleado: t.empleado, otraCuentaId: otra === cuentaId ? null : otra };
  });

  const linea: CuentaHistorial["linea"] = [
    ...trabajos.map((f) => ({ t: "ticket" as const, ticket: ticket(f) })),
    ...movimientos.map((m) => ({ t: "movimiento" as const, movimiento: m })),
  ].sort((a, b) => {
    const ta = a.t === "ticket" ? a.ticket.creadoEn : a.movimiento.creadoEn;
    const tb = b.t === "ticket" ? b.ticket.creadoEn : b.movimiento.creadoEn;
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });

  return {
    zona: ZONA,
    cuenta: {
      ...resumen([c])[0],
      personas: c.personas,
      descuentoCentavos: c.descuentoCentavos,
      pagos: c.pagos.map((p) => ({ metodo: NOMBRE_METODO[p.metodo], montoCentavos: p.montoCentavos, propinaCentavos: p.propinaCentavos })),
    },
    linea,
  };
}

// ---------- Para /backstage: los tickets de una comanda, o uno solo ----------

/** Los tickets que imprimió una comanda (la ronda, bebidas, cancelaciones, reimpresiones), en orden. */
export function ticketsDeComanda(comandaId: number): TicketHistorial[] {
  return (
    db().prepare(`SELECT ${COLUMNAS} FROM trabajos_impresion t WHERE t.comanda_id = ? ORDER BY t.creado_en, t.id`).all(comandaId) as FilaTrabajo[]
  ).map(ticket);
}

export function ticketPorId(id: number): TicketHistorial {
  const f = db().prepare(`SELECT ${COLUMNAS} FROM trabajos_impresion t WHERE t.id = ?`).get(id) as FilaTrabajo | undefined;
  if (!f) throw new ErrorDeNegocio("Ese ticket no existe", 404);
  return ticket(f);
}
