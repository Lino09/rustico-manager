// Despierta la cola sin importar el worker: las rutas sólo tocan este módulo.
// El worker vive en `globalThis` (lo arranca instrumentation.ts); si no está
// corriendo, la llamada no hace nada y el trabajo espera al siguiente ciclo.

import type { EstadoImpresora } from "../eventos-tipos";

type ColaGlobal = { despertar: () => void; estadoImpresora: () => EstadoImpresora; estadoImpresoraCaja?: () => EstadoImpresora | null };
const cola = () => (globalThis as { __colaImpresion?: ColaGlobal }).__colaImpresion;

export function despertarColaImpresion() {
  cola()?.despertar();
}

/** La de cocina (o la única). null si la cola no está corriendo en este proceso. */
export function estadoImpresora(): EstadoImpresora | null {
  return cola()?.estadoImpresora() ?? null;
}

/** La de caja, si hay una aparte (PRINTER_CAJA_URL); si no, null. */
export function estadoImpresoraCaja(): EstadoImpresora | null {
  return cola()?.estadoImpresoraCaja?.() ?? null;
}
