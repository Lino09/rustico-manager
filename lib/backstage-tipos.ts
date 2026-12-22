// Tipos de /backstage y de sus avisos, sin código de servidor: los usa también el navegador.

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

export type ImpresoraAviso = "cocina" | "caja";

/** A quién le salió en pantalla y si ya dio "Enterado". */
export type DestinoAviso = { empleadoId: number; nombre: string; rol: string; leidoEn: string | null };

export type Aviso = {
  id: number;
  texto: string;
  de: string;
  /** "todos los meseros, Caja Prueba": como se eligió. Vacío si sólo se imprimió. */
  paraTexto: string;
  impresoras: ImpresoraAviso[];
  creadoEn: string;
  destinos: DestinoAviso[];
};

/** Lo que ve una pantalla: sus avisos sin "Enterado". */
export type AvisoPantalla = { id: number; texto: string; de: string; creadoEn: string };

export type PersonaAviso = { id: number; nombre: string; rol: string };

export type EstadoBackstage = {
  /** Zona del restaurante: las horas se muestran como en los tickets. */
  zona: string;
  tablas: TablaEsquema[];
  /** Los últimos avisos mandados, con quién ya los leyó. */
  avisos: Aviso[];
  /** A quién se le puede mandar un aviso: todos los empleados activos. */
  personas: PersonaAviso[];
  /** configurada: hay impresora (si no, sólo pantalla). cajaAparte: hay una de caja distinta a la de cocina. */
  impresoras: { configurada: boolean; cajaAparte: boolean };
  limiteFilas: number;
};

export const MAX_AVISO = 300;
