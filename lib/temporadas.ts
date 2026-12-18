// Mensaje del pie del ticket de la cuenta: en las fechas de la lista, su mensaje; los demás
// días, una frase al azar. Las dos listas las edita el dueño en Admin → Ticket; aquí están las
// de fábrica y la lógica para elegir. Sin nada del servidor: Admin lo usa para la vista previa.

/** Largo máximo del mensaje del dueño (unos 4 renglones del ticket). */
export const MAX_MENSAJE_TICKET = 200;
/** Largo máximo de una frase (de fecha o al azar): dos renglones del ticket. */
export const MAX_FRASE = 96;
export const MAX_EN_LISTA = 60;
export const MAX_DIAS = 10;

export const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** Días de cada mes (febrero con 29: así un 29 de febrero sale los años bisiestos). */
export const DIAS_DEL_MES = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Una fecha con mensaje, cada año. `dia` > 0 es el día del mes; negativo, el n-ésimo domingo
 * (-3 = tercer domingo, como el Día del Padre). `dias`: cuántos días seguidos dura (1 = sólo ese).
 * {r} en el mensaje es el nombre del restaurante.
 */
export type FechaTicket = { mes: number; dia: number; dias: number; mensaje: string };
export type ListasTicket = { fechas: FechaTicket[]; frases: string[] };

export const ORDINAL_DOMINGO = ["primer", "segundo", "tercer", "cuarto"];

/** "1 de enero", "31 de octubre (3 días)", "tercer domingo de junio". */
export function describirFecha(f: Pick<FechaTicket, "mes" | "dia" | "dias">): string {
  const base = f.dia > 0 ? `${f.dia} de ${MESES[f.mes - 1]}` : `${ORDINAL_DOMINGO[-f.dia - 1]} domingo de ${MESES[f.mes - 1]}`;
  return f.dias > 1 ? `${base} (${f.dias} días)` : base;
}

export const FECHAS_DE_FABRICA: FechaTicket[] = [
  { mes: 1, dia: 1, dias: 1, mensaje: "¡Feliz Año Nuevo! Gracias por empezarlo con nosotros." },
  { mes: 1, dia: 6, dias: 1, mensaje: "¡Feliz Día de Reyes!" },
  { mes: 2, dia: 14, dias: 1, mensaje: "¡Feliz Día del Amor y la Amistad!" },
  { mes: 4, dia: 30, dias: 1, mensaje: "¡Feliz Día del Niño!" },
  { mes: 5, dia: 1, dias: 1, mensaje: "¡Hoy {r} cumple años! Gracias por celebrar con nosotros." },
  { mes: 5, dia: 10, dias: 1, mensaje: "¡Feliz Día de las Madres!" },
  { mes: 5, dia: 15, dias: 1, mensaje: "¡Feliz Día del Maestro!" },
  { mes: 6, dia: -3, dias: 1, mensaje: "¡Feliz Día del Padre!" },
  { mes: 9, dia: 15, dias: 2, mensaje: "¡Viva México! Felices fiestas patrias." },
  { mes: 10, dia: 31, dias: 3, mensaje: "Feliz Día de Muertos. Gracias por acompañarnos." },
  { mes: 12, dia: 24, dias: 2, mensaje: "¡Feliz Navidad!" },
  { mes: 12, dia: 26, dias: 5, mensaje: "¡Felices fiestas!" },
  { mes: 12, dia: 31, dias: 1, mensaje: "¡Gracias por este año! Feliz Año Nuevo." },
];

/**
 * De dónde salen las frases de fábrica: estudios con meseros y tickets. Admin lo muestra
 * como guía para que el dueño escriba las suyas.
 */
