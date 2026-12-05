// Descuentos y cortesías: cómo cambian lo que se cobra, quién los puede dar y cómo salen en el corte.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { asegurarTurno, catalogo, entrar, pedir, uuid } from "./ayuda.mjs";

let caja, mesero, menu, admin;
before(async () => {
  [caja, mesero, admin, menu] = await Promise.all([entrar("Caja Prueba"), entrar("Mesero Prueba"), entrar("Admin Prueba"), catalogo()]);
  await asegurarTurno(caja);
});

let n = 0;
/** Una cuenta aparte nueva (no se mezcla con las de otras pruebas) con lo pedido. */
async function cuentaCon(lineas) {
  const comanda = await pedir(mesero, menu.mesas[4].id, lineas, { tipo: "nueva", nombre: `Desc ${++n} ${Date.now() % 10000}` });
  return comanda;
}
const cuenta = async (id) => {
  const { j } = await caja.get("/api/caja");
  return [...j.estado.cuentas, ...j.estado.cobradas].find((c) => c.id === id);
};
const dar = (cliente, ruta, cuerpo) => cliente.post(ruta, { accion: "descuento.dar", envioId: uuid(), ...cuerpo });
const cobrar = (cuentaId, montoCentavos) =>
  caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId, metodo: "tarjeta", montoCentavos, propinaCentavos: 0 });

test("un porcentaje baja lo que se cobra y no se puede dar otro encima", async () => {
  const p = menu.sencillos[0];
  const c = await cuentaCon([{ productoId: p.id, cantidad: 3 }]);
  const total = p.precioCentavos * 3;

  const r = await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "porcentaje", porcentaje: 10, motivo: "Cliente frecuente" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const cu = await cuenta(c.cuentaId);
  const esperado = Math.round((total * 10) / 100 / 100) * 100;
  assert.equal(cu.totalCentavos, total, "el total de lo pedido no cambia");
  assert.equal(cu.descuentoCentavos, esperado);
  assert.equal(cu.aPagarCentavos, total - esperado);
  assert.equal(cu.pendienteCentavos, total - esperado);
  assert.equal(cu.descuentos[0].descripcion, "Descuento 10 %");
  assert.equal(cu.descuentos[0].autorizo, "Caja Prueba");

  const otro = await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "porcentaje", porcentaje: 5, motivo: "Cliente frecuente" });
  assert.equal(otro.status, 409);

  // Una ronda más: el porcentaje también la cubre.
  await pedir(mesero, menu.mesas[4].id, [{ productoId: p.id, cantidad: 1 }], { tipo: "existente", id: c.cuentaId });
  const despues = await cuenta(c.cuentaId);
  assert.equal(despues.descuentoCentavos, Math.round((p.precioCentavos * 4 * 10) / 100 / 100) * 100);

  // Se cobra lo que queda (no el total) y la cuenta se cierra.
  const pago = await cobrar(c.cuentaId, despues.pendienteCentavos);
  assert.equal(pago.status, 200, JSON.stringify(pago.j));
  assert.equal(pago.j.pago.cuentaCerrada, true);
});

test("no se puede cobrar el total de antes del descuento", async () => {
  const p = menu.sencillos[1];
  const c = await cuentaCon([{ productoId: p.id, cantidad: 2 }]);
  assert.equal((await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "monto", montoCentavos: 5000, motivo: "Tardó demasiado" })).status, 200);
  const r = await cobrar(c.cuentaId, p.precioCentavos * 2);
  assert.equal(r.status, 409);
  assert.equal(r.j.pendienteCentavos, p.precioCentavos * 2 - 5000);
});

test("un monto mayor a lo que falta se rechaza", async () => {
  const p = menu.sencillos[0];
  const c = await cuentaCon([{ productoId: p.id, cantidad: 1 }]);
  const r = await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "monto", montoCentavos: p.precioCentavos + 100, motivo: "Error de cocina" });
  assert.equal(r.status, 409);
});

