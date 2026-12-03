// Pasar platillos entre cuentas, cambiar de mesa y juntar cuentas.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { asegurarTurno, catalogo, entrar, pedir, uuid } from "./ayuda.mjs";

let caja, mesero, admin, menu;
before(async () => {
  [caja, mesero, admin, menu] = await Promise.all([entrar("Caja Prueba"), entrar("Mesero Prueba"), entrar("Admin Prueba"), catalogo()]);
  await asegurarTurno(caja);
});

let n = 0;
const aparte = () => ({ tipo: "nueva", nombre: `Tras ${++n} ${Date.now() % 10000}` });
const abiertas = async () => (await caja.get("/api/caja")).j.estado.cuentas;
const cuenta = async (id) => (await abiertas()).find((c) => c.id === id);
const mover = (cliente, cuerpo) => cliente.post("/api/cuentas", { envioId: uuid(), ...cuerpo });
const lineaDe = (cu, productoId) => cu.comandas.flatMap((c) => c.lineas).find((l) => l.productoId === productoId);

test("pasar una pieza a una cuenta aparte nueva: se parte la línea y queda como ronda pasada", async () => {
  const [a, b] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 3 }, { productoId: b.id, cantidad: 1 }], aparte());
  const la = c.lineas.find((l) => l.productoId === a.id);

  const r = await mover(mesero, { accion: "traspaso.platillos", cuentaId: c.cuentaId, destino: { tipo: "nueva", nombre: "Juan" }, items: [{ lineaId: la.id, cantidad: 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const juan = await cuenta(r.j.cuentaId);
  assert.equal(juan.nombre, "Juan");
  assert.equal(juan.mesaId, menu.mesas[4].id);
  assert.equal(juan.totalCentavos, a.precioCentavos);
  assert.equal(juan.comandas.length, 1);
  assert.equal(juan.comandas[0].origenComandaId, c.id, "apunta a la comanda de cocina");
  assert.equal(juan.comandas[0].listaEn, null, "sigue pendiente como la original");

  const orig = await cuenta(c.cuentaId);
  assert.equal(orig.totalCentavos, a.precioCentavos * 2 + b.precioCentavos);
  assert.equal(lineaDe(orig, a.id).cantidad, 2);

  // Cocina marca lista la original: la ronda pasada también.
  assert.equal((await caja.post("/api/comandas/acciones", { accion: "lista", comandaId: c.id, lista: true })).status, 200);
  assert.ok((await cuenta(juan.id)).comandas[0].listaEn, "la ronda pasada quedó lista");
});

test("pasar todo lo que queda de una ronda mueve la comanda entera y la cuenta vacía se libera", async () => {
  const [a] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 2 }], aparte());
  const destino = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 1 }], aparte());
  const r = await mover(caja, {
    accion: "traspaso.platillos",
    cuentaId: c.cuentaId,
    destino: { tipo: "existente", id: destino.cuentaId },
    items: [{ lineaId: c.lineas[0].id, cantidad: 2 }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const d = await cuenta(destino.cuentaId);
  assert.deepEqual(d.comandas.map((x) => x.id).sort(), [c.id, destino.id].sort(), "la misma comanda, no una copia");
  assert.equal(d.totalCentavos, a.precioCentavos * 3);
  assert.equal(await cuenta(c.cuentaId), undefined, "la cuenta original se cerró sola");
});

test("el inventario se reparte bien entre las dos partes de una línea", async () => {
  const p = menu.sencillos[3];
  let r = await admin.post("/api/inventario", { accion: "insumo.guardar", nombre: "Insumo traspaso", unidad: "g", minimo: 0 });
  const insumoId = r.j.estado.insumos.find((i) => i.nombre === "Insumo traspaso").id;
  await admin.post("/api/inventario", { accion: "compra", insumoId, cantidad: 1000 });
  await admin.post("/api/inventario", { accion: "receta.guardar", productoId: p.id, items: [{ insumoId, cantidad: 100 }] });
  const stock = async () => (await admin.get("/api/inventario")).j.estado.insumos.find((i) => i.id === insumoId).stock;

  const c = await pedir(mesero, menu.mesas[4].id, [{ productoId: p.id, cantidad: 3 }], aparte());
  assert.equal(await stock(), 700);
  r = await mover(mesero, { accion: "traspaso.platillos", cuentaId: c.cuentaId, destino: { tipo: "nueva", nombre: "Ana" }, items: [{ lineaId: c.lineas[0].id, cantidad: 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(await stock(), 700, "pasar no gasta ni devuelve nada");

  // Se cancela la pieza pasada (cocina no la ha terminado): regresa exactamente una pieza.
  const ana = await cuenta(r.j.cuentaId);
  const cancelar = (comandaId, lineaId) =>
    caja.post("/api/comandas/acciones", { accion: "cancelar", envioId: uuid(), comandaId, lineaId, cantidad: 1, motivo: "Prueba traspaso" });
  assert.equal((await cancelar(ana.comandas[0].id, ana.comandas[0].lineas[0].id)).status, 200);
  assert.equal(await stock(), 800);
  // Y una de las que quedaron en la original: otra pieza.
  assert.equal((await cancelar(c.id, c.lineas[0].id)).status, 200);
  assert.equal(await stock(), 900);
});

test("no se pasa un platillo con cortesía, ni si deja la cuenta pagada de más", async () => {
  const [a, b] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 1 }, { productoId: b.id, cantidad: 1 }], aparte());
  const [la, lb] = [c.lineas.find((l) => l.productoId === a.id), c.lineas.find((l) => l.productoId === b.id)];
  await caja.post("/api/caja", { accion: "descuento.dar", envioId: uuid(), cuentaId: c.cuentaId, tipo: "cortesia", lineaId: la.id, cantidad: 1, motivo: "Cortesía de la casa" });
  let r = await mover(mesero, { accion: "traspaso.platillos", cuentaId: c.cuentaId, destino: { tipo: "nueva", nombre: "X" }, items: [{ lineaId: la.id, cantidad: 1 }] });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /cortesía/);

  // Pagaron lo de b; pasar b a otra cuenta dejaría pagado de más.
  await caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId: c.cuentaId, metodo: "tarjeta", montoCentavos: b.precioCentavos, propinaCentavos: 0 });
  const antes = await abiertas();
  r = await mover(mesero, { accion: "traspaso.platillos", cuentaId: c.cuentaId, destino: { tipo: "nueva", nombre: "Y" }, items: [{ lineaId: lb.id, cantidad: 1 }] });
  assert.equal(r.status, 409, JSON.stringify(r.j));
  assert.equal((await abiertas()).length, antes.length, "no se creó la cuenta nueva");
});

