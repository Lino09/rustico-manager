// Admin → Historial: las cuentas de un día y sus tickets tal como se imprimieron (comandas,
// cancelaciones, cuentas, cortes), con las cuentas que se juntaron. Servidor e impresora propios.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { asegurarTurno, catalogo, entrar, esperar, impresoraDePrueba, pedir, servidorPropio, uuid } from "./ayuda.mjs";

let srv, imp, mesero, caja, admin, menu;
before(async () => {
  imp = await impresoraDePrueba();
  srv = await servidorPropio({ PRINTER_URL: imp.url });
  [mesero, caja, admin] = await Promise.all([entrar("Mesero Prueba", srv.url), entrar("Caja Prueba", srv.url), entrar("Admin Prueba", srv.url)]);
  await asegurarTurno(caja);
  menu = await catalogo(srv.url);
});
after(async () => {
  await srv?.cerrar();
  await imp?.apagar();
});

const texto = (t) => t.renglones.map((r) => r.texto).join("\n");
const tickets = (h) => h.linea.filter((x) => x.t === "ticket").map((x) => x.ticket);

let cuentaId, otraId, comandas;
test("una cuenta con dos rondas, una cancelación, otra cuenta juntada, la cuenta y el comprobante", async () => {
  const [a, b] = menu.productos.filter((p) => !p.grupos.length);
  const [m1, m2] = menu.mesas;
  const c1 = await pedir(mesero, m1.id, [{ productoId: a.id, cantidad: 2, notas: "sin cebolla" }]);
  const c2 = await pedir(mesero, m1.id, [{ productoId: b.id, cantidad: 2 }]);
  const c3 = await pedir(mesero, m2.id, [{ productoId: b.id, cantidad: 1 }]);
  cuentaId = c1.cuentaId;
  otraId = c3.cuentaId;
  comandas = [c1.id, c2.id, c3.id];
  assert.equal(c2.cuentaId, cuentaId);

  const cancelar = await caja.post("/api/comandas/acciones", {
    accion: "cancelar",
    envioId: uuid(),
    comandaId: c2.id,
    lineaId: c2.lineas[0].id,
    cantidad: 1,
    motivo: "Se equivoco",
    preparada: false,
  });
  assert.equal(cancelar.status, 200, JSON.stringify(cancelar.j));
  const juntar = await caja.post("/api/cuentas", { accion: "traspaso.juntar", envioId: uuid(), cuentaId, otraId });
  assert.equal(juntar.status, 200, JSON.stringify(juntar.j));

  assert.equal((await caja.post("/api/caja", { accion: "cuenta.imprimir", cuentaId })).status, 200);
  const cu = (await caja.get("/api/caja")).j.estado.cuentas.find((c) => c.id === cuentaId);
  const pago = await caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId, metodo: "efectivo", montoCentavos: cu.pendienteCentavos, propinaCentavos: 0 });
  assert.equal(pago.status, 200, JSON.stringify(pago.j));
  assert.equal((await caja.post("/api/caja", { accion: "cuenta.imprimir", cuentaId })).status, 200);
  // Comandas 3, cancelación 1, aviso de cambio de mesa al juntar, cuentas 2 (sin bebidas en el menú de prueba).
  await esperar(() => imp.trabajos.length >= 7, 8000, "los siete tickets");
});

test("el día lista las cuentas, con la que se juntó apuntando a la otra", async () => {
  const r = await admin.get("/api/historial");
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.fecha, r.j.hoy);
  const una = r.j.cuentas.find((c) => c.id === cuentaId);
  const otra = r.j.cuentas.find((c) => c.id === otraId);
  assert.equal(una.estado, "cerrada");
  assert.equal(una.pagadoCentavos, una.aPagarCentavos);
  assert.equal(una.mesero, "Mesero Prueba");
  assert.deepEqual(otra.unidaA, { id: cuentaId, nombre: una.nombre });
  assert.ok(r.j.cuentas.findIndex((c) => c.id === cuentaId) < r.j.cuentas.findIndex((c) => c.id === otraId), "en el orden en que se abrieron");

  const antes = await admin.get(`/api/historial?fecha=2020-01-01`);
  assert.equal(antes.status, 200);
  assert.deepEqual(antes.j.cuentas, []);
});

