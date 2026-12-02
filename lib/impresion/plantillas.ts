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
  lineas: { cantidad: number; nombre: string; notas: string | null; opciones?: string[] }[];
};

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
  bloques.push(
    { t: "titulo", texto: c.mesa.toUpperCase() },
    { t: "texto", texto: `Comanda #${c.comandaId}  ·  ${hora(c.creadaEn)}`, centrado: true },
  );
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
    default:
      // 'cambio', 'cuenta' y 'corte' llegan en sprints siguientes.
      throw new ErrorPermanente(`no hay plantilla para el tipo '${tipo}'`);
  }
}