test("un reintento no pasa dos veces", async () => {
  const [a] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 3 }], aparte());
  const cuerpo = { accion: "traspaso.platillos", envioId: uuid(), cuentaId: c.cuentaId, destino: { tipo: "nueva", nombre: "Reintento" }, items: [{ lineaId: c.lineas[0].id, cantidad: 1 }] };
  const r1 = await mesero.post("/api/cuentas", cuerpo);
  const r2 = await mesero.post("/api/cuentas", cuerpo);
  assert.equal(r1.status, 200);
  assert.equal(r2.j.cuentaId, r1.j.cuentaId);
  assert.equal(lineaDe(await cuenta(c.cuentaId), a.id).cantidad, 2);
});

test("cambiar de mesa: a una libre conserva el nombre; a una ocupada llega con el nombre de su mesa", async () => {
  const [m5, m6] = [menu.mesas[5], menu.mesas[6]];
  const [a] = menu.sencillos;
  const c1 = await pedir(mesero, m5.id, [{ productoId: a.id, cantidad: 1 }]);
  let r = await mover(mesero, { accion: "traspaso.mesa", cuentaId: c1.cuentaId, mesaId: m6.id });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  let cu = await cuenta(c1.cuentaId);
  assert.equal(cu.mesaId, m6.id);
  assert.equal(cu.nombre, null);
  assert.equal(cu.comandas[0].mesa, m6.nombre, "cocina ve la mesa nueva");

  const c2 = await pedir(mesero, m5.id, [{ productoId: a.id, cantidad: 1 }]);
  r = await mover(mesero, { accion: "traspaso.mesa", cuentaId: c2.cuentaId, mesaId: m6.id });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  cu = await cuenta(c2.cuentaId);
  assert.equal(cu.mesaId, m6.id);
  assert.equal(cu.nombre, m5.nombre);
  assert.equal((await abiertas()).filter((x) => x.mesaId === m5.id).length, 0, "la mesa anterior quedó libre");

  assert.equal((await mover(mesero, { accion: "traspaso.mesa", cuentaId: c2.cuentaId, mesaId: m6.id })).status, 422, "ya está en esa mesa");
});

