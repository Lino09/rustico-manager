// Cálculos puros, sin servidor: días de negocio (con horario de verano) y descuentos.
// Importan el TypeScript directo (node --experimental-strip-types, lo pone `npm run probar`).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { before, test } from "node:test";

let f, d;
before(async () => {
  process.env.RESTAURANTE_TZ = "America/Mexico_City";
  process.env.RESTAURANTE_INICIO_DIA = "5";
  f = await import("../lib/fechas.ts");
  d = await import("../lib/descuentos-calculo.ts");
});

const utc = (y, m, dia, h, min = 0) => Date.UTC(y, m - 1, dia, h, min);

/** Corre un trozo de código con fechas.ts en otra zona horaria (la zona se lee al cargar el módulo). */
function enZona(zona, codigo) {
  const url = new URL("../lib/fechas.ts", import.meta.url).href;
  const salida = execFileSync(
    process.execPath,
    ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--input-type=module", "-e", `const f = await import(${JSON.stringify(url)}); console.log(JSON.stringify(${codigo}));`],
    { env: { ...process.env, RESTAURANTE_TZ: zona, RESTAURANTE_INICIO_DIA: "5" }, encoding: "utf8" },
  );
  return JSON.parse(salida);
}

test("día de negocio: lo de la madrugada cuenta para el día anterior (México, UTC−6)", () => {
  assert.equal(f.diaDeNegocio(utc(2026, 12, 3, 6, 30)), "2026-12-02", "00:30 del 3 → día 2");
  assert.equal(f.diaDeNegocio(utc(2026, 12, 3, 10, 59)), "2026-12-02", "04:59 → todavía el 2");
  assert.equal(f.diaDeNegocio(utc(2026, 12, 3, 11, 0)), "2026-12-03", "05:00 en punto → ya es el 3");
  assert.equal(f.diaDeNegocio("2026-12-04T05:00:00.000Z"), "2026-12-03", "23:00 del 3, como texto ISO");
  assert.equal(f.diaDeNegocio(utc(2027, 1, 1, 8)), "2026-12-31", "02:00 de año nuevo → último del año");
  assert.equal(f.inicioDelDia("2026-12-03"), utc(2026, 12, 3, 11));
});

test("rango de días: de las 5:00 del primero a las 5:00 del día después del último", () => {
  assert.deepEqual(f.rangoDeDias("2026-12-01", "2026-12-03"), {
    desdeIso: "2026-12-01T11:00:00.000Z",
    hastaIso: "2026-12-04T11:00:00.000Z",
  });
});

test("con horario de verano el día de negocio dura 23 o 25 horas (Nueva York)", () => {
  const r = enZona(
    "America/New_York",
    `{
      antes: f.inicioDelDia("2026-03-07"), cambio: f.inicioDelDia("2026-03-08"), despues: f.inicioDelDia("2026-03-09"),
      otono: f.inicioDelDia("2026-10-31"), finOtono: f.inicioDelDia("2026-11-01"),
      madrugada: f.diaDeNegocio(Date.UTC(2026, 2, 8, 8, 30)),
      hora: f.horaLocal("2026-07-01T16:00:00.000Z"),
    }`,
  );
  assert.equal(r.antes, utc(2026, 3, 7, 10), "5:00 EST = 10:00 UTC");
  assert.equal(r.cambio, utc(2026, 3, 8, 9), "5:00 EDT = 9:00 UTC");
  assert.equal(r.despues - r.cambio, 24 * 3_600_000);
  assert.equal(r.cambio - r.antes, 23 * 3_600_000, "el sábado del cambio dura 23 h");
  assert.equal(r.finOtono - r.otono, 25 * 3_600_000, "el sábado antes del regreso dura 25 h");
  assert.equal(r.madrugada, "2026-03-07", "04:30 EDT del domingo del cambio → sábado");
  assert.equal(r.hora, 12, "16:00 UTC en julio = 12:00 EDT");
});

test("la hora local (con el desfase guardado por cuarto de hora) es la misma que da Intl, en zonas raras y en los cambios de horario", () => {
  // Todo 2026, cada 7 minutos: el principio y el final de cada minuto revisado.
  const codigo = `(() => {
    const fmt = new Intl.DateTimeFormat("en-US", { timeZone: process.env.RESTAURANTE_TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const intl = (ms) => { const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return [+p.year, +p.month, +p.day, +p.hour, +p.minute, +p.second].join(","); };
    const propia = (ms) => { const p = f.partesLocales(ms); return [p.y, p.m, p.d, p.h, p.min, p.s].join(","); };
    let revisados = 0;
    const malos = [];
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 420_000)
      for (const x of [t, t + 59_999]) {
        revisados++;
        if (intl(x) !== propia(x)) malos.push([new Date(x).toISOString(), intl(x), propia(x)]);
      }
    return { revisados, malos: malos.slice(0, 5) };
  })()`;
  // Con horario de verano, con media hora (Terranova, Lord Howe cambia sólo 30 min) y con 45 min (Nepal, Chatham).
  for (const zona of ["America/Mexico_City", "America/New_York", "America/St_Johns", "Australia/Lord_Howe", "Asia/Kathmandu", "Pacific/Chatham"]) {
    const r = enZona(zona, codigo);
    assert.ok(r.revisados > 140_000, zona);
    assert.deepEqual(r.malos, [], `${zona}: la hora no coincide con Intl`);
  }
});

