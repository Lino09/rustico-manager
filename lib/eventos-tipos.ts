// Tipos compartidos entre servidor y cliente (sin dependencias de servidor).
import type { Comanda } from "./comandas";

export type EstadoImpresion = "en-cola" | "impreso" | "reintentando" | "fallido";
export type Impresion = { estado: EstadoImpresion; error: string | null };
/** Salud de la impresora, global: si falla, todos los teléfonos lo saben. */
export type EstadoImpresora = {
  ok: boolean;
  error: string | null;
  /** false = no hay impresora (Admin → Impresoras o PRINTER_URL): los tickets no salen en papel, sólo en la pantalla de cocina. */
  configurada: boolean;
};

/** Un cambio de estado. El servidor le pone un número (`seq`) al publicarlo. */
export type Cambio =
  /** `impresora`: la de cocina (o la única). `impresoraCaja`: la de caja si hay una aparte, si no null. */
  | { tipo: "impresora"; impresora: EstadoImpresora; impresoraCaja?: EstadoImpresora | null }
  | { tipo: "comanda.creada"; comanda: Comanda }
  /**
   * Cambió una comanda ya enviada: lista en cocina, cancelación, reimpresión, se pasó a otra
   * cuenta. `silenciosa`: no es que cocina la haya terminado (no avisar "lista para servir").
   */
  | { tipo: "comanda.actualizada"; comanda: Comanda; silenciosa?: boolean }
  | { tipo: "impresion"; trabajoId: number; comandaId: number | null; impresion: Impresion }
  /** El admin cambió el menú o las mesas: los teléfonos recargan su catálogo. */
  | { tipo: "catalogo" }
  /** Se cobró, se anuló un pago o se cerró una cuenta: recargar cuentas. */
  | { tipo: "cuenta.actualizada"; cuentaId: number }
  /** Rondas que cocina no marcó y el sistema dio por servidas: salen de la pantalla de cocina. */
  | { tipo: "cocina.servidas"; comandaIds: number[] }
  /** Se abrió o cerró el turno de caja. */
  | { tipo: "turno" }
  /** Cambió algo de los empleados que Admin muestra (p. ej. alguien quedó bloqueado). */
  | { tipo: "empleados" }
  /** Se mandó un aviso desde /backstage, o alguien lo dio por enterado. */
  | { tipo: "avisos" };

/**
 * `seq` crece con cada cambio. Las respuestas de estado completo (p. ej.
 * GET /api/comandas) dicen hasta qué `seq` incluyen, para que el cliente
 * descarte lo viejo y aplique sólo lo que llegó después.
 */
export type EventoCambio = Cambio & { seq: number };

export type Evento =
  // al (re)conectar: recargar estado completo. `version`: la del servidor (si no es la de la pantalla, se actualizó).
  | { tipo: "hola"; impresora: EstadoImpresora | null; impresoraCaja?: EstadoImpresora | null; version?: string }
  | EventoCambio;