test("la cuenta trae sus tickets como se imprimieron, en orden, y el movimiento de juntar", async () => {
  // La impresora de mentira recibe el ticket antes de que la app lo anote como impreso.
  const r = await esperar(
    async () => {
      const x = await admin.get(`/api/historial?cuenta=${cuentaId}`);
      return x.status === 200 && tickets(x.j).every((t) => t.estado === "impreso") && x;
    },
    8000,
    "los tickets anotados como impresos",
  );
  const ts = tickets(r.j);
  assert.deepEqual(
    ts.map((t) => t.titulo),
    [
      `Comanda #${comandas[0]}`,
      `Comanda #${comandas[1]}`,
      `Comanda #${comandas[2]}`,
      `Cancelación #${comandas[1]}`,
      "Cambio de mesa",
      "Cuenta",
      "Comprobante de pago",
    ],
  );
  assert.ok(ts.every((t) => t.estado === "impreso" && t.impresoEn), "todos impresos");
  assert.deepEqual(
    ts.map((t) => t.impresora),
    ["cocina", "cocina", "cocina", "cocina", "cocina", "caja", "caja"],
  );

  // El papel: 48 columnas, la nota de cocina invertida y en grande, igual que lo que recibió la impresora.
  const comanda = ts[0];
  assert.ok(comanda.renglones.every((x) => x.texto.length <= (x.grande ? 24 : 48)));
  const nota = comanda.renglones.find((x) => /SIN CEBOLLA/i.test(x.texto));
  assert.ok(nota?.invertido && nota.grande, JSON.stringify(comanda.renglones));
  const impreso = imp.trabajos.find((t) => t.includes(`Comanda #${comandas[0]} `));
  assert.ok(impreso, "la impresora recibió la comanda");
  for (const x of comanda.renglones.filter((y) => /^[\x20-\x7e]+$/.test(y.texto.trim()) && y.texto.trim().length > 3))
    assert.ok(impreso.includes(x.texto.trim()), `"${x.texto.trim()}" no salió en la impresora`);

  assert.match(texto(ts[3]), /Se equivoco/);
  assert.match(texto(ts[4]), new RegExp(`De la comanda #${comandas[2]}`));
  assert.match(texto(ts[6]), /Pagó efectivo/);

  const mov = r.j.linea.find((x) => x.t === "movimiento").movimiento;
  assert.match(mov.texto, /^Se le juntó /);
  assert.equal(mov.otraCuentaId, otraId);
  assert.equal(mov.empleado, "Caja Prueba");
  assert.equal(r.j.cuenta.pagos[0].metodo, "Efectivo");
  const orden = r.j.linea.map((x) => (x.t === "ticket" ? x.ticket.creadoEn : x.movimiento.creadoEn));
  assert.deepEqual(orden, [...orden].sort());

  // La que se juntó: sin tickets propios, sólo el movimiento hacia la otra.
  const otra = await admin.get(`/api/historial?cuenta=${otraId}`);
  assert.equal(otra.status, 200);
  assert.deepEqual(tickets(otra.j), []);
  assert.equal(otra.j.cuenta.unidaA.id, cuentaId);
  assert.match(otra.j.linea[0].movimiento.texto, /^Se juntó con /);
});

test("el corte de caja sale en el día", async () => {
  const { j } = await caja.get("/api/caja");
  const r = await caja.post("/api/caja", { accion: "turno.cerrar", efectivoContadoCentavos: j.estado.resumen.efectivoEsperadoCentavos });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  await esperar(async () => (await admin.get("/api/historial")).j.cortes.some((t) => t.estado === "impreso"), 8000, "el corte impreso");
  const corte = (await admin.get("/api/historial")).j.cortes[0];
  assert.equal(corte.titulo, "Corte de caja");
  assert.equal(corte.impresora, "caja");
  assert.match(texto(corte), /Total ventas/);
});

test("sólo admin; fechas y cuentas inválidas", async () => {
  assert.equal((await mesero.get("/api/historial")).status, 403);
  assert.equal((await caja.get(`/api/historial?cuenta=${cuentaId}`)).status, 403);
  assert.equal((await admin.get("/api/historial?fecha=2026-13-40")).status, 400);
  assert.equal((await admin.get("/api/historial?cuenta=abc")).status, 400);
  assert.equal((await admin.get("/api/historial?cuenta=999999")).status, 404);
});
