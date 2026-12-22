// Las plantillas producen una lista de bloques independiente de la impresora;
// `salida.ts` los convierte a ESC/POS o a texto para la consola.

import { ETIQUETA_TURNO, NOMBRE_METODO, type MetodoPago, type ResumenTurno } from "../caja-tipos";

export type Bloque =
  | { t: "aviso"; texto: string } // invertido y grande: imposible de ignorar
  | { t: "titulo"; texto: string } // grande y centrado
  | { t: "texto"; texto: string; grande?: boolean; negrita?: boolean; centrado?: boolean }
  | { t: "nota"; texto: string } // invertida, para notas de cocina
  | { t: "fila"; izq: string; der: string; negrita?: boolean; grande?: boolean } // "2 Pizza ....  $400.00"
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

/** "02/12/2026 21:40" */
function fechaHora(iso: string) {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: ZONA,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(new Date(iso))
    .replace(",", "");
}

/** "$1,234.50" (sin espacios raros: la impresora sólo tiene CP850). */
const pesos = (c: number) => (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------- Comanda de cocina: letra grande, sin precios, notas destacadas ----------

type ContenidoComanda = {
  comandaId: number;
  mesa: string;
  creadaEn: string;
  mesero?: string | null;
  cuenta?: string | null;
  ronda?: number;
  reimpresion?: boolean;
  /** incluido: va con otro platillo (fruta con el almuerzo); sale al final, en su sección. */
  lineas: { cantidad: number; nombre: string; notas: string | null; opciones?: string[]; incluido?: boolean }[];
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
  bloques.push({ t: "linea" }, ...lineasDeComanda(c.lineas), { t: "linea" });
  return bloques;
}

/**
 * Los platillos, y al final lo que va incluido (fruta, café con el almuerzo) en su sección,
 * para que no se confunda con lo pedido aparte.
 */
function lineasDeComanda(lineas: ContenidoComanda["lineas"]): Bloque[] {
  const bloques: Bloque[] = [];
  const linea = (l: ContenidoComanda["lineas"][number]) => {
    bloques.push({ t: "texto", texto: `${l.cantidad} x ${l.nombre}`, grande: true, negrita: true });
    // Las opciones (tamaño, salsa, término) cambian lo que se cocina: en negritas y MAYÚSCULAS.
    for (const o of l.opciones ?? []) bloques.push({ t: "texto", texto: `   + ${o.toUpperCase()}`, negrita: true });
    if (l.notas) bloques.push({ t: "nota", texto: `>> ${l.notas}` });
  };
  lineas.filter((l) => !l.incluido).forEach(linea);
  const incluidos = lineas.filter((l) => l.incluido);
  if (incluidos.length) {
    bloques.push({ t: "espacio" }, { t: "texto", texto: "------- INCLUYE -------", centrado: true, negrita: true });
    incluidos.forEach(linea);
  }
  return bloques;
}

// ---------- Bebidas: ticket aparte para caja, igual que la comanda pero sin precios ----------

export function plantillaBebidas(c: ContenidoComanda, posibleDuplicado: boolean): Bloque[] {
  const bloques: Bloque[] = [];
  if (posibleDuplicado) {
    bloques.push({ t: "aviso", texto: "POSIBLE DUPLICADO" }, { t: "texto", texto: "Revisar si ya se preparó", centrado: true }, { t: "espacio" });
  }
  if (c.reimpresion) {
    bloques.push({ t: "aviso", texto: "REIMPRESIÓN" }, { t: "texto", texto: "Copia: puede que ya se esté preparando", centrado: true }, { t: "espacio" });
  }
  bloques.push(
    { t: "aviso", texto: "BEBIDAS" },
    { t: "titulo", texto: titulo(c.mesa, c.cuenta) },
    { t: "texto", texto: `Comanda #${c.comandaId}  ·  ${hora(c.creadaEn)}`, centrado: true },
  );
  if (c.ronda && c.ronda > 1) bloques.push({ t: "texto", texto: `Ronda ${c.ronda}`, centrado: true, negrita: true });
  if (c.mesero) bloques.push({ t: "texto", texto: `Mesero: ${c.mesero}`, centrado: true });
  bloques.push({ t: "linea" }, ...lineasDeComanda(c.lineas), { t: "linea" });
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

// ---------- Una cuenta cambió de mesa: lo pendiente se entrega en otro lado ----------

/** Va en la cola como tipo 'cambio' (igual que las cancelaciones), marcado con `aviso`. */
export type ContenidoTraspaso = {
  aviso: "traspaso";
  /** "Mesa 3", "Mesa 3 · Juan" */
  de: string;
  a: string;
  creadaEn: string;
  pidio: string;
  /** Lo que cocina todavía no termina, por comanda de cocina (el número del ticket). */
  comandas: { comandaId: number; lineas: { cantidad: number; nombre: string; opciones: string[] }[] }[];
};

function esContenidoTraspaso(x: unknown): x is ContenidoTraspaso {
  const c = x as ContenidoTraspaso;
  return typeof c === "object" && c !== null && c.aviso === "traspaso" && typeof c.a === "string" && Array.isArray(c.comandas);
}

export function plantillaTraspaso(c: ContenidoTraspaso, posibleDuplicado: boolean): Bloque[] {
  const bloques: Bloque[] = [];
  if (posibleDuplicado) bloques.push({ t: "aviso", texto: "POSIBLE DUPLICADO" }, { t: "espacio" });
  bloques.push(
    { t: "aviso", texto: "CAMBIO DE MESA" },
    { t: "espacio" },
    { t: "texto", texto: "Ahora va a:", centrado: true },
    { t: "titulo", texto: c.a.toUpperCase() },
    { t: "texto", texto: `Antes: ${c.de}  ·  ${hora(c.creadaEn)}`, centrado: true },
    { t: "linea" },
  );
  for (const cm of c.comandas) {
    bloques.push({ t: "texto", texto: `De la comanda #${cm.comandaId}:`, negrita: true });
    for (const l of cm.lineas) {
      bloques.push({ t: "texto", texto: `${l.cantidad} x ${l.nombre}`, grande: true, negrita: true });
      for (const o of l.opciones) bloques.push({ t: "texto", texto: `   + ${o.toUpperCase()}`, negrita: true });
    }
  }
  bloques.push({ t: "linea" }, { t: "texto", texto: `Lo cambió: ${c.pidio}` }, { t: "linea" });
  return bloques;
}

// ---------- Cuenta para el cliente ----------

export type ContenidoCuenta = {
  restaurante: string;
  cuentaId: number;
  mesa: string;
  cuenta: string | null;
  mesero: string | null;
  impresaEn: string;
  /** Ya juntas por platillo y sin lo cancelado. */
  lineas: { cantidad: number; nombre: string; detalle: string | null; importeCentavos: number }[];
  /** Suma de lo pedido antes de descuentos (sólo si hubo descuentos; tickets viejos no lo traen). */
  subtotalCentavos?: number;
  descuentos?: { texto: string; montoCentavos: number }[];
  /** Lo que hay que pagar (ya con descuentos). */
  totalCentavos: number;
  pagos: { metodo: MetodoPago; montoCentavos: number; propinaCentavos: number; cambioCentavos: number }[];
  pendienteCentavos: number;
  /** Pie del ticket: el mensaje del día y el del dueño (tickets viejos no lo traen). */
  mensajes?: string[];
};

function esContenidoCuenta(x: unknown): x is ContenidoCuenta {
  const c = x as ContenidoCuenta;
  return typeof c === "object" && c !== null && typeof c.cuentaId === "number" && Array.isArray(c.lineas) && Array.isArray(c.pagos);
}

export function plantillaCuenta(c: ContenidoCuenta, posibleDuplicado: boolean): Bloque[] {
  const bloques: Bloque[] = [];
  if (posibleDuplicado) bloques.push({ t: "texto", texto: "(copia)", centrado: true });
  bloques.push(
    { t: "texto", texto: c.restaurante, grande: true, negrita: true, centrado: true },
    { t: "espacio" },
    { t: "titulo", texto: titulo(c.mesa, c.cuenta) },
    { t: "texto", texto: `Cuenta #${c.cuentaId}  ·  ${fechaHora(c.impresaEn)}`, centrado: true },
  );
  if (c.mesero) bloques.push({ t: "texto", texto: `Le atendió: ${c.mesero}`, centrado: true });
  bloques.push({ t: "linea" });
  for (const l of c.lineas) {
    bloques.push({ t: "fila", izq: `${l.cantidad} ${l.nombre}`, der: pesos(l.importeCentavos) });
    if (l.detalle) bloques.push({ t: "texto", texto: `   ${l.detalle}` });
  }
  bloques.push({ t: "linea" });
  const descuentos = (c.descuentos ?? []).filter((d) => d.montoCentavos > 0);
  if (descuentos.length) {
    bloques.push({ t: "fila", izq: "Subtotal", der: pesos(c.subtotalCentavos ?? c.totalCentavos) });
    for (const d of descuentos) bloques.push({ t: "fila", izq: d.texto, der: pesos(-d.montoCentavos) });
  }
  bloques.push({ t: "fila", izq: "TOTAL", der: pesos(c.totalCentavos), negrita: true, grande: true });

  if (c.pagos.length) {
    bloques.push({ t: "espacio" });
    for (const p of c.pagos) {
      bloques.push({ t: "fila", izq: `Pagó ${NOMBRE_METODO[p.metodo].toLowerCase()}`, der: pesos(p.montoCentavos) });
      if (p.propinaCentavos) bloques.push({ t: "fila", izq: "   Propina", der: pesos(p.propinaCentavos) });
      if (p.cambioCentavos) bloques.push({ t: "fila", izq: "   Cambio", der: pesos(p.cambioCentavos) });
    }
    if (c.pendienteCentavos > 0) bloques.push({ t: "fila", izq: "POR PAGAR", der: pesos(c.pendienteCentavos), negrita: true });
    else bloques.push({ t: "texto", texto: "PAGADO", negrita: true, centrado: true });
  }

  bloques.push({ t: "linea" });
  if (c.pendienteCentavos > 0) {
    // Propina sugerida sobre lo que falta por pagar.
    const de = (pct: number) => pesos(Math.round((c.pendienteCentavos * pct) / 100));
    bloques.push(
      { t: "texto", texto: "Propina no incluida", centrado: true, negrita: true, grande: true },
      { t: "texto", texto: `Sugerida: 10% ${de(10)}  ·  15% ${de(15)}`, centrado: true, grande: true },
      { t: "espacio" },
    );
  }
  const mensajes = c.mensajes?.filter((m) => m.trim()) ?? [];
  if (!mensajes.length) bloques.push({ t: "texto", texto: "¡Gracias por su visita!", centrado: true });
  mensajes.forEach((m, i) => {
    if (i > 0) bloques.push({ t: "espacio" });
    // El primero (el del día) en negritas; el del dueño, normal y con sus saltos de línea.
    bloques.push({ t: "texto", texto: m, centrado: true, negrita: i === 0 });
  });
  return bloques;
}

// ---------- Corte de caja ----------

export type ContenidoCorte = ResumenTurno & {
  restaurante: string;
  impresoEn: string;
  /** Insumos en su mínimo al imprimir (cortes viejos no lo traen). */
  pocoInventario?: { nombre: string; unidad: string; stock: number; minimo: number }[];
};

function esContenidoCorte(x: unknown): x is ContenidoCorte {
  const c = x as ContenidoCorte;
  return typeof c === "object" && c !== null && typeof c.turno?.id === "number" && Array.isArray(c.porMetodo);
}

/** 1500 o 2.5, sin ceros de más. */
const cantidad = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 1 }));

