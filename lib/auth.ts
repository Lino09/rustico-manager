import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { db } from "./db";

export type Rol = "mesero" | "cocina" | "caja" | "admin";
export type Empleado = { id: number; nombre: string; rol: Rol };

export const COOKIE_SESION = "comandas_sesion";
export const ROLES_QUE_TOMAN_PEDIDOS: Rol[] = ["mesero", "caja", "admin"];
const MAX_FALLOS = 5;
const BLOQUEO_MS = 5 * 60_000;
// Un turno para quien toma pedidos; la pantalla de cocina es un aparato fijo.
const DURACION_MS: Record<Rol, number> = {
  mesero: 16 * 3_600_000,
  caja: 16 * 3_600_000,
  admin: 16 * 3_600_000,
  cocina: 30 * 24 * 3_600_000,
};

export const PIN_VALIDO = /^\d{4,6}$/;

// Mismo formato que scripts/empleados.mjs: scrypt$sal$hash (base64url).
export function hashPin(pin: string): string {
  const sal = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pin, sal, 32);
  return `scrypt$${sal.toString("base64url")}$${hash.toString("base64url")}`;
}

function verificarPin(pin: string, guardado: string): boolean {
  const [alg, sal, hash] = guardado.split("$");
  if (alg !== "scrypt" || !sal || !hash) return false;
  const esperado = Buffer.from(hash, "base64url");
  const calculado = crypto.scryptSync(pin, Buffer.from(sal, "base64url"), esperado.length);
  return crypto.timingSafeEqual(esperado, calculado);
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const ahora = () => new Date().toISOString();

export class ErrorDeAcceso extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function listarEmpleados(): Empleado[] {
  return db().prepare(`SELECT id, nombre, rol FROM empleados WHERE activo = 1 ORDER BY nombre`).all() as Empleado[];
}

/** Comprueba el PIN de un empleado activo, contando intentos fallidos (5 → bloqueo de 5 min). */
function comprobarPin(empleadoId: number, pin: string): Empleado {
  const conexion = db();
  const fila = conexion
    .prepare(`SELECT id, nombre, rol, pin_hash, fallos, bloqueado_hasta FROM empleados WHERE id = ? AND activo = 1`)
    .get(empleadoId) as
    | (Empleado & { pin_hash: string; fallos: number; bloqueado_hasta: string | null })
    | undefined;
  if (!fila) throw new ErrorDeAcceso("Empleado no encontrado", 401);

  if (fila.bloqueado_hasta && fila.bloqueado_hasta > ahora()) {
    const min = Math.ceil((Date.parse(fila.bloqueado_hasta) - Date.now()) / 60_000);
    throw new ErrorDeAcceso(`Demasiados intentos. Espera ${min} min.`, 429);
  }

  if (!PIN_VALIDO.test(pin) || !verificarPin(pin, fila.pin_hash)) {
    const fallos = fila.fallos + 1;
    if (fallos >= MAX_FALLOS) {
      conexion
        .prepare(`UPDATE empleados SET fallos = 0, bloqueado_hasta = ? WHERE id = ?`)
        .run(new Date(Date.now() + BLOQUEO_MS).toISOString(), fila.id);
      throw new ErrorDeAcceso("Demasiados intentos. Espera 5 min.", 429);
    }
    conexion.prepare(`UPDATE empleados SET fallos = ? WHERE id = ?`).run(fallos, fila.id);
    throw new ErrorDeAcceso(`PIN incorrecto (${MAX_FALLOS - fallos} intento(s) más)`, 401);
  }
  conexion.prepare(`UPDATE empleados SET fallos = 0, bloqueado_hasta = NULL WHERE id = ?`).run(fila.id);
  return { id: fila.id, nombre: fila.nombre, rol: fila.rol };
}

/** Verifica el PIN y crea una sesión. */
export function iniciarSesion(empleadoId: number, pin: string): { token: string; empleado: Empleado; expira: Date } {
  const conexion = db();
  const empleado = comprobarPin(empleadoId, pin);

  const token = crypto.randomBytes(32).toString("base64url");
  const expira = new Date(Date.now() + DURACION_MS[empleado.rol]);
  conexion.transaction(() => {
    conexion.prepare(`DELETE FROM sesiones WHERE expira_en < ?`).run(ahora());
    conexion
      .prepare(`INSERT INTO sesiones (token_hash, empleado_id, expira_en) VALUES (?, ?, ?)`)
      .run(sha256(token), empleado.id, expira.toISOString());
  })();
  return { token, empleado, expira };
}

/** Roles que pueden autorizar cancelaciones (y cancelar sin pedir permiso). */
export const ROLES_SUPERVISOR: Rol[] = ["caja", "admin"];

/**
 * Un supervisor escribe su PIN en el teléfono de otro para autorizar algo.
 * Cuenta intentos fallidos igual que la entrada normal.
 */
export function autorizarSupervisor(empleadoId: number, pin: string): Empleado {
  const e = comprobarPin(empleadoId, pin);
  if (!ROLES_SUPERVISOR.includes(e.rol)) throw new ErrorDeAcceso(`${e.nombre} no puede autorizar esto`, 403);
  return e;
}

export function cerrarSesion(token: string) {
  db().prepare(`DELETE FROM sesiones WHERE token_hash = ?`).run(sha256(token));
}

function empleadoDeToken(token: string): Empleado | null {
  return (
    (db()
      .prepare(
        `SELECT e.id, e.nombre, e.rol FROM sesiones s JOIN empleados e ON e.id = s.empleado_id
         WHERE s.token_hash = ? AND s.expira_en > ? AND e.activo = 1`,
      )
      .get(sha256(token), ahora()) as Empleado | undefined) ?? null
  );
}

/** Empleado de la cookie de esta petición, o null. */
export async function sesionActual(): Promise<Empleado | null> {
  const token = (await cookies()).get(COOKIE_SESION)?.value;
  return token ? empleadoDeToken(token) : null;
}