test("juntar: rondas, pagos y descuentos pasan a una sola cuenta", async () => {
  const [a, b] = menu.sencillos;
  const una = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 2 }], aparte());
  const otra = await pedir(mesero, menu.mesas[4].id, [{ productoId: b.id, cantidad: 2 }], aparte());
  await caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId: otra.cuentaId, metodo: "efectivo", montoCentavos: 1000, propinaCentavos: 0 });
  await caja.post("/api/caja", { accion: "descuento.dar", envioId: uuid(), cuentaId: otra.cuentaId, tipo: "monto", montoCentavos: 500, motivo: "Cliente frecuente" });

  const r = await mover(mesero, { accion: "traspaso.juntar", cuentaId: una.cuentaId, otraId: otra.cuentaId });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const cu = await cuenta(una.cuentaId);
  const total = a.precioCentavos * 2 + b.precioCentavos * 2;
  assert.equal(cu.totalCentavos, total);
  assert.equal(cu.pagadoCentavos, 1000);
  assert.equal(cu.descuentoCentavos, 500);
  assert.equal(cu.pendienteCentavos, total - 500 - 1000);
  assert.equal(cu.comandas.length, 2);
  assert.equal(await cuenta(otra.cuentaId), undefined, "la otra ya no está abierta");

  // Juntar otra vez la misma (otra pantalla vieja): ya no está abierta.
  assert.equal((await mover(mesero, { accion: "traspaso.juntar", cuentaId: una.cuentaId, otraId: otra.cuentaId })).status, 409);
});

test("no se juntan dos cuentas con porcentaje, ni se pasa a una cuenta cerrada", async () => {
  const [a] = menu.sencillos;
  const x = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 1 }], aparte());
  const y = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 1 }], aparte());
  for (const c of [x, y]) await caja.post("/api/caja", { accion: "descuento.dar", envioId: uuid(), cuentaId: c.cuentaId, tipo: "porcentaje", porcentaje: 10, motivo: "Cliente frecuente" });
  assert.equal((await caja.post("/api/caja", { accion: "traspaso.juntar", envioId: uuid(), cuentaId: x.cuentaId, otraId: y.cuentaId })).status, 409);

  const cerrada = await pedir(mesero, menu.mesas[4].id, [{ productoId: a.id, cantidad: 1 }], aparte());
  await caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId: cerrada.cuentaId, metodo: "tarjeta", montoCentavos: a.precioCentavos, propinaCentavos: 0 });
  const r = await mover(mesero, { accion: "traspaso.platillos", cuentaId: x.cuentaId, destino: { tipo: "existente", id: cerrada.cuentaId }, items: [{ lineaId: x.lineas[0].id, cantidad: 1 }] });
  assert.equal(r.status, 409);
});