export function plantillaCorte(c: ContenidoCorte, posibleDuplicado: boolean): Bloque[] {
  const t = c.turno;
  const bloques: Bloque[] = [];
  if (posibleDuplicado) bloques.push({ t: "texto", texto: "(copia)", centrado: true });
  bloques.push(
    { t: "aviso", texto: "CORTE DE CAJA" },
    // Cortes guardados antes de que existiera no traen el nombre del turno.
    ...(t.nombre ? [{ t: "texto" as const, texto: `TURNO DE LA ${ETIQUETA_TURNO[t.nombre].toUpperCase()}`, grande: true, negrita: true, centrado: true }] : []),
    { t: "texto", texto: c.restaurante, centrado: true },
    { t: "texto", texto: `Turno #${t.id}  ·  impreso ${fechaHora(c.impresoEn)}`, centrado: true },
    { t: "linea" },
    { t: "fila", izq: `Abrió: ${t.abiertoPor}`, der: fechaHora(t.abiertoEn) },
  );
  if (t.cerradoEn) bloques.push({ t: "fila", izq: `Cerró: ${t.cerradoPor ?? ""}`, der: fechaHora(t.cerradoEn) });

  bloques.push({ t: "linea" }, { t: "texto", texto: "VENTAS", negrita: true });
  for (const m of c.porMetodo) bloques.push({ t: "fila", izq: `${NOMBRE_METODO[m.metodo]} (${m.pagos})`, der: pesos(m.montoCentavos) });
  bloques.push(
    { t: "fila", izq: "Total ventas", der: pesos(c.ventasCentavos), negrita: true },
    { t: "fila", izq: "Cuentas cobradas", der: String(c.cuentasCobradas) },
  );
  if (c.cuentasCobradas) bloques.push({ t: "fila", izq: "Ticket promedio", der: pesos(Math.round(c.ventasCentavos / c.cuentasCobradas)) });
  // Cortes guardados antes de que existiera no lo traen.
  if (c.personas?.personas) {
    const p = c.personas;
    bloques.push({ t: "fila", izq: `Personas${p.cuentas < c.cuentasCobradas ? ` (en ${p.cuentas} cuenta${p.cuentas === 1 ? "" : "s"})` : ""}`, der: String(p.personas) });
    bloques.push({ t: "fila", izq: "Gasto por persona", der: pesos(Math.round(p.consumoCentavos / p.personas)) });
  }

  bloques.push({ t: "linea" }, { t: "texto", texto: "PROPINAS", negrita: true });
  for (const m of c.porMetodo) bloques.push({ t: "fila", izq: NOMBRE_METODO[m.metodo], der: pesos(m.propinaCentavos) });
  bloques.push({ t: "fila", izq: "A repartir (fondo común)", der: pesos(c.propinasCentavos), negrita: true });

  const efectivo = c.porMetodo.find((m) => m.metodo === "efectivo");
  bloques.push(
    { t: "linea" },
    { t: "texto", texto: "EFECTIVO EN CAJA", negrita: true },
    { t: "fila", izq: "Fondo inicial", der: pesos(t.fondoCentavos) },
    { t: "fila", izq: "Ventas en efectivo", der: pesos(efectivo?.montoCentavos ?? 0) },
    { t: "fila", izq: "Propinas en efectivo", der: pesos(efectivo?.propinaCentavos ?? 0) },
    { t: "fila", izq: "Propinas pagadas", der: pesos(-c.propinasCentavos) },
  );
  // Cortes impresos antes de que existieran entradas/salidas y descuentos no traen estos datos.
  if (c.entradasCentavos) bloques.push({ t: "fila", izq: "Entradas de efectivo", der: pesos(c.entradasCentavos) });
  if (c.salidasCentavos) bloques.push({ t: "fila", izq: "Salidas de efectivo", der: pesos(-c.salidasCentavos) });
  bloques.push({ t: "fila", izq: "Debe haber", der: pesos(c.efectivoEsperadoCentavos), negrita: true });
  if (t.efectivoContadoCentavos != null && c.diferenciaCentavos != null) {
    const d = c.diferenciaCentavos;
    bloques.push(
      { t: "fila", izq: "Contado", der: pesos(t.efectivoContadoCentavos), negrita: true },
      { t: "fila", izq: d === 0 ? "Cuadra" : d > 0 ? "SOBRA" : "FALTA", der: pesos(Math.abs(d)), negrita: true, grande: d !== 0 },
    );
  }

  if (c.movimientos?.length) {
    bloques.push({ t: "linea" }, { t: "texto", texto: "ENTRADAS Y SALIDAS", negrita: true });
    for (const m of c.movimientos) {
      bloques.push({ t: "fila", izq: `${hora(m.creadoEn)} ${m.motivo}`, der: pesos(m.tipo === "salida" ? -m.montoCentavos : m.montoCentavos) });
      bloques.push({ t: "texto", texto: `   ${m.empleado}` });
    }
  }

  if (c.descuentos?.cuentas) {
    const d = c.descuentos;
    bloques.push(
      { t: "linea" },
      { t: "texto", texto: "DESCUENTOS Y CORTESIAS", negrita: true },
      { t: "fila", izq: "Descuentos", der: pesos(d.descuentoCentavos) },
      { t: "fila", izq: "Cortesías", der: pesos(d.cortesiaCentavos) },
      { t: "fila", izq: `Total (${d.cuentas} cuenta${d.cuentas === 1 ? "" : "s"})`, der: pesos(d.descuentoCentavos + d.cortesiaCentavos), negrita: true },
    );
    for (const m of d.porMotivo) bloques.push({ t: "fila", izq: `   ${m.motivo} (${m.veces})`, der: pesos(m.montoCentavos) });
  }

  bloques.push(
    { t: "linea" },
    { t: "fila", izq: `Cancelaciones (${c.cancelaciones.cantidad})`, der: pesos(c.cancelaciones.montoCentavos) },
    { t: "fila", izq: `Pagos anulados (${c.anulados.cantidad})`, der: pesos(c.anulados.montoCentavos) },
  );
  if (c.abiertas && c.abiertas.cuentas > 0) {
    bloques.push({
      t: "texto",
      texto: `OJO: ${c.abiertas.cuentas} cuenta${c.abiertas.cuentas === 1 ? "" : "s"} abierta${c.abiertas.cuentas === 1 ? "" : "s"} sin cobrar (${pesos(c.abiertas.pendienteCentavos)})`,
      negrita: true,
    });
  }
  if (t.notas) bloques.push({ t: "texto", texto: `Notas: ${t.notas}` });
  if (c.pocoInventario?.length) {
    bloques.push({ t: "linea" }, { t: "texto", texto: "SE ESTA ACABANDO", negrita: true });
    for (const i of c.pocoInventario) bloques.push({ t: "fila", izq: i.nombre, der: `${cantidad(i.stock)} / ${cantidad(i.minimo)} ${i.unidad}` });
    bloques.push({ t: "texto", texto: "(hay / mínimo)", centrado: true });
  }
  bloques.push({ t: "linea" }, { t: "espacio" }, { t: "texto", texto: "Firma: ______________________" });
  return bloques;
}

