// Mensaje del pie del ticket de la cuenta según la fecha: fechas especiales en México y,
// el resto del año, un agradecimiento. Sin nada del servidor: Admin lo usa para mostrar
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

export const mensajeGenerico = (restaurante: string) => `¡Gracias por elegir ${restaurante}!`;

/**
 * Mensaje del día para el ticket. `fecha` es el día de negocio ("AAAA-MM-DD"): lo que se cobra
 * a la 1 de la mañana del 25 cuenta como 24. Sin fechas especiales, siempre el agradecimiento.
 */
export function mensajeDelDia(fecha: string, restaurante: string, conFechas = true): string {
  const [y, m, d] = fecha.split("-").map(Number);
  if (conFechas) {
    const especial = FECHAS_ESPECIALES.find((f) => f.aplica(m, d, y));
    if (especial) return especial.mensaje;
  }
  return mensajeGenerico(restaurante);
}
