// Tipos compartidos entre servidor y cliente (sin dependencias de servidor).
import type { Comanda } from "./comandas";

export type EstadoImpresion = "en-cola" | "impreso" | "reintentando" | "fallido";
export type Impresion = { estado: EstadoImpresion; error: string | null };
/** Salud de la impresora, global: si falla, todos los teléfonos lo saben. */
export type EstadoImpresora = { ok: boolean; error: string | null };

/** Un cambio de estado. El servidor le pone un número (`seq`) al publicarlo. */
export type Cambio =
  | { tipo: "impresora"; impresora: EstadoImpresora }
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
  /** Se abrió o cerró el turno de caja. */
  | { tipo: "turno" };

/**
 * `seq` crece con cada cambio. Las respuestas de estado completo (p. ej.
 * GET /api/comandas) dicen hasta qué `seq` incluyen, para que el cliente
 * descarte lo viejo y aplique sólo lo que llegó después.
 */
export type EventoCambio = Cambio & { seq: number };

export type Evento =
  | { tipo: "hola"; impresora: EstadoImpresora | null } // al (re)conectar: recargar estado completo
  | EventoCambio;
