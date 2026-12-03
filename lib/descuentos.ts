import "server-only";
import { z } from "zod";
import { db } from "./db";
import { autorizarSupervisor, ROLES_SUPERVISOR, type Empleado } from "./auth";
import { ErrorDeNegocio } from "./errores";
import { saldoDeCuenta } from "./cuentas";
import { publicar } from "./eventos";
import { TIPOS_DESCUENTO } from "./descuentos-calculo";

const pesos = (c: number) => (c / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
const id = z.number().int().positive();

/** Campos de "dar un descuento" (caja y mesero; el mesero además manda quién autoriza). */
export const CamposDescuento = {
  envioId: z.uuid(),
  cuentaId: id,
  tipo: z.enum(TIPOS_DESCUENTO),
  porcentaje: z.number().int().min(1, "El porcentaje va de 1 a 100").max(100, "El porcentaje va de 1 a 100").optional(),
  montoCentavos: z.number().int().min(1, "El descuento debe ser mayor a cero").max(100_000_000).optional(),
  lineaId: id.optional(),
  cantidad: z.number().int().min(1).max(50).optional(),
  motivo: z.string().trim().min(3, "Escribe el motivo").max(200),
};
export const AutorizaSchema = z.object({ empleadoId: id, pin: z.string().max(12) });

export const DescuentoSchema = z.object({ ...CamposDescuento, autoriza: AutorizaSchema.optional() });
export type DarDescuento = z.infer<typeof DescuentoSchema>;

/**
 * Da un descuento a una cuenta abierta. Caja y admin lo dan directo; un mesero necesita el
 * PIN de uno de ellos. Publica el cambio. Un reintento con el mismo envioId no lo duplica.
 */
export function darDescuento(a: DarDescuento, yo: Empleado) {
  // La autorización va fuera de la transacción (igual que al cancelar): un error después no
  // debe deshacer el conteo de PIN fallidos.
  let autorizo: Empleado = yo;
  if (!ROLES_SUPERVISOR.includes(yo.rol)) {
    if (!a.autoriza) throw new ErrorDeNegocio("Para dar un descuento hace falta que autorice caja o un administrador", 403, { pideAutorizacion: true });
    autorizo = autorizarSupervisor(a.autoriza.empleadoId, a.autoriza.pin);
  }
  db()
    .transaction(() => insertar(a, yo, autorizo))
    .immediate();
  publicar({ tipo: "cuenta.actualizada", cuentaId: a.cuentaId });
}

function insertar(a: DarDescuento, yo: Empleado, autorizo: Empleado) {
  const conexion = db();
  if (conexion.prepare(`SELECT 1 FROM descuentos WHERE envio_id = ?`).get(a.envioId)) return; // reintento

  const cuenta = conexion.prepare(`SELECT estado FROM cuentas WHERE id = ?`).get(a.cuentaId) as { estado: string } | undefined;
  if (!cuenta) throw new ErrorDeNegocio("Esa cuenta no existe", 404);
  if (cuenta.estado !== "abierta") throw new ErrorDeNegocio("Esa cuenta ya está cerrada. Para cambiarla, caja tiene que anular el pago primero.", 409);
  const antes = saldoDeCuenta(a.cuentaId);
  if (antes.pendienteCentavos <= 0) throw new ErrorDeNegocio("No falta nada por pagar en esta cuenta", 409);

  let porcentaje: number | null = null;
  let monto: number | null = null;
  let lineaId: number | null = null;
  let cantidad: number | null = null;
  if (a.tipo === "porcentaje") {
    if (a.porcentaje == null) throw new ErrorDeNegocio("Falta el porcentaje");
    const ya = conexion.prepare(`SELECT porcentaje FROM descuentos WHERE cuenta_id = ? AND tipo = 'porcentaje' AND quitado = 0`).get(a.cuentaId) as
      | { porcentaje: number }
      | undefined;
    if (ya) throw new ErrorDeNegocio(`Esta cuenta ya tiene ${ya.porcentaje} % de descuento; quítalo primero para dar otro`, 409);
    porcentaje = a.porcentaje;
  } else if (a.tipo === "monto") {
    if (a.montoCentavos == null) throw new ErrorDeNegocio("Falta cuánto descontar");
    if (a.montoCentavos > antes.pendienteCentavos) throw new ErrorDeNegocio(`Sólo faltan ${pesos(antes.pendienteCentavos)} de esta cuenta`, 409);
    monto = a.montoCentavos;
  } else {
    if (a.lineaId == null) throw new ErrorDeNegocio("Elige el platillo de cortesía");
    const l = conexion
      .prepare(
        `SELECT l.nombre_producto AS nombre, l.cantidad - l.cancelada AS quedan, c.estado
         FROM comanda_lineas l JOIN comandas c ON c.id = l.comanda_id WHERE l.id = ? AND c.cuenta_id = ?`,
      )
      .get(a.lineaId, a.cuentaId) as { nombre: string; quedan: number; estado: string } | undefined;
    if (!l || l.estado === "cancelada") throw new ErrorDeNegocio("Ese platillo no es de esta cuenta", 404);
    const { yaGratis } = conexion
      .prepare(`SELECT coalesce(sum(cantidad), 0) AS yaGratis FROM descuentos WHERE linea_id = ? AND quitado = 0`)
      .get(a.lineaId) as { yaGratis: number };
    const libres = l.quedan - yaGratis;
    cantidad = a.cantidad ?? 1;
    if (libres <= 0) throw new ErrorDeNegocio(`${l.nombre} ya es cortesía`, 409);
    if (cantidad > libres) throw new ErrorDeNegocio(`Sólo quedan ${libres} de ${l.nombre} sin cortesía`, 409);
    lineaId = a.lineaId;
  }

  conexion
    .prepare(
      `INSERT INTO descuentos (envio_id, cuenta_id, tipo, porcentaje, monto_centavos, linea_id, cantidad, motivo, empleado_id, autorizo_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(a.envioId, a.cuentaId, a.tipo, porcentaje, monto, lineaId, cantidad, a.motivo, yo.id, autorizo.id);

  // Si ya pagaron una parte, el descuento no puede dejar la cuenta pagada de más.
  const despues = saldoDeCuenta(a.cuentaId);
  if (despues.pendienteCentavos < 0) {
    throw new ErrorDeNegocio(
      `Ya pagaron ${pesos(despues.pagadoCentavos)} y con el descuento la cuenta quedaría en ${pesos(despues.aPagarCentavos)}. Anula un pago primero.`,
      409,
    );
  }
}

/** Quita un descuento (se dio por error). Sólo caja o admin; la cuenta tiene que seguir abierta. */
export function quitarDescuento(descuentoId: number, yo: Empleado) {
  if (!ROLES_SUPERVISOR.includes(yo.rol)) throw new ErrorDeNegocio("Sólo caja o un administrador pueden quitar un descuento", 403);
  const conexion = db();
  const cuentaId = conexion
    .transaction(() => {
      const d = conexion
        .prepare(`SELECT d.cuenta_id AS cuentaId, d.quitado, cu.estado FROM descuentos d JOIN cuentas cu ON cu.id = d.cuenta_id WHERE d.id = ?`)
        .get(descuentoId) as { cuentaId: number; quitado: number; estado: string } | undefined;
      if (!d) throw new ErrorDeNegocio("Ese descuento no existe", 404);
      if (d.quitado) return d.cuentaId;
      if (d.estado !== "abierta") throw new ErrorDeNegocio("Esa cuenta ya está cerrada. Para cambiarla, anula el pago primero.", 409);
      conexion
        .prepare(`UPDATE descuentos SET quitado = 1, quitado_por = ?, quitado_en = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
        .run(yo.id, descuentoId);
      return d.cuentaId;
    })
    .immediate();
  publicar({ tipo: "cuenta.actualizada", cuentaId });
}
