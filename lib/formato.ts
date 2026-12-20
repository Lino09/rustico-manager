// Formatos que comparten las pantallas y el servidor (sin código de servidor).
// Los tickets y los PDF tienen los suyos: la impresora sólo tiene CP850 y el PDF usa su fuente.

/** "$1,234.50" */
export const pesos = (centavos: number) => (centavos / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

/** "Mesa 3" o "Mesa 3 · Juan" (cuenta aparte). */
export const nombreCuenta = (c: { mesa: string; nombre: string | null }) => (c.nombre ? `${c.mesa} · ${c.nombre}` : c.mesa);

/** "14:05". Con `zona`, en esa zona (la del restaurante) aunque el dispositivo tenga otra. */
export const hora = (iso: string, zona?: string) =>
  new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: zona });
