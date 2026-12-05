// Reportes de ventas: lo que suma un periodo, quién los puede ver, el corte de un turno y las hojas CSV.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { asegurarTurno, catalogo, entrar, pedir, URL_BASE, uuid } from "./ayuda.mjs";

let caja, mesero, admin, menu;
before(async () => {
  [caja, mesero, admin, menu] = await Promise.all([entrar("Caja Prueba"), entrar("Mesero Prueba"), entrar("Admin Prueba"), catalogo()]);
  await asegurarTurno(caja);
});

const reporte = async (q = "periodo=hoy") => {
  const r = await admin.get(`/api/reportes?${q}`);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return r.j.reporte;
};
const platillo = (rep, id) => rep.platillos.find((p) => p.productoId === id) ?? { cantidad: 0, importeCentavos: 0 };
const mesero_ = (rep) => rep.meseros.find((m) => m.mesero === "Mesero Prueba") ?? { comandas: 0, importeCentavos: 0 };
const metodo = (rep, m) => rep.porMetodo.find((x) => x.metodo === m);

/** Día del restaurante según la hora de México y el inicio a las 5:00 (lo que usa `npm run probar`). */
function diaEsperado(ms = Date.now()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Mexico_City", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  );
  const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day) - (+p.hour < 5 ? 86_400_000 : 0));
  return d.toISOString().slice(0, 10);
}
const menosDias = (f, n) => new Date(Date.parse(`${f}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** Una cuenta aparte con 2 de un platillo y 1 de otro, 10 % de descuento, cobrada con tarjeta y propina. */
async function ventaCompleta(nombre = `Reporte ${Date.now() % 100000}`) {
  const [a, b] = menu.sencillos;
  const comanda = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 2 }, { productoId: b.id, cantidad: 1 }], { tipo: "nueva", nombre });
  const bruto = a.precioCentavos * 2 + b.precioCentavos;
  let r = await caja.post("/api/caja", { accion: "descuento.dar", envioId: uuid(), cuentaId: comanda.cuentaId, tipo: "porcentaje", porcentaje: 10, motivo: "Cliente frecuente" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const { j } = await caja.get("/api/caja");
  const cuenta = j.estado.cuentas.find((c) => c.id === comanda.cuentaId);
  r = await caja.post("/api/caja", {
    accion: "pago.registrar", envioId: uuid(), cuentaId: comanda.cuentaId, metodo: "tarjeta", montoCentavos: cuenta.pendienteCentavos, propinaCentavos: 1_000,
  });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return { a, b, bruto, cobrado: cuenta.pendienteCentavos, descuento: cuenta.descuentoCentavos, cuentaId: comanda.cuentaId, turnoId: j.estado.turno.id };
}

test("sólo admin ve los reportes", async () => {
  assert.equal((await caja.get("/api/reportes")).status, 403);
  assert.equal((await mesero.get("/api/reportes/csv?tipo=pagos")).status, 403);
  assert.equal((await fetch(`${URL_BASE}/api/reportes`)).status, 401);
  assert.equal((await fetch(`${URL_BASE}/api/reportes/csv?tipo=pagos`)).status, 401);
});

test("rechaza periodos y fechas inválidos", async () => {
  for (const q of ["periodo=siempre", "desde=2026-02-30", "desde=2026-12-05&hasta=2026-12-01", "desde=2024-01-01&hasta=2025-12-31"]) {
    const r = await admin.get(`/api/reportes?${q}`);
    assert.equal(r.status, 400, `${q}: ${JSON.stringify(r.j)}`);
  }
  assert.equal((await admin.get("/api/reportes/csv?tipo=todo")).status, 400);
});

test("hoy es el día del restaurante y los periodos se cuentan desde él", async () => {
  const hoy = diaEsperado();
  const r = await reporte();
  assert.equal(r.hoy, hoy);
  assert.deepEqual([r.desde, r.hasta], [hoy, hoy]);
  assert.equal(r.horaInicioDia, 5);
  assert.deepEqual(r.porDia, [], "un solo día no lleva desglose por día");

  const ayer = await reporte("periodo=ayer");
  assert.deepEqual([ayer.desde, ayer.hasta], [menosDias(hoy, 1), menosDias(hoy, 1)]);
  assert.equal(ayer.enCurso, null, "ayer no tiene cuentas en curso");

  const semana = await reporte("periodo=7dias");
  assert.deepEqual([semana.desde, semana.hasta], [menosDias(hoy, 6), hoy]);
  assert.equal(semana.porDia.length, 7);
  assert.equal(semana.porDia.at(-1).fecha, hoy);
  assert.equal(semana.porDia.reduce((s, d) => s + d.ventasCentavos, 0), semana.ventasCentavos);

  const mes = await reporte("periodo=mes");
  assert.equal(mes.desde, `${hoy.slice(0, 8)}01`);
});

test("una venta suma a ventas, propinas, descuentos, platillos, mesero y turno", async () => {
  const antes = await reporte();
  const v = await ventaCompleta();
  const despues = await reporte();

  assert.equal(despues.ventasCentavos, antes.ventasCentavos + v.cobrado);
  assert.equal(despues.propinasCentavos, antes.propinasCentavos + 1_000);
  assert.equal(metodo(despues, "tarjeta").montoCentavos, metodo(antes, "tarjeta").montoCentavos + v.cobrado);
  assert.equal(metodo(despues, "tarjeta").pagos, metodo(antes, "tarjeta").pagos + 1);
  assert.equal(despues.cuentas, antes.cuentas + 1);
  assert.equal(despues.descuentos.descuentoCentavos, antes.descuentos.descuentoCentavos + v.descuento);
  assert.ok(despues.descuentos.porMotivo.some((m) => m.motivo === "Cliente frecuente"));

  assert.equal(platillo(despues, v.a.id).cantidad, platillo(antes, v.a.id).cantidad + 2);
  assert.equal(platillo(despues, v.a.id).importeCentavos, platillo(antes, v.a.id).importeCentavos + v.a.precioCentavos * 2);
  assert.equal(platillo(despues, v.b.id).cantidad, platillo(antes, v.b.id).cantidad + 1);
  assert.equal(mesero_(despues).importeCentavos, mesero_(antes).importeCentavos + v.bruto);
  assert.equal(mesero_(despues).comandas, mesero_(antes).comandas + 1);
  assert.ok(despues.porHora.reduce((s, h) => s + h.comandas, 0) >= 1);

  const turno = despues.turnos.find((t) => t.id === v.turnoId);
  assert.ok(turno, "el turno abierto sale en la lista");
  assert.equal(turno.cerradoEn, null);
  assert.equal(turno.diferenciaCentavos, null);
  assert.equal(despues.enCurso.turnoAbierto, true);
  assert.equal(despues.ticketPromedioCentavos > 0, true);
});

test("un platillo cancelado no cuenta como pedido", async () => {
  const [a] = menu.sencillos;
  const antes = await reporte();
  const comanda = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 3 }], { tipo: "nueva", nombre: `Cancela ${Date.now() % 10000}` });
  const r = await caja.post("/api/comandas/acciones", {
    accion: "cancelar", envioId: uuid(), comandaId: comanda.id, lineaId: comanda.lineas[0].id, cantidad: 1, motivo: "Error al pedir",
  });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const despues = await reporte();
  assert.equal(platillo(despues, a.id).cantidad, platillo(antes, a.id).cantidad + 2);
  assert.equal(despues.cancelaciones.cantidad, antes.cancelaciones.cantidad + 1);
  assert.equal(despues.cancelaciones.montoCentavos, antes.cancelaciones.montoCentavos + a.precioCentavos);
  assert.equal(despues.enCurso.cuentas, antes.enCurso.cuentas + 1, "la cuenta sigue abierta");
});

test("el corte de un turno se consulta por su número", async () => {
  const { j } = await caja.get("/api/caja");
  const r = await admin.get(`/api/reportes?turno=${j.estado.turno.id}`);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.corte.turno.id, j.estado.turno.id);
  assert.ok(r.j.corte.abiertas, "un turno abierto trae sus cuentas abiertas");
  assert.equal((await admin.get("/api/reportes?turno=999999")).status, 404);
  assert.equal((await admin.get("/api/reportes?turno=abc")).status, 400);
});

/** Descarga un CSV y lo parte en renglones y celdas (sin comillas anidadas complicadas). */
async function csv(tipo, q = "periodo=hoy") {
  const { cookie } = await sesionAdmin();
  const res = await fetch(`${URL_BASE}/api/reportes/csv?tipo=${tipo}&${q}`, { headers: { cookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /^text\/csv/);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // fetch().text() se come el BOM; Excel lo necesita para leer acentos y ñ.
  const texto = (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? "\uFEFF" : "") + new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes.subarray(bytes[0] === 0xef ? 3 : 0));
  return { texto, disposicion: res.headers.get("content-disposition"), filas: texto.replace(/^﻿/, "").trim().split("\r\n").map(partir) };
}
function partir(linea) {
  const celdas = [];
  let actual = "", comillas = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i];
    if (comillas) {
      if (ch === '"' && linea[i + 1] === '"') {
        actual += '"';
        i++;
      } else if (ch === '"') comillas = false;
      else actual += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === ",") {
      celdas.push(actual);
      actual = "";
    } else actual += ch;
  }
  celdas.push(actual);
  return celdas;
}
let galleta;
async function sesionAdmin() {
  if (galleta) return galleta;
  const { empleados } = await (await fetch(`${URL_BASE}/api/empleados`)).json();
  const e = empleados.find((x) => x.nombre === "Admin Prueba");
  const r = await fetch(`${URL_BASE}/api/sesion`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empleadoId: e.id, pin: "999999" }) });
  galleta = { cookie: r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
  return galleta;
}

test("las hojas CSV traen lo cobrado, con nombre de archivo y acentos para Excel", async () => {
  const v = await ventaCompleta("=1+1 Ana, \"la de rojo\"");
  const hoy = diaEsperado();

  const pagos = await csv("pagos");
  assert.ok(pagos.texto.startsWith("﻿Pago,Fecha,Turno,Cuenta,Mesa"), "BOM y encabezados");
  assert.equal(pagos.disposicion, `attachment; filename="rustico-pagos-${hoy}.csv"`);
  const pago = pagos.filas.find((f) => f[3] === String(v.cuentaId));
  assert.ok(pago, "el pago de la cuenta está en la hoja");
  assert.equal(pago[6], "Tarjeta");
  assert.equal(pago[7], String(v.cobrado / 100));
  assert.equal(pago[8], "10");
  assert.equal(pago[11], "no");

  const cuentas = await csv("cuentas");
  const cuenta = cuentas.filas.find((f) => f[0] === String(v.cuentaId));
  assert.equal(cuenta[2], "'=1+1 Ana, \"la de rojo\"", "un nombre que parece fórmula se escribe como texto, con comas y comillas intactas");
  assert.equal(cuenta[7], String(v.bruto / 100), "subtotal");
  assert.equal(cuenta[8], String(v.descuento / 100), "descuentos");
  assert.equal(cuenta[12 + 1], String(v.cobrado / 100), "pagado con tarjeta");

  const platillos = await csv("platillos");
  assert.deepEqual(platillos.filas[0], ["Platillo", "Categoría", "Cantidad", "Importe"]);
  assert.ok(platillos.filas.some((f) => f[0] === v.a.nombre && Number(f[2]) >= 2));

  const descuentos = await csv("descuentos");
  assert.ok(descuentos.filas.some((f) => f[1] === String(v.cuentaId) && f[3] === "Porcentaje" && f[5] === "Cliente frecuente" && f[7] === "Caja Prueba"));

  const cortes = await csv("cortes");
  const corte = cortes.filas.find((f) => f[0] === String(v.turnoId));
  assert.ok(corte, "el turno está en la hoja de cortes");
  assert.equal(corte[3], "", "sigue abierto: sin fecha de cierre");

  const semana = await csv("pagos", `desde=${menosDias(hoy, 6)}&hasta=${hoy}`);
  assert.equal(semana.disposicion, `attachment; filename="rustico-pagos-${menosDias(hoy, 6)}_a_${hoy}.csv"`);
  assert.ok(semana.filas.length >= pagos.filas.length);

  for (const tipo of ["cancelaciones", "efectivo"]) assert.ok((await csv(tipo)).filas.length >= 1, tipo);
});
