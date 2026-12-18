import "server-only";
import { db } from "./db";
import { diaDeNegocio } from "./fechas";
import { MAX_MENSAJE_TICKET, mensajeDelDia } from "./temporadas";

export { MAX_MENSAJE_TICKET };

// Ajustes que el dueño cambia desde Admin. Se guardan como clave → texto en la tabla `ajustes`;
// una clave que no está usa su valor por defecto.

export type AjustesTicket = {
  /** Texto libre del dueño al pie de la cuenta ("Síguenos en Instagram…"). Vacío = nada. */
  mensaje: string;
  /** true = en fechas especiales sale su mensaje en vez del agradecimiento. */
  fechasEspeciales: boolean;
};

function leer(clave: string): string | null {
  const fila = db().prepare(`SELECT valor FROM ajustes WHERE clave = ?`).get(clave) as { valor: string } | undefined;
  return fila?.valor ?? null;
}

function escribir(clave: string, valor: string) {
  db()
    .prepare(
      `INSERT INTO ajustes (clave, valor) VALUES (?, ?)
       ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    )
    .run(clave, valor);
}

export function ajustesTicket(): AjustesTicket {
  return { mensaje: leer("ticket.mensaje") ?? "", fechasEspeciales: leer("ticket.fechas_especiales") !== "0" };
}

export function guardarAjustesTicket(a: AjustesTicket) {
  escribir("ticket.mensaje", a.mensaje.trim());
  escribir("ticket.fechas_especiales", a.fechasEspeciales ? "1" : "0");
}

/** Lo que va al pie de la cuenta: el mensaje del día y, si hay, el del dueño. */
export function mensajesDelTicket(restaurante: string, cuentaId: number, instante = Date.now()): string[] {
  const a = ajustesTicket();
  const mensajes = [mensajeDelDia(diaDeNegocio(instante), restaurante, a.fechasEspeciales, cuentaId)];
  if (a.mensaje) mensajes.push(a.mensaje);
  return mensajes;
}
