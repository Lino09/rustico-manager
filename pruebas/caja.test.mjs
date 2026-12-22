// Caja: cuentas cobradas del turno, corregir un cobro de una cuenta ya pagada y reimprimir.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { asegurarTurno, catalogo, entrar, pedir, uuid } from "./ayuda.mjs";

let caja, mesero, menu;
before(async () => {
  [caja, mesero, menu] = await Promise.all([entrar("Caja Prueba"), entrar("Mesero Prueba"), catalogo()]);
  await asegurarTurno(caja);
});

const estado = async () => (await caja.get("/api/caja")).j.estado;
const cobrar = (cuentaId, montoCentavos, metodo = "tarjeta") =>
  caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId, metodo, montoCentavos, propinaCentavos: 0 });

test("un cobro equivocado de una cuenta ya pagada se corrige desde Cobradas", async () => {
  const platillo = menu.sencillos[0];
  const comanda = await pedir(mesero, menu.mesas[0].id, [{ productoId: platillo.id, cantidad: 2 }]);
  const total = platillo.precioCentavos * 2;

  // Se cobra todo con tarjeta: la cuenta se cierra sola y pasa a "cobradas".
  const pago = await cobrar(comanda.cuentaId, total, "tarjeta");
  assert.equal(pago.status, 200, JSON.stringify(pago.j));
  assert.equal(pago.j.pago.cuentaCerrada, true);
  let e = await estado();
  assert.ok(!e.cuentas.some((c) => c.id === comanda.cuentaId), "ya no está entre las abiertas");
  const cobrada = e.cobradas.find((c) => c.id === comanda.cuentaId);
  assert.ok(cobrada, "aparece en cobradas");
  assert.equal(cobrada.estado, "cerrada");
  assert.ok(cobrada.cerradaEn, "con la hora de cobro");
  assert.equal(cobrada.pagadoCentavos, total);

  // Fue en efectivo: se anula el pago y la cuenta se reabre con todo pendiente.
  const anular = await caja.post("/api/caja", { accion: "pago.anular", pagoId: pago.j.pago.pagoId, motivo: "Era efectivo" });
  assert.equal(anular.status, 200, JSON.stringify(anular.j));
  e = await estado();
  assert.ok(!e.cobradas.some((c) => c.id === comanda.cuentaId), "sale de cobradas");
  const reabierta = e.cuentas.find((c) => c.id === comanda.cuentaId);
  assert.equal(reabierta?.pagadoCentavos, 0, "vuelve a abiertas sin pagos");

  // Se cobra bien y el corte lo cuenta en efectivo, no en tarjeta.
  assert.equal((await cobrar(comanda.cuentaId, total, "efectivo")).status, 200);
  e = await estado();
  assert.ok(e.cobradas.some((c) => c.id === comanda.cuentaId));
  const porMetodo = Object.fromEntries(e.resumen.porMetodo.map((m) => [m.metodo, m.montoCentavos]));
  assert.ok(porMetodo.efectivo >= total);
  assert.equal(e.resumen.anulados.cantidad >= 1, true);
});

test("el comprobante de una cuenta ya cobrada se puede reimprimir", async () => {
  const platillo = menu.sencillos[1];
  const comanda = await pedir(mesero, menu.mesas[1].id, [{ productoId: platillo.id, cantidad: 1 }]);
  assert.equal((await cobrar(comanda.cuentaId, platillo.precioCentavos)).status, 200);
  const r = await caja.post("/api/caja", { accion: "cuenta.imprimir", cuentaId: comanda.cuentaId });
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

test("cobradas sólo muestra las del turno abierto, la más reciente primero", async () => {
  const e = await estado();
  assert.ok(e.cobradas.length >= 2);
  const horas = e.cobradas.map((c) => c.cerradaEn);
  assert.deepEqual(horas, [...horas].sort().reverse());
  assert.ok(e.cobradas.every((c) => c.estado === "cerrada"));
});

test("después del corte, cobradas queda vacía y no se puede abrir otra vez sin turno", async () => {
  const e = await estado();
  const cerrar = await caja.post("/api/caja", { accion: "turno.cerrar", efectivoContadoCentavos: e.resumen.efectivoEsperadoCentavos });
  assert.equal(cerrar.status, 200, JSON.stringify(cerrar.j));
  const despues = await estado();
  assert.equal(despues.turno, null);
  assert.deepEqual(despues.cobradas, []);
  await asegurarTurno(caja); // las siguientes pruebas cuentan con turno
});

test("cobradas viajan resumidas; la cuenta completa se pide aparte", async () => {
  const platillo = menu.sencillos[1];
  const comanda = await pedir(mesero, menu.mesas[1].id, [{ productoId: platillo.id, cantidad: 1 }], { tipo: "nueva", nombre: `Res ${uuid().slice(0, 4)}` });
  assert.equal((await cobrar(comanda.cuentaId, platillo.precioCentavos)).status, 200);
  const e = await estado();
  const resumida = e.cobradas.find((c) => c.id === comanda.cuentaId);
  assert.ok(resumida, "en cobradas");
  assert.equal(resumida.comandas, undefined, "sin rondas");
  assert.equal(resumida.pagadoCentavos, platillo.precioCentavos);
  assert.equal(resumida.pagos.length, 1);

  const r = await caja.get(`/api/caja?cuenta=${comanda.cuentaId}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.j.cuenta.comandas.map((c) => c.id), [comanda.id]);
  assert.equal(r.j.cuenta.comandas[0].lineas[0].nombre, platillo.nombre);
  assert.equal((await caja.get("/api/caja?cuenta=999999")).status, 404);
  assert.equal((await caja.get("/api/caja?cuenta=abc")).status, 404);
  assert.equal((await mesero.get(`/api/caja?cuenta=${comanda.cuentaId}`)).status, 403);
});
