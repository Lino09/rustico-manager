// Tipos de /backstage y de las notas a caja, sin código de servidor: los usa también el navegador.

/** De qué tabla y columna sale cada columna del resultado (null si es un cálculo): así se sabe qué es un id de comanda, de cuenta… */
export type ColumnaConsulta = { nombre: string; tabla: string | null; columna: string | null };

export type ResultadoConsulta = {
  columnas: ColumnaConsulta[];
  filas: unknown[][];
  /** Había más filas que el límite: sólo vienen las primeras. */
  truncado: boolean;
  ms: number;
};

export type TablaEsquema = { nombre: string; columnas: string[]; filas: number };

export type NotaCaja = {
  id: number;
  texto: string;
  de: string;
  /** null = todas las cajas. */
  para: { id: number; nombre: string } | null;
  imprimir: boolean;
  creadaEn: string;
  leidaEn: string | null;
  leidaPor: string | null;
};

export type EstadoBackstage = {
  /** Zona del restaurante: las horas se muestran como en los tickets. */
  zona: string;
  tablas: TablaEsquema[];
  /** Las últimas notas mandadas, con quién las leyó. */
  notas: NotaCaja[];
  /** A quién se le puede mandar una nota (los que entran a Caja). */
  cajeros: { id: number; nombre: string; rol: string }[];
  limiteFilas: number;
};

export const MAX_NOTA = 300;
