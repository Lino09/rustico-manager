// Tipos de los reportes de ventas, compartidos entre servidor y pantalla de admin.
import type { MetodoPago, NombreTurno, ResumenPersonas, ResumenTurno } from "./caja-tipos";
import type { Periodo } from "./fechas";

export type { Periodo };

export const NOMBRE_PERIODO: Record<Periodo, string> = {
  hoy: "Hoy",
  ayer: "Ayer",
  "7dias": "Últimos 7 días",
  mes: "Este mes",
  mesPasado: "Mes pasado",
};

/** Un turno de caja dentro del periodo, para la lista de cortes. */
export type TurnoListado = {
  id: number;
  nombre: NombreTurno | null;
  abiertoEn: string;
  abiertoPor: string;
  cerradoEn: string | null;
  cerradoPor: string | null;
  ventasCentavos: number;
  propinasCentavos: number;
  cuentas: number;
  /** Contado − esperado; null si sigue abierto. */
  diferenciaCentavos: number | null;
};

export type Reporte = {
  /** Días de negocio que cubre (inclusive). */
  desde: string;
  hasta: string;
  /** Día de negocio actual y la hora en que empieza cada día. */
  hoy: string;
  horaInicioDia: number;

  /** Lo cobrado en el periodo (pagos sin anular), sin propinas. */
  ventasCentavos: number;
  propinasCentavos: number;
  porMetodo: { metodo: MetodoPago; pagos: number; montoCentavos: number; propinaCentavos: number }[];
  /** Cuentas cerradas en el periodo con algo que pagar (no cuenta las 100 % cortesía). */
  cuentas: number;
  /** Promedio de lo que pagó cada una de esas cuentas, ya con descuentos. */
  ticketPromedioCentavos: number | null;
  descuentos: ResumenTurno["descuentos"];
  /** Personas de las cuentas cobradas que lo tienen anotado. */
  personas: ResumenPersonas;
  cancelaciones: { cantidad: number; montoCentavos: number };
  anulados: { cantidad: number; montoCentavos: number };

  /** Cada día del periodo (también los de cero). Vacío si el periodo es de un solo día. */
  porDia: { fecha: string; ventasCentavos: number; cuentas: number }[];
  /** Comandas y lo pedido por hora local, de la primera a la última hora con algo. */
  porHora: { hora: number; comandas: number; importeCentavos: number }[];
  /** Platillos pedidos en el periodo (sin lo cancelado), el más pedido primero. Importe antes de descuentos. */
  /** incluidos: de esas piezas, cuántas fueron incluidas con otro platillo (fruta con el almuerzo), en $0. */
  platillos: { productoId: number; nombre: string; categoria: string | null; cantidad: number; importeCentavos: number; incluidos: number }[];
  /** Lo que pidió cada mesero (antes de descuentos). */
  meseros: { mesero: string; comandas: number; cuentas: number; importeCentavos: number }[];
  turnos: TurnoListado[];

  /** Sólo si el periodo incluye hoy: lo que sigue abierto y todavía no cuenta en ventas. */
  enCurso: { cuentas: number; pendienteCentavos: number; turnoAbierto: boolean } | null;
  /** Insumos en o debajo de su mínimo (siempre el estado de ahora). */
  pocoInventario: { id: number; nombre: string; unidad: string; stock: number; minimo: number }[];
};
