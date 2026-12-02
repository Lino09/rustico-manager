// Estado del teléfono que debe sobrevivir a recargas y cierres de la app.

export type Producto = { id: number; codigo: string; nombre: string; precioCentavos: number };
export type Mesa = { id: number; nombre: string };
export type LineaPedido = {
  clave: string;
  productoId: number;
  /** Copia del nombre, para mostrarlo aunque el platillo desaparezca del menú. */
  nombre?: string;
  cantidad: number;
  notas: string;
};
export type Empleado = { id: number; nombre: string; rol: "mesero" | "cocina" | "caja" | "admin" };
export type Pedido = { mesaId: number | null; lineas: LineaPedido[] };

/** Un envío que salió del teléfono pero que el servidor aún no confirma. */
export type EnvioPendiente = {
  envioId: string;
  mesaId: number;
  lineas: { productoId: number; cantidad: number; notas?: string }[];
  creadoEn: number;
};

const CLAVES = {
  pedido: "comandas.pedido.v1",
  envio: "comandas.envio.v1",
  catalogo: "comandas.catalogo.v1",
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
  pedido: () => leer<Pedido>(CLAVES.pedido) ?? { mesaId: null, lineas: [] },
  guardarPedido: (p: Pedido) => escribir(CLAVES.pedido, p),
  envio: () => leer<EnvioPendiente>(CLAVES.envio),
  guardarEnvio: (e: EnvioPendiente | null) => escribir(CLAVES.envio, e),
  catalogo: () => leer<{ mesas: Mesa[]; productos: Producto[] }>(CLAVES.catalogo),
  guardarCatalogo: (c: { mesas: Mesa[]; productos: Producto[] }) => escribir(CLAVES.catalogo, c),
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

export const pesos = (centavos: number) =>
  (centavos / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
