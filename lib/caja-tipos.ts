// Tipos del cobro y el corte, compartidos entre servidor, plantillas de impresión y pantallas.

export const METODOS_PAGO = ["efectivo", "tarjeta", "transferencia"] as const;
export type MetodoPago = (typeof METODOS_PAGO)[number];
export const NOMBRE_METODO: Record<MetodoPago, string> = {
  efectivo: "Efectivo",
  tarjeta: "Tarjeta",
  transferencia: "Transferencia",
};

export type Pago = {
  id: number;
  cuentaId: number;
  metodo: MetodoPago;
  /** Lo que se abona a la cuenta (sin propina). */
  montoCentavos: number;
  propinaCentavos: number;
  /** Efectivo: con cuánto pagó el cliente. null en tarjeta/transferencia. */
  recibidoCentavos: number | null;
  empleado: string;
  creadoEn: string;
};

export type Turno = {
  id: number;
  abiertoEn: string;
  abiertoPor: string;
  fondoCentavos: number;
  cerradoEn: string | null;
  cerradoPor: string | null;
  efectivoContadoCentavos: number | null;
  notas: string | null;
};

export type ResumenTurno = {
  turno: Turno;
  /** Siempre los tres métodos, aunque estén en cero. */
  porMetodo: { metodo: MetodoPago; pagos: number; montoCentavos: number; propinaCentavos: number }[];
  ventasCentavos: number;
  /** Fondo común de todo el turno: se paga del cajón al cerrar, sea cual sea el método. */
  propinasCentavos: number;
  cuentasCobradas: number;
  /**
   * Lo que debe quedar en el cajón después de pagar las propinas:
   * fondo + ventas en efectivo + propinas en efectivo − todas las propinas.
   */
  efectivoEsperadoCentavos: number;
  /** Contado − esperado (negativo = falta). null mientras no se cuenta. */
  diferenciaCentavos: number | null;
  cancelaciones: { cantidad: number; montoCentavos: number };
  anulados: { cantidad: number; montoCentavos: number };
  /**
   * Cuentas abiertas al momento del resumen. null en un turno ya cerrado consultado
   * después (no se guarda cuáles quedaban al cerrar; el ticket original sí lo dice).
   */
  abiertas: { cuentas: number; pendienteCentavos: number } | null;
};
