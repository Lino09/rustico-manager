import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { db } from "./db";
import { publicar } from "./eventos";

export type Rol = "mesero" | "cocina" | "caja" | "admin";
export type Empleado = { id: number; nombre: string; rol: Rol };

export const COOKIE_SESION = "comandas_sesion";
/**
 * Por https la sesión va en otra cookie (Secure). http://IP:3000 y https://IP son la misma IP para
 * las cookies: si se llamaran igual, en un aparato que ya entró por https Chrome no dejaría que
 * http guarde la suya, y por http el PIN "no entraría" nunca.
 */
export const COOKIE_SESION_HTTPS = "comandas_sesion_https";
export const nombreCookieSesion = (https: boolean) => (https ? COOKIE_SESION_HTTPS : COOKIE_SESION);
export const ROLES_QUE_TOMAN_PEDIDOS: Rol[] = ["mesero", "caja", "admin"];
const MAX_FALLOS = 5;
// Bloqueo sin fecha de fin: sólo lo quita un administrador (Admin → Empleados) o, si se
// bloquearon todos los administradores, `npm run empleados -- desbloquear` en la máquina del local.
// Se guarda como una fecha muy lejana para que una versión anterior también lo respete.
export const BLOQUEO_INDEFINIDO = "9999-12-31T23:59:59.999Z";
// Un turno para quien toma pedidos; la pantalla de cocina es un aparato fijo.
const DURACION_MS: Record<Rol, number> = {
  mesero: 16 * 3_600_000,
  caja: 16 * 3_600_000,
  admin: 16 * 3_600_000,
  cocina: 30 * 24 * 3_600_000,
};

/** PIN nuevo o cambiado: 6 dígitos (un millón de combinaciones; con 4 eran diez mil). */
export const PIN_VALIDO = /^\d{6}$/;
/** Al entrar se aceptan también los PIN de 4 y 5 dígitos que se dieron antes de pedir 6. */
const PIN_ACEPTADO = /^\d{4,6}$/;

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

const MENSAJE_BLOQUEO = "Cuenta bloqueada por demasiados PIN equivocados. Pide a un administrador que la desbloquee.";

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

/**
 * Comprueba el PIN de un empleado activo. A los 5 errores seguidos la cuenta queda bloqueada
 * hasta que un administrador la desbloquee. Las sesiones que ya tenía abiertas siguen valiendo:
 * así nadie puede sacar al personal en pleno servicio con sólo equivocarse a propósito.
 */
function comprobarPin(empleadoId: number, pin: string): Empleado {
  const conexion = db();
  const fila = conexion
    .prepare(`SELECT id, nombre, rol, pin_hash, fallos, bloqueado_hasta FROM empleados WHERE id = ? AND activo = 1`)
    .get(empleadoId) as
    | (Empleado & { pin_hash: string; fallos: number; bloqueado_hasta: string | null })
    | undefined;
  if (!fila) throw new ErrorDeAcceso("Empleado no encontrado", 401);

  if (fila.bloqueado_hasta && fila.bloqueado_hasta > ahora()) throw new ErrorDeAcceso(MENSAJE_BLOQUEO, 429);

  if (!PIN_ACEPTADO.test(pin) || !verificarPin(pin, fila.pin_hash)) {
    const fallos = fila.fallos + 1;
    if (fallos >= MAX_FALLOS) {
      conexion.prepare(`UPDATE empleados SET fallos = 0, bloqueado_hasta = ? WHERE id = ?`).run(BLOQUEO_INDEFINIDO, fila.id);
      console.warn(`[acceso] ${fila.nombre} quedó bloqueado por ${MAX_FALLOS} PIN equivocados seguidos`);
      publicar({ tipo: "empleados" }); // Admin lo ve al momento
      throw new ErrorDeAcceso(MENSAJE_BLOQUEO, 429);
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

/** Empleado dueño de esta sesión, si sigue vigente (no venció, no salió, no lo dieron de baja). */
export function empleadoDeToken(token: string): Empleado | null {
  return (
    (db()
      .prepare(
        `SELECT e.id, e.nombre, e.rol FROM sesiones s JOIN empleados e ON e.id = s.empleado_id
         WHERE s.token_hash = ? AND s.expira_en > ? AND e.activo = 1`,
      )
      .get(sha256(token), ahora()) as Empleado | undefined) ?? null
  );
}

/** El token de sesión de esta petición. Por https llegan las dos cookies (si el aparato también entró por http): manda la de https. */
export async function tokenDeSesion(): Promise<string | undefined> {
  const almacen = await cookies();
  return almacen.get(COOKIE_SESION_HTTPS)?.value ?? almacen.get(COOKIE_SESION)?.value;
}

/** Empleado de la cookie de esta petición, o null. */
export async function sesionActual(): Promise<Empleado | null> {
  const token = await tokenDeSesion();
  return token ? empleadoDeToken(token) : null;
}
