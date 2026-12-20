// Tipos del historial (Admin → Historial), sin código de servidor: los usa también el navegador.

/** Un renglón del papel, como lo pone la impresora: 48 caracteres, o 24 si va en letra grande. */
export type Renglon = { texto: string; grande?: boolean; negrita?: boolean; invertido?: boolean; centrado?: boolean };

/** Un ticket tal como se mandó a imprimir. */
export type TicketHistorial = {
  id: number;
  /** "Comanda #12", "Bebidas #12", "Cancelación #12", "Cambio de mesa", "Cuenta", "Corte de caja". */
  titulo: string;
  impresora: "cocina" | "caja";
  creadoEn: string;
  estado: "pendiente" | "imprimiendo" | "impreso" | "fallido";
  impresoEn: string | null;
  error: string | null;
  renglones: Renglon[];
};

export type CuentaDelDia = {
  id: number;
  /** "Mesa 3", "Para llevar · Juan" */
  nombre: string;
  mesero: string | null;
  estado: "abierta" | "cerrada" | "cancelada";
  abiertaEn: string;
  cerradaEn: string | null;
  aPagarCentavos: number;
  pagadoCentavos: number;
  /** Se juntó con otra cuenta o se pasó completa: a cuál. */
  unidaA: { id: number; nombre: string } | null;
};

export type DiaHistorial = {
  fecha: string;
  /** El día de negocio de hoy, para no pasarse. */
  hoy: string;
  /** Zona del restaurante: las horas se muestran como en los tickets, en cualquier dispositivo. */
  zona: string;
  cuentas: CuentaDelDia[];
  cortes: TicketHistorial[];
};

/** Lo que pasó con la cuenta y no sale en un ticket propio: platillos que se pasaron, cuentas que se juntaron. */
export type MovimientoCuenta = { creadoEn: string; texto: string; empleado: string; /** null = la misma cuenta (cambio de mesa). */ otraCuentaId: number | null };

export type CuentaHistorial = {
  zona: string;
  cuenta: CuentaDelDia & {
    personas: number | null;
    descuentoCentavos: number;
    pagos: { metodo: string; montoCentavos: number; propinaCentavos: number }[];
  };
  /** En orden: lo que se imprimió y lo que se movió. */
  linea: ({ t: "ticket"; ticket: TicketHistorial } | { t: "movimiento"; movimiento: MovimientoCuenta })[];
};