export const IDEAS_PARA_FRASES: { tipo: string; porQue: string; frases: string[] }[] = [
  {
    tipo: "Agradecimiento",
    porQue: "Escribir «gracias» en la cuenta subió las propinas (Rind y Bordia, 1995).",
    frases: ["¡Gracias por elegir {r}!", "Gracias por dejarnos ser parte de tu día.", "Cocinamos pensando en ti. ¡Gracias por venir!"],
  },
  {
    tipo: "Volver",
    porQue: "Lo último de la visita es lo que más se recuerda (regla del pico y el final, Kahneman).",
    frases: ["Aquí siempre tienes mesa. ¡Vuelve pronto!", "Nos encantó atenderte. Te esperamos de vuelta.", "Ya eres de la casa. ¡Te esperamos pronto!"],
  },
  {
    tipo: "Compartir",
    porQue: "Una frase de generosidad en la cuenta subió las propinas (Jacob, Guéguen y otros, 2013).",
    frases: ["La buena comida sabe mejor compartida.", "Las mejores historias se cuentan alrededor de una mesa.", "Gracias por apoyar a un negocio local."],
  },
  {
    tipo: "Humor",
    porQue: "Un chiste junto con la cuenta hizo que más clientes dejaran propina (Guéguen, 2002).",
    frases: ["Dicen que las calorías no cuentan si la pizza se comparte.", "Nuestro chef dice que ya te extraña.", "Sonríe: hoy comiste rico."],
  },
  {
    tipo: "Buen deseo",
    porQue: "Terminar con una emoción positiva mejora el recuerdo de toda la visita.",
    frases: [
      "Que el resto de tu día sea tan bueno como la comida.",
      "Hecho con fuego, paciencia y mucho cariño.",
      "Si te gustó, cuéntaselo a alguien. Si no, cuéntanoslo a nosotros.",
    ],
  },
];

export const FRASES_DE_FABRICA: string[] = IDEAS_PARA_FRASES.flatMap((g) => g.frases);

/** Lo que hay antes de que el dueño toque nada. */
export const LISTAS_DE_FABRICA: ListasTicket = { fechas: FECHAS_DE_FABRICA, frases: FRASES_DE_FABRICA };

export const ponerNombre = (frase: string, restaurante: string) => frase.replaceAll("{r}", restaurante);

const DIA_MS = 86_400_000;

/** Primer día de la fecha en ese año (en ms, medianoche UTC). */
function inicio(f: FechaTicket, y: number): number {
  if (f.dia > 0) return Date.UTC(y, f.mes - 1, f.dia);
  const primerDia = new Date(Date.UTC(y, f.mes - 1, 1)).getUTCDay(); // 0 = domingo
  const primerDomingo = 1 + ((7 - primerDia) % 7);
  return Date.UTC(y, f.mes - 1, primerDomingo + 7 * (-f.dia - 1));
}

/** ¿Cae `fecha` ("AAAA-MM-DD") en esta fecha? Mira también la del año anterior (31 dic + 2 días llega al 1 ene). */
export function caeEn(f: FechaTicket, fecha: string): boolean {
  const [y, m, d] = fecha.split("-").map(Number);
  const hoy = Date.UTC(y, m - 1, d);
  return [y, y - 1].some((anio) => {
    // Un 29 de febrero sólo cuenta en año bisiesto (si no, Date.UTC lo pasaría al 1 de marzo).
    if (f.dia === 29 && f.mes === 2 && new Date(Date.UTC(anio, 1, 29)).getUTCMonth() !== 1) return false;
    const desde = inicio(f, anio);
    return hoy >= desde && hoy < desde + Math.max(1, f.dias) * DIA_MS;
  });
}

/** Número de cuenta → número que parece al azar (para que cuentas seguidas no lleven frases seguidas). */
function revolver(n: number): number {
  let h = n >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Una frase de la lista. Con `semilla` (el número de cuenta) siempre la misma: al reimprimir no cambia. */
export function fraseAlAzar(restaurante: string, frases: string[], semilla?: number): string {
  // Si el dueño borró todas, queda el agradecimiento.
  const lista = frases.length ? frases : ["¡Gracias por elegir {r}!"];
  const i = semilla == null ? Math.floor(Math.random() * lista.length) : revolver(semilla);
  return ponerNombre(lista[i % lista.length], restaurante);
}

/**
 * Mensaje del día para el ticket. `fecha` es el día de negocio ("AAAA-MM-DD"): lo que se cobra
 * a la 1 de la mañana del 25 cuenta como 24. Si dos fechas se enciman, gana la primera de la
 * lista. Los días normales (o con las fechas apagadas), una frase al azar.
 */
export function mensajeDelDia(
  fecha: string,
  restaurante: string,
  listas: ListasTicket = LISTAS_DE_FABRICA,
  conFechas = true,
  semilla?: number,
): string {
  if (conFechas) {
    const especial = listas.fechas.find((f) => caeEn(f, fecha));
    if (especial) return ponerNombre(especial.mensaje, restaurante);
  }
  return fraseAlAzar(restaurante, listas.frases, semilla);
}
