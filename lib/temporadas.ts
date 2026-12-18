// Mensaje del pie del ticket de la cuenta según la fecha: fechas especiales en México y,
// el resto del año, una frase al azar. Sin nada del servidor: Admin lo usa para mostrar
// el calendario y lo que saldría hoy.

/** Largo máximo del mensaje del dueño (unos 4 renglones del ticket). */
export const MAX_MENSAJE_TICKET = 200;

export type FechaEspecial = { cuando: string; mensaje: string; aplica: (m: number, d: number, y: number) => boolean };

/** Tercer domingo de junio (Día del Padre en México). */
function diaDelPadre(y: number): number {
  const primero = new Date(Date.UTC(y, 5, 1)).getUTCDay(); // 0 = domingo
  return 1 + ((7 - primero) % 7) + 14;
}

export const FECHAS_ESPECIALES: FechaEspecial[] = [
  { cuando: "1 de enero", mensaje: "¡Feliz Año Nuevo! Gracias por empezarlo con nosotros.", aplica: (m, d) => m === 1 && d === 1 },
  { cuando: "6 de enero", mensaje: "¡Feliz Día de Reyes!", aplica: (m, d) => m === 1 && d === 6 },
  { cuando: "14 de febrero", mensaje: "¡Feliz Día del Amor y la Amistad!", aplica: (m, d) => m === 2 && d === 14 },
  { cuando: "30 de abril", mensaje: "¡Feliz Día del Niño!", aplica: (m, d) => m === 4 && d === 30 },
  { cuando: "10 de mayo", mensaje: "¡Feliz Día de las Madres!", aplica: (m, d) => m === 5 && d === 10 },
  { cuando: "15 de mayo", mensaje: "¡Feliz Día del Maestro!", aplica: (m, d) => m === 5 && d === 15 },
  { cuando: "Tercer domingo de junio", mensaje: "¡Feliz Día del Padre!", aplica: (m, d, y) => m === 6 && d === diaDelPadre(y) },
  { cuando: "15 y 16 de septiembre", mensaje: "¡Viva México! Felices fiestas patrias.", aplica: (m, d) => m === 9 && (d === 15 || d === 16) },
  { cuando: "31 de octubre al 2 de noviembre", mensaje: "Feliz Día de Muertos. Gracias por acompañarnos.", aplica: (m, d) => (m === 10 && d === 31) || (m === 11 && d <= 2) },
  { cuando: "24 y 25 de diciembre", mensaje: "¡Feliz Navidad!", aplica: (m, d) => m === 12 && (d === 24 || d === 25) },
  { cuando: "26 al 30 de diciembre", mensaje: "¡Felices fiestas!", aplica: (m, d) => m === 12 && d >= 26 && d <= 30 },
  { cuando: "31 de diciembre", mensaje: "¡Gracias por este año! Feliz Año Nuevo.", aplica: (m, d) => m === 12 && d === 31 },
];

/**
 * Frases para los días normales; sale una al azar. Las ideas vienen de estudios con meseros
 * y tickets (ver el comentario de cada grupo); {r} es el nombre del restaurante.
 */
export const FRASES_GENERALES: { tipo: string; porQue: string; frases: string[] }[] = [
  {
    tipo: "Agradecimiento",
    porQue: "Escribir «gracias» en la cuenta subió las propinas (Rind y Bordia, 1995).",
    frases: [
      "¡Gracias por elegir {r}!",
      "Gracias por dejarnos ser parte de tu día.",
      "Cocinamos pensando en ti. ¡Gracias por venir!",
    ],
  },
  {
    tipo: "Volver",
    porQue: "Lo último de la visita es lo que más se recuerda (regla del pico y el final, Kahneman).",
    frases: [
      "Aquí siempre tienes mesa. ¡Vuelve pronto!",
      "Nos encantó atenderte. Te esperamos de vuelta.",
      "Ya eres de la casa. ¡Te esperamos pronto!",
    ],
  },
  {
    tipo: "Compartir",
    porQue: "Una frase de generosidad en la cuenta subió las propinas (Jacob, Guéguen y otros, 2013).",
    frases: [
      "La buena comida sabe mejor compartida.",
      "Las mejores historias se cuentan alrededor de una mesa.",
      "Gracias por apoyar a un negocio local.",
    ],
  },
  {
    tipo: "Humor",
    porQue: "Un chiste junto con la cuenta hizo que más clientes dejaran propina (Guéguen, 2002).",
    frases: [
      "Dicen que las calorías no cuentan si la pizza se comparte.",
      "Nuestro chef dice que ya te extraña.",
      "Sonríe: hoy comiste rico.",
    ],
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

const FRASES = FRASES_GENERALES.flatMap((g) => g.frases);

/** Una frase de días normales. Con `semilla` (el número de cuenta) siempre la misma: al reimprimir no cambia. */
export function fraseAlAzar(restaurante: string, semilla?: number): string {
  const i = semilla == null ? Math.floor(Math.random() * FRASES.length) : revolver(semilla);
  return FRASES[i % FRASES.length].replaceAll("{r}", restaurante);
}

/** Número de cuenta → número que parece al azar (para que cuentas seguidas no lleven frases seguidas). */
function revolver(n: number): number {
  let h = n >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Mensaje del día para el ticket. `fecha` es el día de negocio ("AAAA-MM-DD"): lo que se cobra
 * a la 1 de la mañana del 25 cuenta como 24. Los días normales (o con las fechas apagadas), una
 * frase al azar.
 */
export function mensajeDelDia(fecha: string, restaurante: string, conFechas = true, semilla?: number): string {
  const [y, m, d] = fecha.split("-").map(Number);
  if (conFechas) {
    const especial = FECHAS_ESPECIALES.find((f) => f.aplica(m, d, y));
    if (especial) return especial.mensaje;
  }
  return fraseAlAzar(restaurante, semilla);
}