test("cortesía de un platillo: sólo las piezas que hay y se ajusta si se cancela una", async () => {
  const [a, b] = menu.sencillos;
  const c = await cuentaCon([
    { productoId: a.id, cantidad: 2 },
    { productoId: b.id, cantidad: 1 },
  ]);
  const lineaA = c.lineas.find((l) => l.productoId === a.id);

  assert.equal((await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "cortesia", lineaId: lineaA.id, cantidad: 3, motivo: "Cortesía de la casa" })).status, 409);
  const r = await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "cortesia", lineaId: lineaA.id, cantidad: 2, motivo: "Cortesía de la casa" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  let cu = await cuenta(c.cuentaId);
  assert.equal(cu.descuentoCentavos, a.precioCentavos * 2);
  assert.equal(cu.pendienteCentavos, b.precioCentavos);
  assert.equal((await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "cortesia", lineaId: lineaA.id, cantidad: 1, motivo: "Otra vez" })).status, 409, "ya no quedan piezas sin cortesía");

  // Se cancela una de las dos: la cortesía baja a una sola (no queda saldo negativo).
  const cancelar = await caja.post("/api/comandas/acciones", { accion: "cancelar", envioId: uuid(), comandaId: c.id, lineaId: lineaA.id, cantidad: 1, motivo: "Se acabó" });
  assert.equal(cancelar.status, 200, JSON.stringify(cancelar.j));
  cu = await cuenta(c.cuentaId);
  assert.equal(cu.descuentoCentavos, a.precioCentavos);
  assert.equal(cu.pendienteCentavos, b.precioCentavos);

  // El ticket sale con el subtotal y la cortesía.
  assert.equal((await caja.post("/api/caja", { accion: "cuenta.imprimir", cuentaId: c.cuentaId })).status, 200);
});

test("el mesero necesita el PIN de caja o admin", async () => {
  const p = menu.sencillos[0];
  const c = await cuentaCon([{ productoId: p.id, cantidad: 2 }]);
  const cuerpo = { cuentaId: c.cuentaId, tipo: "monto", montoCentavos: 1000, motivo: "Cliente frecuente" };

  let r = await dar(mesero, "/api/cuentas", cuerpo);
  assert.equal(r.status, 403);
  assert.equal(r.j.pideAutorizacion, true);

  r = await dar(mesero, "/api/cuentas", { ...cuerpo, autoriza: { empleadoId: caja.empleado.id, pin: "000000" } });
  assert.equal(r.status, 403);
  assert.equal(r.j.autorizacion, true, "PIN equivocado");

  r = await dar(mesero, "/api/cuentas", { ...cuerpo, autoriza: { empleadoId: mesero.empleado.id, pin: "123412" } });
  assert.equal(r.status, 403, "otro mesero no puede autorizar");

  r = await dar(mesero, "/api/cuentas", { ...cuerpo, autoriza: { empleadoId: caja.empleado.id, pin: "567856" } });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const cu = await cuenta(c.cuentaId);
  assert.equal(cu.descuentoCentavos, 1000);
  assert.equal(cu.descuentos[0].empleado, "Mesero Prueba");
  assert.equal(cu.descuentos[0].autorizo, "Caja Prueba");

  // El mesero no puede quitarlo (la ruta de caja no lo deja entrar).
  assert.equal((await mesero.post("/api/caja", { accion: "descuento.quitar", descuentoId: cu.descuentos[0].id })).status, 403);
});

test("un reintento con el mismo envío no da el descuento dos veces", async () => {
  const p = menu.sencillos[0];
  const c = await cuentaCon([{ productoId: p.id, cantidad: 2 }]);
  const cuerpo = { accion: "descuento.dar", envioId: uuid(), cuentaId: c.cuentaId, tipo: "monto", montoCentavos: 1000, motivo: "Cliente frecuente" };
  assert.equal((await caja.post("/api/caja", cuerpo)).status, 200);
  assert.equal((await caja.post("/api/caja", cuerpo)).status, 200);
  assert.equal((await cuenta(c.cuentaId)).descuentoCentavos, 1000);
});

