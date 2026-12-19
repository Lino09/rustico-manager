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

/** Efectivo que se sacó o metió al cajón a medio turno. */
export type MovimientoCaja = {
  id: number;
  tipo: "entrada" | "salida";
  montoCentavos: number;
  motivo: string;
  empleado: string;
  creadoEn: string;
  /** Viene de una compra de inventario pagada con dinero del cajón. */
  deCompra: boolean;
};

/** Motivos que se ofrecen con un toque al sacar o meter dinero. */
export const MOTIVOS_MOVIMIENTO: Record<MovimientoCaja["tipo"], string[]> = {
  salida: ["Pago a proveedor", "Gas", "Hielo", "Adelanto de sueldo", "Retiro del dueño"],
  entrada: ["Más cambio", "Devolución de un adelanto"],
};

/** Qué turno es; se elige al abrir y se puede cambiar mientras sigue abierto. */
export const NOMBRES_TURNO = ["manana", "tarde"] as const;
export type NombreTurno = (typeof NOMBRES_TURNO)[number];
export const ETIQUETA_TURNO: Record<NombreTurno, string> = { manana: "Mañana", tarde: "Tarde" };
/** "Turno de la tarde (#12)", o "Turno #12" si no se dijo cuál (turnos de antes). */
export const tituloTurno = (t: { id: number; nombre?: NombreTurno | null }) =>
  t.nombre ? `Turno de la ${ETIQUETA_TURNO[t.nombre].toLowerCase()} (#${t.id})` : `Turno #${t.id}`;

export type Turno = {
  id: number;
  /** null = no se dijo (turnos de antes de que existiera). */
  nombre: NombreTurno | null;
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
  /** Entradas y salidas de efectivo del turno (sin las anuladas), en orden. */
  movimientos: MovimientoCaja[];
  entradasCentavos: number;
  salidasCentavos: number;
  /**
   * Lo que debe quedar en el cajón después de pagar las propinas:
   * fondo + ventas en efectivo + propinas en efectivo − todas las propinas + entradas − salidas.
   */
  efectivoEsperadoCentavos: number;
  /** Contado − esperado (negativo = falta). null mientras no se cuenta. */
  diferenciaCentavos: number | null;
  cancelaciones: { cantidad: number; montoCentavos: number };
  /**
   * Personas de las cuentas cobradas que lo tienen anotado, y lo que pagaron esas cuentas
   * (para el gasto por persona). Cortes guardados antes de que existiera no lo traen.
   */
  personas?: ResumenPersonas;
  /** Descuentos y cortesías de las cuentas que se cerraron en el turno. */
  descuentos: {
    cuentas: number;
    descuentoCentavos: number;
    cortesiaCentavos: number;
    porMotivo: { motivo: string; veces: number; montoCentavos: number }[];
  };
  anulados: { cantidad: number; montoCentavos: number };
  /**
   * Cuentas abiertas al momento del resumen. null en un turno ya cerrado consultado
   * después (no se guarda cuáles quedaban al cerrar; el ticket original sí lo dice).
   */
  abiertas: { cuentas: number; pendienteCentavos: number } | null;
};

/** Cuántas personas comieron y cuánto pagaron sus cuentas. */
export type ResumenPersonas = {
  personas: number;
  /** Cuentas que tienen anotado cuántas personas eran. */
  cuentas: number;
  consumoCentavos: number;
};

/** Gasto por persona, o null si no hay dato. */
export const porPersona = (p: ResumenPersonas | undefined) => (p && p.personas ? Math.round(p.consumoCentavos / p.personas) : null);
