// Bebidas: una categoría marcada "es bebida" manda sus platillos al ticket de caja aparte,
// no al de cocina (ver TIPOS_CAJA en impresion/cola.ts y contenidoDe en comandas.ts).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { abrirBase, accionAdmin, asegurarTurno, catalogo, entrar, esperar, impresoraDePrueba, pedir, servidorPropio, uuid } from "./ayuda.mjs";

let cocina, caja, srv, base, admin, cajero, mesero, menu, refresco, platillo;
before(async () => {
  [cocina, caja] = await Promise.all([impresoraDePrueba(), impresoraDePrueba()]);
  srv = await servidorPropio({ PRINTER_URL: cocina.url, PRINTER_CAJA_URL: caja.url });
  base = await abrirBase(srv.dbPath);
  [admin, cajero, mesero, menu] = await Promise.all([
    entrar("Admin Prueba", srv.url),
    entrar("Caja Prueba", srv.url),
    entrar("Mesero Prueba", srv.url),
    catalogo(srv.url),
  ]);
  await asegurarTurno(cajero, 100_000);

  // Nombres sin acentos: la impresora de mentira lee latin1 y los acentos salen distintos
  // según el juego de caracteres (ver pruebas/comandas.test.mjs); con ASCII no hay ambigüedad.
  let e = await accionAdmin(admin, {
    accion: "producto.guardar",
    nombre: "Tacos prueba",
    codigo: "TACOP",
    precioCentavos: 4000,
    categoriaId: null,
    descripcion: null,
    grupos: [],
  });
  platillo = e.productos.find((p) => p.codigo === "TACOP");

  e = await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Bebidas prueba" });
  const cat = e.categorias.find((c) => c.nombre === "Bebidas prueba");
  await accionAdmin(admin, { accion: "categoria.bebida", id: cat.id, esBebida: true });
  e = await accionAdmin(admin, {
    accion: "producto.guardar",
    nombre: "Refresco prueba",
    codigo: "REFP",
    precioCentavos: 2500,
    categoriaId: cat.id,
    descripcion: null,
    grupos: [],
  });
  refresco = e.productos.find((p) => p.codigo === "REFP");
});
after(async () => {
  base?.close();
  await srv?.cerrar();
  await cocina?.apagar();
  await caja?.apagar();
});

const ticketDe = (imp, id) => imp.trabajos.find((t) => t.includes(`Comanda #${id} `));
/** Los tipos de ticket que se encolaron para una comanda, en orden ('comanda' = cocina). */
const encolados = (id) => base.prepare(`SELECT tipo FROM trabajos_impresion WHERE comanda_id = ? ORDER BY id`).all(id).map((t) => t.tipo);

test("una bebida sola: sale en caja marcada BEBIDAS; en cocina no aparece", async () => {
  const c = await pedir(mesero, menu.mesas[0].id, [{ productoId: refresco.id, cantidad: 2 }]);
  await esperar(() => ticketDe(caja, c.id), 5000, "el ticket de bebidas en caja");
  const enCaja = ticketDe(caja, c.id);
  assert.match(enCaja, /BEBIDAS/);
  assert.ok(enCaja.includes("2 x Refresco prueba"));

  // Cocina no tiene nada que hacer: no se le manda una comanda vacía.
  assert.deepEqual(encolados(c.id), ["bebidas"], "a cocina no le sale una comanda vacía");
  assert.equal(ticketDe(cocina, c.id), undefined);
  // El mesero ve el estado del ticket de bebidas (no se queda sin saber si salió).
  assert.ok(c.impresion, "la comanda de puras bebidas trae estado de impresión");
});

test("reimprimir una comanda de puras bebidas: sale de nuevo en caja, no en cocina", async () => {
  const c = await pedir(mesero, menu.mesas[2].id, [{ productoId: refresco.id, cantidad: 1 }]);
  const r = await mesero.post("/api/comandas/acciones", { accion: "reimprimir", comandaId: c.id });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(encolados(c.id), ["bebidas", "bebidas"]);
  await esperar(() => caja.trabajos.filter((t) => t.includes(`Comanda #${c.id} `)).length === 2, 5000, "la reimpresión en caja");
});

test("comida y bebida en el mismo pedido: cada quien a su impresora, mismo número de comanda", async () => {
  const c = await pedir(mesero, menu.mesas[1].id, [
    { productoId: platillo.id, cantidad: 1 },
    { productoId: refresco.id, cantidad: 1 },
  ]);
  await esperar(() => ticketDe(cocina, c.id), 5000, "la comida en cocina");
  await esperar(() => ticketDe(caja, c.id), 5000, "la bebida en caja");

  assert.deepEqual(encolados(c.id), ["comanda", "bebidas"]);
  const enCocina = ticketDe(cocina, c.id);
  assert.ok(enCocina.includes(`1 x ${platillo.nombre}`));
  assert.ok(!enCocina.includes("Refresco"), "la bebida no sale en cocina");

  const enCaja = ticketDe(caja, c.id);
  assert.match(enCaja, /BEBIDAS/);
  assert.ok(enCaja.includes("1 x Refresco prueba"));
  assert.ok(!enCaja.includes(platillo.nombre), "la comida no sale en caja");
});