test("con un pago parcial, el descuento no puede dejar la cuenta pagada de más", async () => {
  const p = menu.sencillos[0];
  const c = await cuentaCon([{ productoId: p.id, cantidad: 2 }]);
  const total = p.precioCentavos * 2;
  assert.equal((await cobrar(c.cuentaId, total - 1000)).status, 200);
  const r = await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "porcentaje", porcentaje: 50, motivo: "Error de cocina" });
  assert.equal(r.status, 409, JSON.stringify(r.j));
  assert.equal((await cuenta(c.cuentaId)).descuentos.length, 0, "no quedó nada a medias");
  // Uno que sí cabe: la cuenta queda sin nada que cobrar.
  assert.equal((await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "monto", montoCentavos: 1000, motivo: "Error de cocina" })).status, 200);
  assert.equal((await cuenta(c.cuentaId)).pendienteCentavos, 0);
  assert.equal((await caja.post("/api/caja", { accion: "cuenta.cerrar", cuentaId: c.cuentaId })).status, 200);
});

test("quitar un descuento regresa el saldo; en una cuenta cerrada ya no se puede", async () => {
  const p = menu.sencillos[0];
  const c = await cuentaCon([{ productoId: p.id, cantidad: 1 }]);
  await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "monto", montoCentavos: 1000, motivo: "Por error" });
  let cu = await cuenta(c.cuentaId);
  const r = await caja.post("/api/caja", { accion: "descuento.quitar", descuentoId: cu.descuentos[0].id });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  cu = await cuenta(c.cuentaId);
  assert.equal(cu.descuentos.length, 0);
  assert.equal(cu.pendienteCentavos, p.precioCentavos);

  await dar(admin, "/api/caja", { cuentaId: c.cuentaId, tipo: "monto", montoCentavos: 500, motivo: "Cliente frecuente" });
  cu = await cuenta(c.cuentaId);
  await cobrar(c.cuentaId, cu.pendienteCentavos);
  assert.equal((await caja.post("/api/caja", { accion: "descuento.quitar", descuentoId: cu.descuentos[0].id })).status, 409);
});

test("comida del personal: cortesía completa, se cierra sin pago y sale en cobradas y en el corte", async () => {
  const p = menu.sencillos[1];
  const c = await cuentaCon([{ productoId: p.id, cantidad: 1 }]);
  await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "porcentaje", porcentaje: 100, motivo: "Personal" });
  assert.equal((await cuenta(c.cuentaId)).pendienteCentavos, 0);
  assert.equal((await dar(caja, "/api/caja", { cuentaId: c.cuentaId, tipo: "monto", montoCentavos: 100, motivo: "Personal" })).status, 409, "ya no falta nada");
  const cerrar = await caja.post("/api/caja", { accion: "cuenta.cerrar", cuentaId: c.cuentaId });
  assert.equal(cerrar.status, 200, JSON.stringify(cerrar.j));

  const { j } = await caja.get("/api/caja");
  const cobrada = j.estado.cobradas.find((x) => x.id === c.cuentaId);
  assert.ok(cobrada, "aparece en cobradas aunque no tenga pagos");
  assert.equal(cobrada.estado, "cerrada");
  const d = j.estado.resumen.descuentos;
  assert.ok(d.cuentas >= 1);
  const personal = d.porMotivo.find((m) => m.motivo === "Personal");
  assert.ok(personal && personal.montoCentavos >= p.precioCentavos);
});

test("el corte separa descuentos y cortesías", async () => {
  const { j } = await caja.get("/api/caja");
  const d = j.estado.resumen.descuentos;
  assert.ok(d.descuentoCentavos > 0);
  assert.ok(d.porMotivo.length >= 2);
  const suma = d.porMotivo.reduce((s, m) => s + m.montoCentavos, 0);
  assert.equal(suma, d.descuentoCentavos + d.cortesiaCentavos);
});
