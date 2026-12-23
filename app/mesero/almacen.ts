// Estado del teléfono que debe sobrevivir a recargas y cierres de la app.

export type Producto = {
  id: number;
  codigo: string;
  nombre: string;
  precioCentavos: number;
  categoriaId: number | null;
  descripcion: string | null;
  /** Hoy no hay: se ve en el menú pero no se puede pedir. */
  agotado?: boolean;
  /** Grupos de opciones a elegir (tamaño, salsa…), en orden. */
  grupos: number[];
  /** Sólo combos: opciones cuyo platillo está agotado hoy. */
  opcionesAgotadas?: number[];
  esCombo?: boolean;
  /** Opciones que en este platillo cuestan distinto de lo normal (id → centavos). */
  extras?: Record<number, number>;
};
/** esBebida: no cuenta para estimar cuántas personas son (catálogos viejos no lo traen). */
/** incluye: lo que va con cada platillo de la categoría (fruta y café con el almuerzo); catálogos viejos no lo traen. */
export type Categoria = { id: number; nombre: string; esBebida?: boolean; incluye?: number[] };
export type Opcion = { id: number; nombre: string; precioExtraCentavos: number };
export type GrupoOpciones = { id: number; nombre: string; minimo: number; maximo: number; opciones: Opcion[] };
export type Mesa = { id: number; nombre: string };
export type Catalogo = { mesas: Mesa[]; categorias: Categoria[]; grupos: GrupoOpciones[]; productos: Producto[] };
export type LineaPedido = {
  clave: string;
  productoId: number;
  /** Copia del nombre, para mostrarlo aunque el platillo desaparezca del menú. */
  nombre?: string;
  cantidad: number;
  notas: string;
  /** Ids de las opciones elegidas. */
  opciones: number[];
  /** Copia de los nombres de las opciones, por si cambian en el menú. */
  etiquetas?: string[];
};
export type Empleado = { id: number; nombre: string; rol: "mesero" | "cocina" | "caja" | "admin" };
/** A qué cuenta va la ronda (lo que se manda al servidor, más datos para mostrar). */
export type DestinoCuenta =
  | { tipo: "mesa" }
  | { tipo: "existente"; id: number; nombre?: string | null; ronda?: number }
  | { tipo: "nueva"; nombre: string };
/** personas: lo que puso el mesero; sin tocar, se calcula de los platillos (sin bebidas). */
export type Pedido = { mesaId: number | null; lineas: LineaPedido[]; cuenta?: DestinoCuenta; personas?: number };

/** Un envío que salió del teléfono pero que el servidor aún no confirma. */
export type EnvioPendiente = {
  envioId: string;
  mesaId: number;
  cuenta?: DestinoCuenta;
  lineas: { productoId: number; cantidad: number; notas?: string; opciones?: number[]; etiquetas?: string[]; incluido?: boolean }[];
  /** Sólo en la primera ronda de una cuenta. */
  personas?: number;
  creadoEn: number;
};

const CLAVES = {
  pedido: "comandas.pedido.v1",
  envio: "comandas.envio.v1",
  catalogo: "comandas.catalogo.v2", // v2: categorías y grupos de opciones
  empleado: "comandas.empleado.v1",
} as const;

function leer<T>(clave: string): T | null {
  try {
    const crudo = localStorage.getItem(clave);
    return crudo ? (JSON.parse(crudo) as T) : null;
  } catch {
    return null;
  }
}

function escribir(clave: string, valor: unknown) {
  try {
    if (valor === null) localStorage.removeItem(clave);
    else localStorage.setItem(clave, JSON.stringify(valor));
  } catch {
    // Sin almacenamiento (modo privado): la app sigue funcionando, sólo sin respaldo.
  }
}

export const almacen = {
  pedido: (): Pedido => {
    const p = leer<Pedido>(CLAVES.pedido) ?? { mesaId: null, lineas: [] };
    // Pedidos guardados antes de que existieran las opciones.
    return { ...p, lineas: p.lineas.map((l) => ({ ...l, opciones: l.opciones ?? [] })) };
  },
  guardarPedido: (p: Pedido) => escribir(CLAVES.pedido, p),
  envio: () => leer<EnvioPendiente>(CLAVES.envio),
  guardarEnvio: (e: EnvioPendiente | null) => escribir(CLAVES.envio, e),
  catalogo: () => leer<Catalogo>(CLAVES.catalogo),
  guardarCatalogo: (c: Catalogo) => escribir(CLAVES.catalogo, c),
  /** Último empleado con sesión en este teléfono; el servidor es quien la valida. */
  empleado: () => leer<Empleado>(CLAVES.empleado),
  guardarEmpleado: (e: Empleado | null) => escribir(CLAVES.empleado, e),
};

/** UUID v4. `crypto.randomUUID` sólo existe en HTTPS; esto funciona también en HTTP. */
export function nuevoUuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export { pesos } from "@/lib/formato";