// ---------- Aviso desde /backstage ('nota' sale en caja; 'aviso', en cocina) ----------

/** titulo: "AVISO"; las notas a caja de antes no lo traen. */
type ContenidoNota = { titulo?: string; texto: string; de: string; para: string | null; creadaEn: string };

function esContenidoNota(x: unknown): x is ContenidoNota {
  const c = x as ContenidoNota;
  return typeof c === "object" && c !== null && typeof c.texto === "string" && typeof c.de === "string" && typeof c.creadaEn === "string";
}

function plantillaNota(c: ContenidoNota, posibleDuplicado: boolean): Bloque[] {
  const bloques: Bloque[] = [];
  if (posibleDuplicado) bloques.push({ t: "aviso", texto: "POSIBLE DUPLICADO" });
  bloques.push({ t: "aviso", texto: c.titulo ?? "NOTA PARA CAJA" });
  if (c.para) bloques.push({ t: "texto", texto: `Para: ${c.para}`, negrita: true });
  bloques.push({ t: "espacio" }, { t: "texto", texto: c.texto, grande: true }, { t: "espacio" }, { t: "linea" });
  bloques.push({ t: "texto", texto: `De: ${c.de} · ${fechaHora(c.creadaEn)}` });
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
    case "bebidas":
      if (!esContenidoComanda(contenido)) throw new ErrorPermanente("contenido de bebidas inválido");
      return plantillaBebidas(contenido, posibleDuplicado);
    case "cambio":
      if (esContenidoTraspaso(contenido)) return plantillaTraspaso(contenido, posibleDuplicado);
      if (!esContenidoCancelacion(contenido)) throw new ErrorPermanente("contenido de cancelación inválido");
      return plantillaCancelacion(contenido, posibleDuplicado);
    case "cuenta":
      if (!esContenidoCuenta(contenido)) throw new ErrorPermanente("contenido de cuenta inválido");
      return plantillaCuenta(contenido, posibleDuplicado);
    case "corte":
      if (!esContenidoCorte(contenido)) throw new ErrorPermanente("contenido de corte inválido");
      return plantillaCorte(contenido, posibleDuplicado);
    case "nota":
    case "aviso":
      if (!esContenidoNota(contenido)) throw new ErrorPermanente("contenido de aviso inválido");
      return plantillaNota(contenido, posibleDuplicado);
    default:
      throw new ErrorPermanente(`no hay plantilla para el tipo '${tipo}'`);
  }
}
