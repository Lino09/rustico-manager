// Dos impresoras: comandas en cocina (PRINTER_URL), cuentas y cortes en caja (PRINTER_CAJA_URL).
// Cada una tiene su cola: si una se apaga, la otra sigue imprimiendo.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { asegurarTurno, catalogo, entrar, esperar, impresoraDePrueba, pedir, servidorPropio } from "./ayuda.mjs";

let cocina, caja, srv, cajero, mesero, menu;
before(async () => {
  [cocina, caja] = await Promise.all([impresoraDePrueba(), impresoraDePrueba()]);
  srv = await servidorPropio({ PRINTER_URL: cocina.url, PRINTER_CAJA_URL: caja.url });
  [cajero, mesero, menu] = await Promise.all([entrar("Caja Prueba", srv.url), entrar("Mesero Prueba", srv.url), catalogo(srv.url)]);
  await asegurarTurno(cajero, 100_000);
});
after(async () => {
  await srv?.cerrar();
  await cocina?.apagar();
  await caja?.apagar();
});

const comandaEn = (imp, id) => imp.trabajos.some((t) => t.includes(`Comanda #${id} `));
const cuentasEn = (imp) => imp.trabajos.filter((t) => t.includes("Gracias por su visita")).length;
const salud = async () => (await fetch(`${srv.url}/api/salud`)).json();

test("comandas salen en cocina; la cuenta, en caja, y el mesero sabe que tiene que ir por ella", async () => {
  const [a] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[0].id, [{ productoId: a.id, cantidad: 1 }]);
  await esperar(() => comandaEn(cocina, c.id), 5000, "la comanda en cocina");

  const r = await mesero.post("/api/cuentas", { accion: "imprimir", cuentaId: c.cuentaId });
  assert.equal(r.status, 200);
  assert.equal(r.j.enCaja, true);
  await esperar(() => cuentasEn(caja) === 1, 5000, "la cuenta en caja");

  assert.equal(caja.trabajos.filter((t) => t.includes("Comanda #")).length, 0, "ninguna comanda en caja");
  assert.equal(cuentasEn(cocina), 0, "ninguna cuenta en cocina");
  const s = await salud();
  assert.deepEqual([s.impresora.ok, s.impresoraCaja.ok, s.impresoraCaja.configurada], [true, true, true]);
});

test("con la de caja apagada, cocina sigue imprimiendo y la cuenta espera hasta que vuelve", async () => {
  await caja.apagar();
  const [, b] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[1].id, [{ productoId: b.id, cantidad: 1 }]);
  assert.equal((await mesero.post("/api/cuentas", { accion: "imprimir", cuentaId: c.cuentaId })).status, 200);

  const s = await esperar(async () => {
    const e = await salud();
    return !e.impresoraCaja.ok && e;
  }, 5000, "que la app note que la de caja no responde");
  assert.match(s.impresoraCaja.error, /apagada o desconectada/);
  assert.equal(s.impresora.ok, true, "la de cocina sigue bien");

  // Una comanda nueva sale en cocina aunque la cuenta de antes siga atorada en caja.
  const d = await pedir(mesero, menu.mesas[2].id, [{ productoId: b.id, cantidad: 1 }]);
  await esperar(() => comandaEn(cocina, d.id), 5000, "la comanda en cocina con caja apagada");
  assert.equal(cuentasEn(caja), 1, "la segunda cuenta todavía no sale");
  assert.equal(cuentasEn(cocina), 0, "y no se va a cocina");

  await caja.prender();
  await esperar(() => cuentasEn(caja) === 2, 15_000, "que salga la cuenta al prender la de caja");
  await esperar(async () => (await salud()).impresoraCaja.ok, 5000, "que la app vea que volvió");
});

test("el corte de caja sale en caja", async () => {
  const e = (await cajero.get("/api/caja")).j.estado;
  for (const cu of e.cuentas) {
    // Cobrar lo abierto para poder cerrar.
    if (cu.pendienteCentavos > 0) {
      await cajero.post("/api/caja", { accion: "pago.registrar", envioId: crypto.randomUUID(), cuentaId: cu.id, metodo: "efectivo", montoCentavos: cu.pendienteCentavos, propinaCentavos: 0 });
    }
  }
  const resumen = (await cajero.get("/api/caja")).j.estado.resumen;
  const r = await cajero.post("/api/caja", { accion: "turno.cerrar", efectivoContadoCentavos: resumen.efectivoEsperadoCentavos });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  await esperar(() => caja.trabajos.some((t) => t.includes("CORTE DE CAJA")), 5000, "el corte en caja");
  assert.ok(!cocina.trabajos.some((t) => t.includes("CORTE DE CAJA")), "no en cocina");
});

test("la misma impresora escrita de otra forma en PRINTER_CAJA_URL cuenta como una sola", async () => {
  const una = await impresoraDePrueba();
  const otro = await servidorPropio({ PRINTER_URL: una.url, PRINTER_CAJA_URL: `${una.url.replace(/:\d+$/, "")}:${una.puerto}/` });
  try {
    const s = await (await fetch(`${otro.url}/api/salud`)).json();
    assert.equal(s.impresoraCaja, null, "no se abren dos colas peleándose la misma impresora");
    const [m, menu2] = await Promise.all([entrar("Mesero Prueba", otro.url), catalogo(otro.url)]);
    const c = await pedir(m, menu2.mesas[0].id, [{ productoId: menu2.sencillos[0].id, cantidad: 1 }]);
    const r = await m.post("/api/cuentas", { accion: "imprimir", cuentaId: c.cuentaId });
    assert.equal(r.j.enCaja, false, "al mesero no se le dice que vaya a caja");
    await esperar(() => comandaEn(una, c.id) && cuentasEn(una) === 1, 5000, "comanda y cuenta en la única impresora");
  } finally {
    await otro.cerrar();
    await una.apagar();
  }
});
