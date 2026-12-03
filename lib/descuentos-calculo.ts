// Cuánto descuenta cada descuento de una cuenta. Sin dependencias del servidor: lo usan la
// base (para validar cobros), las pantallas (vista previa) y el ticket.

export const TIPOS_DESCUENTO = ["porcentaje", "monto", "cortesia"] as const;
export type TipoDescuento = (typeof TIPOS_DESCUENTO)[number];

/** Motivos que se ofrecen con un toque (también se puede escribir otro). */
export const MOTIVOS_DESCUENTO = ["Cliente frecuente", "Error de cocina", "Tardó demasiado", "Cortesía de la casa", "Personal"];

/** Un descuento tal como está guardado. */
export type FilaDescuento = {
  id: number;
  cuentaId: number;
  tipo: TipoDescuento;
  /** porcentaje: 1..100 */
  porcentaje: number | null;
  /** monto: cantidad fija */
  montoFijoCentavos: number | null;
  /** cortesía: qué platillo y cuántas piezas */
  lineaId: number | null;
  cantidad: number | null;
  motivo: string;
  empleado: string;
  autorizo: string;
  creadoEn: string;
};

/** Un descuento con lo que descuenta ahora mismo. */
export type Descuento = FilaDescuento & { descripcion: string; montoCentavos: number };

export type LineaDescontable = { id: number; nombre: string; precioUnitarioCentavos: number; cantidad: number; cancelada: number };

const pesos = (c: number) => (c / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: c % 100 ? 2 : 0 });

/**
 * Orden: primero las cortesías (el platillo sale gratis), luego el porcentaje sobre lo que
 * queda y al final los montos fijos. Nunca descuenta más que el total. Las cortesías de una
 * línea no pasan de las piezas que quedan (si después se canceló una, se ajusta solo).
 */
export function calcularDescuentos(
  brutoCentavos: number,
  filas: FilaDescuento[],
  lineas: LineaDescontable[],
): { descuentos: Descuento[]; descuentoCentavos: number } {
  let resto = brutoCentavos;
  const usadas = new Map<number, number>();
  const porId = new Map<number, Descuento>();
  const orden: TipoDescuento[] = ["cortesia", "porcentaje", "monto"];

  for (const tipo of orden) {
    for (const f of filas.filter((x) => x.tipo === tipo)) {
      let monto = 0;
      let descripcion = "";
      if (tipo === "cortesia") {
        const l = lineas.find((x) => x.id === f.lineaId);
        const libres = l ? l.cantidad - l.cancelada - (usadas.get(l.id) ?? 0) : 0;
        const piezas = Math.max(0, Math.min(f.cantidad ?? 0, libres));
        if (l) usadas.set(l.id, (usadas.get(l.id) ?? 0) + piezas);
        monto = l ? piezas * l.precioUnitarioCentavos : 0;
        descripcion = `Cortesía: ${f.cantidad ?? 0} ${l?.nombre ?? "platillo"}`;
      } else if (tipo === "porcentaje") {
        const pct = f.porcentaje ?? 0;
        // A pesos enteros, salvo el 100 % (que deja la cuenta exactamente en cero).
        monto = pct >= 100 ? resto : Math.round((resto * pct) / 100 / 100) * 100;
        descripcion = `Descuento ${pct} %`;
      } else {
        monto = f.montoFijoCentavos ?? 0;
        descripcion = `Descuento ${pesos(f.montoFijoCentavos ?? 0)}`;
      }
      monto = Math.max(0, Math.min(resto, monto));
      resto -= monto;
      porId.set(f.id, { ...f, descripcion, montoCentavos: monto });
    }
  }
  // Se devuelven en el orden en que se dieron.
  const descuentos = filas.map((f) => porId.get(f.id)!).filter(Boolean);
  return { descuentos, descuentoCentavos: brutoCentavos - resto };
}
