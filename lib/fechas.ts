// Días "de negocio" en la zona del restaurante. Un día va de la hora de inicio (5:00 por
// defecto) a la misma hora del día siguiente: lo que se vende a la 1 de la mañana del sábado
// cuenta para el viernes. Las fechas van como "AAAA-MM-DD"; los instantes, en milisegundos o
// ISO en UTC (como se guardan en la base).

export const ZONA = process.env.RESTAURANTE_TZ || "America/Mexico_City";
const inicio = Number(process.env.RESTAURANTE_INICIO_DIA ?? 5);
/** Hora local (0–23) en la que empieza el día del restaurante. */
export const HORA_INICIO_DIA = Number.isInteger(inicio) && inicio >= 0 && inicio <= 12 ? inicio : 5;

const DIA_MS = 86_400_000;

const formato = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONA,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Lo que da Intl (lento: se usa sólo para llenar `desfases`). */
function partesConIntl(ms: number) {
  const p = Object.fromEntries(formato.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute), s: Number(p.second) };
}

/**
 * Diferencia entre la hora local y UTC (negativa en México), por cuarto de hora. Todas las zonas
 * cambian de horario en un cuarto de hora exacto y sus diferencias son múltiplos de 15 minutos,
 * así que dentro de un cuarto no cambia. Calcularla con Intl en cada instante hacía lentos los
 * reportes largos (una vez por platillo y por pago); así se calcula una vez por cuarto de hora.
 */
const CUARTO_MS = 900_000;
const desfases = new Map<number, number>();
function desfase(ms: number): number {
  const cuarto = Math.floor(ms / CUARTO_MS);
  let d = desfases.get(cuarto);
  if (d === undefined) {
    if (desfases.size > 100_000) desfases.clear();
    const inicio = cuarto * CUARTO_MS;
    const p = partesConIntl(inicio);
    d = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - inicio;
    desfases.set(cuarto, d);
  }
  return d;
}

/** Año, mes, día, hora y minuto locales de un instante. */
export function partesLocales(ms: number) {
  const t = new Date(Math.floor(ms / 1000) * 1000 + desfase(ms));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), min: t.getUTCMinutes(), s: t.getUTCSeconds() };
}

const aTexto = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export const esFecha = (f: string) => /^\d{4}-\d{2}-\d{2}$/.test(f) && !Number.isNaN(Date.parse(`${f}T00:00:00Z`)) && new Date(`${f}T00:00:00Z`).toISOString().startsWith(f);

export function sumarDias(fecha: string, n: number): string {
  const t = new Date(Date.parse(`${fecha}T00:00:00Z`) + n * DIA_MS);
  return aTexto(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Días entre dos fechas (b − a). */
export const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DIA_MS);

/** El instante (ms) en que empieza el día de negocio `fecha`. */
export function inicioDelDia(fecha: string): number {
  const [y, m, d] = fecha.split("-").map(Number);
  const local = Date.UTC(y, m - 1, d, HORA_INICIO_DIA);
  // Dos pasadas por si ese día cambia el horario de verano.
  let t = local - desfase(local);
  t = local - desfase(t);
  return t;
}

/** A qué día de negocio pertenece un instante. */
export function diaDeNegocio(instante: number | string): string {
  const ms = typeof instante === "string" ? Date.parse(instante) : instante;
  const p = partesLocales(ms);
  const fecha = aTexto(p.y, p.m, p.d);
  return p.h < HORA_INICIO_DIA ? sumarDias(fecha, -1) : fecha;
}

/** Hora local (0–23) de un instante. */
export const horaLocal = (instante: string) => partesLocales(Date.parse(instante)).h;

/** "2026-12-02 21:05" en hora local. */
export function fechaHoraLocal(instante: string | null): string {
  if (!instante) return "";
  const p = partesLocales(Date.parse(instante));
  return `${aTexto(p.y, p.m, p.d)} ${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
}

/** Rango de instantes ISO [desde, hasta) que cubre los días de negocio `desde`..`hasta` (inclusive). */
export function rangoDeDias(desde: string, hasta: string): { desdeIso: string; hastaIso: string } {
  return { desdeIso: new Date(inicioDelDia(desde)).toISOString(), hastaIso: new Date(inicioDelDia(sumarDias(hasta, 1))).toISOString() };
}

export const PERIODOS = ["hoy", "ayer", "7dias", "mes", "mesPasado"] as const;
export type Periodo = (typeof PERIODOS)[number];

/** Fechas de un periodo con nombre, contando desde el día de negocio de hoy. */
export function fechasDePeriodo(p: Periodo, hoy = diaDeNegocio(Date.now())): { desde: string; hasta: string } {
  const primeroDelMes = `${hoy.slice(0, 8)}01`;
  switch (p) {
    case "hoy":
      return { desde: hoy, hasta: hoy };
    case "ayer": {
      const ayer = sumarDias(hoy, -1);
      return { desde: ayer, hasta: ayer };
    }
    case "7dias":
      return { desde: sumarDias(hoy, -6), hasta: hoy };
    case "mes":
      return { desde: primeroDelMes, hasta: hoy };
    case "mesPasado": {
      const finAnterior = sumarDias(primeroDelMes, -1);
      return { desde: `${finAnterior.slice(0, 8)}01`, hasta: finAnterior };
    }
  }
}
