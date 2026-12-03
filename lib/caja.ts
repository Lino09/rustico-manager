import "server-only";
import { z } from "zod";
import { db } from "./db";
import type { Empleado } from "./auth";
import { ErrorDeNegocio } from "./comandas";
import { imprimirCuenta, listarCuentasAbiertas, listarCuentasCobradas, NOMBRE_RESTAURANTE, saldoDeCuenta, type Cuenta } from "./cuentas";
import { publicar } from "./eventos";
import { despertarColaImpresion } from "./impresion/senal";
import { respaldar } from "./db/respaldo.mjs";
import type { ContenidoCorte } from "./impresion/plantillas";
import { METODOS_PAGO, type ResumenTurno, type Turno } from "./caja-tipos";

const ahora = () => new Date().toISOString();
const pesos = (c: number) => (c / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

// ---------- Acciones ----------

const id = z.number().int().positive();
const centavos = z.number().int().min(0).max(100_000_000);

export const AccionCajaSchema = z.discriminatedUnion("accion", [
  /** Empieza el turno con el efectivo que hay en el cajón (fondo para dar cambio). */
  z.object({ accion: z.literal("turno.abrir"), fondoCentavos: centavos }),
  /** Corte: se cuenta el efectivo, se cierra el turno y se imprime el resumen. */
  z.object({
    accion: z.literal("turno.cerrar"),
    efectivoContadoCentavos: centavos,
    notas: z.string().trim().max(500).optional(),
  }),
  z.object({
    accion: z.literal("pago.registrar"),
    envioId: z.uuid(),
    cuentaId: id,
    metodo: z.enum(METODOS_PAGO),
    montoCentavos: centavos.min(1, "El monto debe ser mayor a cero"),
    propinaCentavos: centavos.default(0),
    /** Efectivo: con cuánto pagó (para calcular el cambio). */
    recibidoCentavos: centavos.optional(),
  }),
  z.object({ accion: z.literal("pago.anular"), pagoId: id, motivo: z.string().trim().min(3, "Escribe el motivo").max(200) }),
  /** Cerrar sin cobrar: sólo si no falta nada (p. ej. se canceló todo). */
  z.object({ accion: z.literal("cuenta.cerrar"), cuentaId: id }),
  z.object({ accion: z.literal("cuenta.imprimir"), cuentaId: id }),
  z.object({ accion: z.literal("corte.reimprimir"), turnoId: id }),
]);
export type AccionCaja = z.infer<typeof AccionCajaSchema>;
/** Lo que manda la pantalla (la propina puede faltar). */
export type AccionCajaEntrada = z.input<typeof AccionCajaSchema>;

export type ResultadoPago = {
  pagoId: number;
  cuentaId: number;
  cambioCentavos: number;
  /** Lo que falta de la cuenta después de este pago. */
  pendienteCentavos: number;
  cuentaCerrada: boolean;
};

// ---------- Turnos ----------

const SELECT_TURNO = `
  SELECT t.id, t.abierto_en AS abiertoEn, a.nombre AS abiertoPor, t.fondo_centavos AS fondoCentavos,
         t.cerrado_en AS cerradoEn, c.nombre AS cerradoPor, t.efectivo_contado_centavos AS efectivoContadoCentavos, t.notas
  FROM turnos t JOIN empleados a ON a.id = t.abierto_por LEFT JOIN empleados c ON c.id = t.cerrado_por`;

export function turnoAbierto(): Turno | undefined {
  return db().prepare(`${SELECT_TURNO} WHERE t.cerrado_en IS NULL`).get() as Turno | undefined;
}

function turnoPorId(turnoId: number): Turno | undefined {
  return db().prepare(`${SELECT_TURNO} WHERE t.id = ?`).get(turnoId) as Turno | undefined;
}

/** `conAbiertas`: incluir las cuentas abiertas de este momento (turno en curso o justo al cerrarlo). */
export function resumenTurno(turnoId: number, conAbiertas = true): ResumenTurno {
  const conexion = db();
  const turno = turnoPorId(turnoId);
  if (!turno) throw new ErrorDeNegocio("Ese turno no existe", 404);

  const filas = conexion
    .prepare(
      `SELECT metodo, count(*) AS pagos, sum(monto_centavos) AS montoCentavos, sum(propina_centavos) AS propinaCentavos
       FROM pagos WHERE turno_id = ? AND anulado = 0 GROUP BY metodo`,
    )
    .all(turnoId) as ResumenTurno["porMetodo"];
  const porMetodo = METODOS_PAGO.map((metodo) => filas.find((f) => f.metodo === metodo) ?? { metodo, pagos: 0, montoCentavos: 0, propinaCentavos: 0 });
  const efectivo = porMetodo.find((m) => m.metodo === "efectivo")!;

  const { cuentasCobradas } = conexion
    .prepare(`SELECT count(DISTINCT cuenta_id) AS cuentasCobradas FROM pagos WHERE turno_id = ? AND anulado = 0`)
    .get(turnoId) as { cuentasCobradas: number };
  const anulados = conexion
    .prepare(`SELECT count(*) AS cantidad, coalesce(sum(monto_centavos), 0) AS montoCentavos FROM pagos WHERE turno_id = ? AND anulado = 1`)
    .get(turnoId) as ResumenTurno["anulados"];
  // Las cancelaciones no son de un turno: se cuentan las que pasaron mientras estuvo abierto.
  const cancelaciones = conexion
    .prepare(
      `SELECT count(*) AS cantidad, coalesce(sum(monto_centavos), 0) AS montoCentavos FROM cancelaciones
       WHERE creada_en >= ? AND (? IS NULL OR creada_en <= ?)`,
    )
    .get(turno.abiertoEn, turno.cerradoEn, turno.cerradoEn) as ResumenTurno["cancelaciones"];

  const abiertasLista = conAbiertas ? listarCuentasAbiertas() : null;
  const ventasCentavos = porMetodo.reduce((s, m) => s + m.montoCentavos, 0);
  const propinasCentavos = porMetodo.reduce((s, m) => s + m.propinaCentavos, 0);
  // Las propinas son fondo común y se pagan en efectivo del cajón, también las de tarjeta.
  const efectivoEsperadoCentavos = turno.fondoCentavos + efectivo.montoCentavos + efectivo.propinaCentavos - propinasCentavos;
  return {
    turno,
    porMetodo,
    ventasCentavos,
    propinasCentavos,
    cuentasCobradas,
    efectivoEsperadoCentavos,
    diferenciaCentavos: turno.efectivoContadoCentavos == null ? null : turno.efectivoContadoCentavos - efectivoEsperadoCentavos,
    cancelaciones,
    anulados,
    abiertas: abiertasLista && {
      cuentas: abiertasLista.length,
      pendienteCentavos: abiertasLista.reduce((s, c) => s + c.totalCentavos - c.pagadoCentavos, 0),
    },
  };
}

// ---------- Estado completo de la pantalla de caja ----------

export type EstadoCaja = {
  turno: Turno | null;
  resumen: ResumenTurno | null;
  cuentas: Cuenta[];
  /** Cerradas con pagos de este turno: se pueden revisar, reimprimir o corregir (anular un pago la reabre). */
  cobradas: Cuenta[];
  /** El último corte hecho, para consultarlo o reimprimirlo. */
  ultimoCorte: ResumenTurno | null;
};

export function estadoCaja(): EstadoCaja {
  const turno = turnoAbierto() ?? null;
  const ultimo = db().prepare(`SELECT id FROM turnos WHERE cerrado_en IS NOT NULL ORDER BY cerrado_en DESC LIMIT 1`).get() as
    | { id: number }
    | undefined;
  return {
    turno,
    resumen: turno ? resumenTurno(turno.id) : null,
    cuentas: listarCuentasAbiertas(),
    cobradas: turno ? listarCuentasCobradas(turno.id) : [],
    ultimoCorte: ultimo ? resumenTurno(ultimo.id, false) : null,
  };
}

// ---------- Ejecutar ----------

/** Devuelve datos extra según la acción (p. ej. el cambio de un pago). Quién puede, lo revisa la ruta. */
export function ejecutarAccionCaja(a: AccionCaja, yo: Empleado): Record<string, unknown> {
  const conexion = db();
  switch (a.accion) {
    case "turno.abrir": {
      conexion
        .transaction(() => {
          if (turnoAbierto()) throw new ErrorDeNegocio("Ya hay un turno abierto", 409);
          conexion.prepare(`INSERT INTO turnos (abierto_por, fondo_centavos) VALUES (?, ?)`).run(yo.id, a.fondoCentavos);
        })
        .immediate();
      publicar({ tipo: "turno" });
      return {};
    }

    case "turno.cerrar": {
      const turnoId = conexion
        .transaction(() => {
          const t = turnoAbierto();
          if (!t) throw new ErrorDeNegocio("No hay turno abierto", 409);
          conexion
            .prepare(`UPDATE turnos SET cerrado_en = ?, cerrado_por = ?, efectivo_contado_centavos = ?, notas = ? WHERE id = ?`)
            .run(ahora(), yo.id, a.efectivoContadoCentavos, a.notas || null, t.id);
          encolarCorte(t.id);
          return t.id;
        })
        .immediate();
      despertarColaImpresion();
      publicar({ tipo: "turno" });
      // El día quedó cerrado: buen momento para un respaldo (en segundo plano; no frena el corte).
      respaldar({ conexion, motivo: "corte" })
        .then((r) => {
          if (!r.hecho) return;
          console.log(`[respaldo] después del corte: ${r.ruta}`);
          if (r.errorCopia) console.warn(`[respaldo] no se pudo dejar la copia: ${r.errorCopia}`);
        })
        .catch((e) => console.error("[respaldo] falló el respaldo del corte", e));
      return { corte: resumenTurno(turnoId) };
    }

    case "corte.reimprimir": {
      const t = turnoPorId(a.turnoId);
      if (!t) throw new ErrorDeNegocio("Ese turno no existe", 404);
      if (!t.cerradoEn) throw new ErrorDeNegocio("Ese turno sigue abierto; el corte se imprime al cerrarlo");
      encolarCorte(t.id, false);
      despertarColaImpresion();
      return {};
    }

    case "pago.registrar": {
      const r = conexion.transaction(() => registrarPago(a, yo)).immediate();
      publicar({ tipo: "cuenta.actualizada", cuentaId: r.cuentaId });
      return { pago: r };
    }

    case "pago.anular": {
      const cuentaId = conexion.transaction(() => anularPago(a, yo)).immediate();
      publicar({ tipo: "cuenta.actualizada", cuentaId });
      return {};
    }

    case "cuenta.cerrar": {
      conexion
        .transaction(() => {
          const c = conexion.prepare(`SELECT estado FROM cuentas WHERE id = ?`).get(a.cuentaId) as { estado: string } | undefined;
          if (!c) throw new ErrorDeNegocio("Esa cuenta no existe", 404);
          if (c.estado !== "abierta") throw new ErrorDeNegocio("Esa cuenta ya estaba cerrada", 409);
          const s = saldoDeCuenta(a.cuentaId);
          const falta = s.totalCentavos - s.pagadoCentavos;
          if (falta > 0) throw new ErrorDeNegocio(`Todavía falta cobrar ${pesos(falta)}`);
          conexion
            .prepare(`UPDATE cuentas SET estado = ?, cerrada_en = ?, cerrada_por = ? WHERE id = ?`)
            .run(s.totalCentavos === 0 && s.pagadoCentavos === 0 ? "cancelada" : "cerrada", ahora(), yo.id, a.cuentaId);
        })
        .immediate();
      publicar({ tipo: "cuenta.actualizada", cuentaId: a.cuentaId });
      return {};
    }

    case "cuenta.imprimir":
      imprimirCuenta(a.cuentaId);
      return {};
  }
}

function registrarPago(a: Extract<AccionCaja, { accion: "pago.registrar" }>, yo: Empleado): ResultadoPago {
  const conexion = db();
  // Reintento del mismo cobro (se cortó la red): se devuelve lo que ya se hizo.
  const previo = conexion
    .prepare(
      `SELECT p.id, p.cuenta_id AS cuentaId, p.monto_centavos AS monto, p.propina_centavos AS propina, p.recibido_centavos AS recibido,
              cu.estado
       FROM pagos p JOIN cuentas cu ON cu.id = p.cuenta_id WHERE p.envio_id = ?`,
    )
    .get(a.envioId) as { id: number; cuentaId: number; monto: number; propina: number; recibido: number | null; estado: string } | undefined;
  if (previo) {
    const s = saldoDeCuenta(previo.cuentaId);
    return {
      pagoId: previo.id,
      cuentaId: previo.cuentaId,
      cambioCentavos: previo.recibido == null ? 0 : previo.recibido - previo.monto - previo.propina,
      pendienteCentavos: s.totalCentavos - s.pagadoCentavos,
      cuentaCerrada: previo.estado !== "abierta",
    };
  }

  const turno = turnoAbierto();
  if (!turno) throw new ErrorDeNegocio("Primero abre el turno de caja", 409, { sinTurno: true });
  const cuenta = conexion.prepare(`SELECT estado FROM cuentas WHERE id = ?`).get(a.cuentaId) as { estado: string } | undefined;
  if (!cuenta) throw new ErrorDeNegocio("Esa cuenta no existe", 404);
  if (cuenta.estado !== "abierta") throw new ErrorDeNegocio("Esa cuenta ya está cerrada", 409);

  const s = saldoDeCuenta(a.cuentaId);
  const falta = s.totalCentavos - s.pagadoCentavos;
  if (falta <= 0) throw new ErrorDeNegocio("No falta nada por cobrar en esta cuenta", 409);
  if (a.montoCentavos > falta) {
    // La cuenta pudo cambiar (cancelación, pago en otra caja) mientras se cobraba.
    throw new ErrorDeNegocio(`Sólo faltan ${pesos(falta)} de esta cuenta`, 409, { pendienteCentavos: falta });
  }

  let recibido: number | null = null;
  if (a.metodo === "efectivo") {
    const aPagar = a.montoCentavos + a.propinaCentavos;
    recibido = a.recibidoCentavos ?? aPagar;
    if (recibido < aPagar) throw new ErrorDeNegocio(`No alcanza: son ${pesos(aPagar)} y recibiste ${pesos(recibido)}`);
  }

  const { lastInsertRowid } = conexion
    .prepare(
      `INSERT INTO pagos (envio_id, cuenta_id, turno_id, metodo, monto_centavos, propina_centavos, recibido_centavos, empleado_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(a.envioId, a.cuentaId, turno.id, a.metodo, a.montoCentavos, a.propinaCentavos, recibido, yo.id);

  const pendiente = falta - a.montoCentavos;
  if (pendiente === 0) {
    conexion.prepare(`UPDATE cuentas SET estado = 'cerrada', cerrada_en = ?, cerrada_por = ? WHERE id = ?`).run(ahora(), yo.id, a.cuentaId);
  }
  return {
    pagoId: Number(lastInsertRowid),
    cuentaId: a.cuentaId,
    cambioCentavos: recibido == null ? 0 : recibido - a.montoCentavos - a.propinaCentavos,
    pendienteCentavos: pendiente,
    cuentaCerrada: pendiente === 0,
  };
}

/** Devuelve la cuenta afectada. Si estaba cerrada, se vuelve a abrir. */
function anularPago(a: Extract<AccionCaja, { accion: "pago.anular" }>, yo: Empleado): number {
  const conexion = db();
  const p = conexion.prepare(`SELECT cuenta_id AS cuentaId, turno_id AS turnoId, anulado FROM pagos WHERE id = ?`).get(a.pagoId) as
    | { cuentaId: number; turnoId: number; anulado: number }
    | undefined;
  if (!p) throw new ErrorDeNegocio("Ese pago no existe", 404);
  if (p.anulado) return p.cuentaId; // ya estaba (doble toque)
  if (p.turnoId !== turnoAbierto()?.id) {
    throw new ErrorDeNegocio("Ese pago es de un turno que ya tuvo corte; no se puede anular", 409);
  }
  conexion.prepare(`UPDATE pagos SET anulado = 1, anulado_por = ?, anulado_motivo = ? WHERE id = ?`).run(yo.id, a.motivo, a.pagoId);
  conexion
    .prepare(`UPDATE cuentas SET estado = 'abierta', cerrada_en = NULL, cerrada_por = NULL WHERE id = ? AND estado = 'cerrada'`)
    .run(p.cuentaId);
  return p.cuentaId;
}

function encolarCorte(turnoId: number, conAbiertas = true) {
  const contenido: ContenidoCorte = { restaurante: NOMBRE_RESTAURANTE, impresoEn: ahora(), ...resumenTurno(turnoId, conAbiertas) };
  db().prepare(`INSERT INTO trabajos_impresion (tipo, comanda_id, contenido) VALUES ('corte', NULL, ?)`).run(JSON.stringify(contenido));
}