const cancelar = (comandaId, lineaId) =>
  cajero.post("/api/comandas/acciones", { accion: "cancelar", envioId: uuid(), comandaId, lineaId, motivo: "Prueba bebidas", preparada: false });
/** Los avisos para cocina ('cambio') que se encolaron después de cierto trabajo. */
const avisosDespuesDe = (id) =>
  base.prepare(`SELECT comanda_id AS comandaId, contenido FROM trabajos_impresion WHERE tipo = 'cambio' AND id > ? ORDER BY id`).all(id).map((t) => ({ ...t, contenido: JSON.parse(t.contenido) }));
const ultimoTrabajo = () => base.prepare(`SELECT coalesce(max(id), 0) AS n FROM trabajos_impresion`).get().n;

test("pantalla de cocina: las comandas de puras bebidas no le aparecen", async () => {
  const soloBebida = await pedir(mesero, menu.mesas[3].id, [{ productoId: refresco.id, cantidad: 1 }]);
  const mixta = await pedir(mesero, menu.mesas[3].id, [
    { productoId: platillo.id, cantidad: 1 },
    { productoId: refresco.id, cantidad: 1 },
  ]);
  const r = await cajero.get("/api/comandas");
  assert.equal(r.status, 200);
  const ids = r.j.comandas.map((c) => c.id);
  assert.ok(!ids.includes(soloBebida.id), "la de puras bebidas no está pendiente en cocina");
  assert.ok(ids.includes(mixta.id), "la que lleva comida sí");
});

test("cancelar: una bebida no le avisa a cocina; la comida sí, y sin las bebidas", async () => {
  const c = await pedir(mesero, menu.mesas[4].id, [
    { productoId: platillo.id, cantidad: 1 },
    { productoId: refresco.id, cantidad: 2 },
  ]);
  const comida = c.lineas.find((l) => l.productoId === platillo.id);
  const bebida = c.lineas.find((l) => l.productoId === refresco.id);

  let desde = ultimoTrabajo();
  let r = await cancelar(c.id, bebida.id);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(avisosDespuesDe(desde), [], "cancelar un refresco no saca ticket en cocina");

  desde = ultimoTrabajo();
  r = await cancelar(c.id, comida.id);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const [aviso, ...otros] = avisosDespuesDe(desde);
  assert.equal(otros.length, 0);
  assert.deepEqual(aviso.contenido.lineas.map((l) => [l.cantidad, l.nombre]), [[1, platillo.nombre]]);
  assert.equal(aviso.contenido.completa, true, "a cocina ya no le queda nada de esta comanda");
});

test("cambio de mesa: el aviso a cocina no menciona las bebidas; si sólo hay bebidas, no hay aviso", async () => {
  const mixta = await pedir(mesero, menu.mesas[5].id, [
    { productoId: platillo.id, cantidad: 1 },
    { productoId: refresco.id, cantidad: 1 },
  ]);
  let desde = ultimoTrabajo();
  let r = await mesero.post("/api/cuentas", { envioId: uuid(), accion: "traspaso.mesa", cuentaId: mixta.cuentaId, mesaId: menu.mesas[6].id });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const avisos = avisosDespuesDe(desde).filter((t) => t.comandaId === null);
  assert.equal(avisos.length, 1);
  assert.deepEqual(
    avisos[0].contenido.comandas.flatMap((c) => c.lineas.map((l) => l.nombre)),
    [platillo.nombre],
    "sólo la comida",
  );

  const soloBebida = await pedir(mesero, menu.mesas[5].id, [{ productoId: refresco.id, cantidad: 1 }]);
  desde = ultimoTrabajo();
  r = await mesero.post("/api/cuentas", { envioId: uuid(), accion: "traspaso.mesa", cuentaId: soloBebida.cuentaId, mesaId: menu.mesas[0].id });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(avisosDespuesDe(desde), [], "puras bebidas: cocina no tiene nada que saber");
});

test("sin impresora de caja aparte: la bebida sale igual, en la única impresora", async () => {
  const una = await impresoraDePrueba();
  const otro = await servidorPropio({ PRINTER_URL: una.url });
  try {
    const [a, m, menu2] = await Promise.all([
      entrar("Admin Prueba", otro.url),
      entrar("Mesero Prueba", otro.url),
      catalogo(otro.url),
    ]);
    let e = await accionAdmin(a, { accion: "categoria.guardar", nombre: "Bebidas prueba" });
    const cat = e.categorias.find((c) => c.nombre === "Bebidas prueba");
    await accionAdmin(a, { accion: "categoria.bebida", id: cat.id, esBebida: true });
    e = await accionAdmin(a, {
      accion: "producto.guardar",
      nombre: "Agua prueba",
      codigo: "AGUAP2",
      precioCentavos: 1500,
      categoriaId: cat.id,
      descripcion: null,
      grupos: [],
    });
    const agua = e.productos.find((p) => p.codigo === "AGUAP2");

    const c = await pedir(m, menu2.mesas[0].id, [{ productoId: agua.id, cantidad: 1 }]);
    await esperar(
      () => una.trabajos.some((t) => t.includes(`Comanda #${c.id} `) && t.includes("BEBIDAS")),
      5000,
      "la bebida en la única impresora",
    );
  } finally {
    await otro.cerrar();
    await una.apagar();
  }
});
