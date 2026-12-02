// Las plantillas producen una lista de bloques independiente de la impresora;
// `salida.ts` los convierte a ESC/POS o a texto para la consola.

export type Bloque =
  | { t: "aviso"; texto: string } // invertido y grande: imposible de ignorar
  | { t: "titulo"; texto: string } // grande y centrado
  | { t: "texto"; texto: string; grande?: boolean; negrita?: boolean; centrado?: boolean }
  | { t: "nota"; texto: string } // invertida, para notas de cocina
  | { t: "linea" }
  | { t: "espacio" };

export class ErrorPermanente extends Error {}

const ZONA = process.env.RESTAURANTE_TZ ?? "America/Mexico_City";

function hora(iso: string) {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: ZONA,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

// ---------- Comanda de cocina: letra grande, sin precios, notas destacadas ----------

type ContenidoComanda = {
  comandaId: number;
  mesa: string;
  creadaEn: string;
  mesero?: string | null;
  cuenta?: string | null;
  ronda?: number;
  reimpresion?: boolean;
  lineas: { cantidad: number; nombre: string; notas: string | null; opciones?: string[] }[];
};

type ContenidoCancelacion = {
  comandaId: number;
  mesa: string;
  cuenta: string | null;
  ronda: number;
  creadaEn: string;
  completa: boolean;
  motivo: string;
  pidio: string;
  autorizo: string | null;
  lineas: { cantidad: number; nombre: string; opciones: string[] }[];
};

/** "MESA 3", "MESA 3 · JUAN" */
const titulo = (mesa: string, cuenta?: string | null) => (cuenta ? `${mesa} · ${cuenta}` : mesa).toUpperCase();

function esContenidoComanda(x: unknown): x is ContenidoComanda {
  const c = x as ContenidoComanda;
  return (
    typeof c === "object" &&
    c !== null &&
    typeof c.comandaId === "number" &&
    typeof c.mesa === "string" &&
    typeof c.creadaEn === "string" &&
    Array.isArray(c.lineas)
  );
}

export function plantillaComanda(c: ContenidoComanda, posibleDuplicado: boolean): Bloque[] {
  const bloques: Bloque[] = [];
  if (posibleDuplicado) {
    bloques.push({ t: "aviso", texto: "POSIBLE DUPLICADO" }, { t: "texto", texto: "Revisar si ya se preparó", centrado: true }, { t: "espacio" });
  }
  if (c.reimpresion) {
    bloques.push({ t: "aviso", texto: "REIMPRESIÓN" }, { t: "texto", texto: "Copia: puede que ya se esté preparando", centrado: true }, { t: "espacio" });
  }
  bloques.push(
    { t: "titulo", texto: titulo(c.mesa, c.cuenta) },
    { t: "texto", texto: `Comanda #${c.comandaId}  ·  ${hora(c.creadaEn)}`, centrado: true },
  );
  if (c.ronda && c.ronda > 1) bloques.push({ t: "texto", texto: `Ronda ${c.ronda}`, centrado: true, negrita: true });
  if (c.mesero) bloques.push({ t: "texto", texto: `Mesero: ${c.mesero}`, centrado: true });
  bloques.push({ t: "linea" });
  for (const l of c.lineas) {
    bloques.push({ t: "texto", texto: `${l.cantidad} x ${l.nombre}`, grande: true, negrita: true });
    // Las opciones (tamaño, salsa, término) cambian lo que se cocina: en negritas y MAYÚSCULAS.
    for (const o of l.opciones ?? []) bloques.push({ t: "texto", texto: `   + ${o.toUpperCase()}`, negrita: true });
    if (l.notas) bloques.push({ t: "nota", texto: `>> ${l.notas}` });
  }
  bloques.push({ t: "linea" });
  return bloques;
}

// ---------- Cancelación: que nadie la pase por alto ----------

function esContenidoCancelacion(x: unknown): x is ContenidoCancelacion {
  const c = x as ContenidoCancelacion;
  return typeof c === "object" && c !== null && typeof c.comandaId === "number" && typeof c.mesa === "string" && Array.isArray(c.lineas);
}

export function plantillaCancelacion(c: ContenidoCancelacion, posibleDuplicado: boolean): Bloque[] {
  const bloques: Bloque[] = [];
  if (posibleDuplicado) bloques.push({ t: "aviso", texto: "POSIBLE DUPLICADO" }, { t: "espacio" });
  bloques.push(
    { t: "aviso", texto: c.completa ? "CANCELAR TODO" : "CANCELAR" },
    { t: "espacio" },
    { t: "titulo", texto: titulo(c.mesa, c.cuenta) },
    { t: "texto", texto: `Comanda #${c.comandaId}${c.ronda > 1 ? ` (ronda ${c.ronda})` : ""}  ·  ${hora(c.creadaEn)}`, centrado: true },
    { t: "linea" },
  );
  for (const l of c.lineas) {
    bloques.push({ t: "texto", texto: `NO  ${l.cantidad} x ${l.nombre}`, grande: true, negrita: true });
    for (const o of l.opciones) bloques.push({ t: "texto", texto: `   + ${o.toUpperCase()}`, negrita: true });
  }
  bloques.push(
    { t: "linea" },
    { t: "texto", texto: `Motivo: ${c.motivo}` },
    { t: "texto", texto: `Pidió: ${c.pidio}${c.autorizo ? `  ·  Autorizó: ${c.autorizo}` : ""}` },
    { t: "linea" },
  );
  return bloques;
}

// ---------- Despacho por tipo ----------

export function renderizar(tipo: string, contenidoJson: string, posibleDuplicado: boolean): Bloque[] {
  let contenido: unknown;
  try {
    contenido = JSON.parse(contenidoJson);
  } catch {
    throw new ErrorPermanente("contenido no es JSON válido");
  }
  switch (tipo) {
    case "comanda":
      if (!esContenidoComanda(contenido)) throw new ErrorPermanente("contenido de comanda inválido");
      return plantillaComanda(contenido, posibleDuplicado);
    case "cambio":
      if (!esContenidoCancelacion(contenido)) throw new ErrorPermanente("contenido de cancelación inválido");
      return plantillaCancelacion(contenido, posibleDuplicado);
    default:
      // 'cuenta' y 'corte' llegan con el cobro.
      throw new ErrorPermanente(`no hay plantilla para el tipo '${tipo}'`);
  }
}