test("fechas: validar, sumar y restar días", () => {
  assert.ok(f.esFecha("2028-02-29"), "bisiesto");
  for (const mala of ["2026-02-29", "2026-13-01", "2026-1-01", "hoy", "2026-12-03T00:00"]) assert.ok(!f.esFecha(mala), mala);
  assert.equal(f.sumarDias("2026-12-31", 1), "2027-01-01");
  assert.equal(f.sumarDias("2026-03-01", -1), "2026-02-28");
  assert.equal(f.diasEntre("2026-12-01", "2027-01-01"), 31);
  assert.equal(f.fechaHoraLocal("2026-12-03T03:05:00.000Z"), "2026-12-02 21:05");
  assert.equal(f.fechaHoraLocal(null), "");
});

test("periodos con nombre", () => {
  const hoy = "2026-03-15";
  assert.deepEqual(f.fechasDePeriodo("hoy", hoy), { desde: hoy, hasta: hoy });
  assert.deepEqual(f.fechasDePeriodo("ayer", hoy), { desde: "2026-03-14", hasta: "2026-03-14" });
  assert.deepEqual(f.fechasDePeriodo("7dias", hoy), { desde: "2026-03-09", hasta: hoy }, "hoy y los 6 anteriores");
  assert.deepEqual(f.fechasDePeriodo("mes", hoy), { desde: "2026-03-01", hasta: hoy });
  assert.deepEqual(f.fechasDePeriodo("mesPasado", hoy), { desde: "2026-02-01", hasta: "2026-02-28" });
  assert.deepEqual(f.fechasDePeriodo("mesPasado", "2027-01-10"), { desde: "2026-12-01", hasta: "2026-12-31" }, "en enero, diciembre del año anterior");
  assert.deepEqual(f.fechasDePeriodo("7dias", "2027-01-03"), { desde: "2026-12-28", hasta: "2027-01-03" });
});

// ---------- Descuentos ----------

let sig = 0;
const fila = (tipo, extra) => ({
  id: ++sig, cuentaId: 1, tipo, porcentaje: null, montoFijoCentavos: null, lineaId: null, cantidad: null,
  motivo: "Prueba", empleado: "A", autorizo: "B", creadoEn: "2026-12-03T00:00:00Z", ...extra,
});
const lineas = [
  { id: 1, nombre: "Arrachera", precioUnitarioCentavos: 25000, cantidad: 2, cancelada: 0 },
  { id: 2, nombre: "Refresco", precioUnitarioCentavos: 3500, cantidad: 3, cancelada: 1 },
];
const bruto = 25000 * 2 + 3500 * 2; // 57000

test("descuentos: primero cortesías, luego porcentaje sobre lo que queda, al final montos", () => {
  const monto = fila("monto", { montoFijoCentavos: 5000 });
  const pct = fila("porcentaje", { porcentaje: 10 });
  const cortesia = fila("cortesia", { lineaId: 2, cantidad: 1 });
  const r = d.calcularDescuentos(bruto, [monto, pct, cortesia], lineas);
  const [m, p, c] = r.descuentos;
  assert.equal(c.montoCentavos, 3500, "un refresco gratis");
  assert.equal(p.montoCentavos, 5400, "10 % de 535 = 53.50 → a pesos enteros: 54");
  assert.equal(m.montoCentavos, 5000);
  assert.equal(r.descuentoCentavos, 3500 + 5400 + 5000);
  assert.deepEqual(r.descuentos.map((x) => x.id), [monto.id, pct.id, cortesia.id], "se devuelven en el orden en que se dieron");
  assert.equal(c.descripcion, "Cortesía: 1 Refresco");
  assert.equal(p.descripcion, "Descuento 10 %");
});

test("descuentos: nunca más que la cuenta, y el 100 % la deja exactamente en cero", () => {
  let r = d.calcularDescuentos(bruto, [fila("monto", { montoFijoCentavos: 999_999 })], lineas);
  assert.equal(r.descuentoCentavos, bruto);
  r = d.calcularDescuentos(12345, [fila("porcentaje", { porcentaje: 100 })], []);
  assert.equal(r.descuentoCentavos, 12345, "sin redondear a pesos");
  r = d.calcularDescuentos(bruto, [fila("monto", { montoFijoCentavos: 50000 }), fila("monto", { montoFijoCentavos: 50000 })], lineas);
  assert.deepEqual(r.descuentos.map((x) => x.montoCentavos), [50000, 7000], "el segundo sólo lo que quedaba");
});

test("cortesías: no pasan de las piezas que quedan (descontando canceladas y otras cortesías)", () => {
  const a = fila("cortesia", { lineaId: 2, cantidad: 1 });
  const b = fila("cortesia", { lineaId: 2, cantidad: 5 });
  const r = d.calcularDescuentos(bruto, [a, b], lineas);
  assert.deepEqual(r.descuentos.map((x) => x.montoCentavos), [3500, 3500], "quedan 2 refrescos: 1 + 1");
  const sinLinea = d.calcularDescuentos(bruto, [fila("cortesia", { lineaId: 99, cantidad: 1 })], lineas);
  assert.equal(sinLinea.descuentoCentavos, 0, "si el platillo ya no está, no descuenta");
});
