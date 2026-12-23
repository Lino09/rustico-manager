import "server-only";
import { db } from "./db";
import { diaDeNegocio } from "./fechas";
import { LISTAS_DE_FABRICA, MAX_MENSAJE_TICKET, mensajeDelDia, type ListasTicket } from "./temporadas";

export { MAX_MENSAJE_TICKET };

// Ajustes que el dueño cambia desde Admin. Se guardan como clave → texto en la tabla `ajustes`;
// una clave que no está usa su valor por defecto.

export type AjustesTicket = {
  /** Texto libre del dueño al pie de la cuenta ("Síguenos en Instagram…"). Vacío = nada. */
  mensaje: string;
  /** true = en fechas especiales sale su mensaje en vez del agradecimiento. */
  fechasEspeciales: boolean;
  /** Fechas con mensaje y frases al azar (si el dueño nunca las tocó, las de fábrica). */
  listas: ListasTicket;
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

function leerListas(): ListasTicket {
  const guardadas = leer("ticket.listas");
  if (guardadas == null) return LISTAS_DE_FABRICA;
  try {
    const l = JSON.parse(guardadas) as Partial<ListasTicket>;
    return { fechas: Array.isArray(l.fechas) ? l.fechas : [], frases: Array.isArray(l.frases) ? l.frases : [] };
  } catch {
    return LISTAS_DE_FABRICA;
  }
}

export function ajustesTicket(): AjustesTicket {
  return { mensaje: leer("ticket.mensaje") ?? "", fechasEspeciales: leer("ticket.fechas_especiales") !== "0", listas: leerListas() };
}

export function guardarAjustesTicket(a: Omit<AjustesTicket, "listas">) {
  escribir("ticket.mensaje", a.mensaje.trim());
  escribir("ticket.fechas_especiales", a.fechasEspeciales ? "1" : "0");
}

/** Guarda las dos listas completas: lo que no venga, se borró. Sin repetidas; las fechas, por orden del año. */
export function guardarListas(l: ListasTicket) {
  const fechas = l.fechas
    .map((f) => ({ mes: f.mes, dia: f.dia, dias: f.dias, mensaje: f.mensaje.trim() }))
    .sort((a, b) => a.mes - b.mes || Math.abs(a.dia) - Math.abs(b.dia));
  const frases = [...new Set(l.frases.map((f) => f.trim()).filter(Boolean))];
  escribir("ticket.listas", JSON.stringify({ fechas, frases }));
}

/** Impresoras puestas en Admin (tcp://ip:puerto). null = nunca se guardó: manda .env.production. caja "" = no hay aparte. */
export function impresorasGuardadas(): { cocina: string | null; caja: string | null } {
  return { cocina: leer("impresora.cocina"), caja: leer("impresora.caja") };
}

export function guardarImpresoras(i: { cocina: string; caja: string }) {
  escribir("impresora.cocina", i.cocina);
  escribir("impresora.caja", i.caja);
}

/** Lo que va al pie de la cuenta: el mensaje del día y, si hay, el del dueño. */
export function mensajesDelTicket(restaurante: string, cuentaId: number, instante = Date.now()): string[] {
  const a = ajustesTicket();
  const mensajes = [mensajeDelDia(diaDeNegocio(instante), restaurante, a.listas, a.fechasEspeciales, cuentaId)];
  if (a.mensaje) mensajes.push(a.mensaje);
  return mensajes;
}
