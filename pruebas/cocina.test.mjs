// Que todo funcione aunque cocina no use la pantalla (sólo tickets impresos, o nada).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { abrirBase, asegurarTurno, catalogo, entrar, pedir, uuid } from "./ayuda.mjs";

let caja, mesero, admin, menu, base;
before(async () => {
  [caja, mesero, admin, menu] = await Promise.all([entrar("Caja Prueba"), entrar("Mesero Prueba"), entrar("Admin Prueba"), catalogo()]);
  await asegurarTurno(caja);
  // La base del servidor de prueba: para "envejecer" comandas sin esperar 40 minutos.
  base = await abrirBase();
});
after(() => base?.close());

let n = 0;
const aparte = () => ({ tipo: "nueva", nombre: `Cocina ${++n} ${Date.now() % 10000}` });
const hace = (min) => new Date(Date.now() - min * 60_000).toISOString();
const envejecer = (comandaId, min) => base.prepare(`UPDATE comandas SET creada_en = ? WHERE id = ?`).run(hace(min), comandaId);
const pendientesCocina = async () => (await caja.get("/api/comandas")).j.comandas.map((c) => c.id);
const todas = async () => {
  const { estado } = (await caja.get("/api/caja")).j;
  return [...estado.cuentas, ...estado.cobradas];
};
// La cuenta completa (las cobradas vienen resumidas en el estado de caja).
const comandaEn = async (cuentaId, comandaId) => (await caja.get(`/api/caja?cuenta=${cuentaId}`)).j.cuenta?.comandas.find((x) => x.id === comandaId);
const cobrarTodo = async (cuentaId) => {
  const cu = (await todas()).find((c) => c.id === cuentaId);
  const r = await caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId, metodo: "tarjeta", montoCentavos: cu.pendienteCentavos, propinaCentavos: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
};
const cancelar = (comandaId, extra = {}) =>
  caja.post("/api/comandas/acciones", { accion: "cancelar", envioId: uuid(), comandaId, motivo: "Prueba cocina", ...extra });
const mesa = (i) => menu.mesas[i % menu.mesas.length].id;

test("cuenta cobrada hace rato: sus rondas sin marcar salen de la pantalla de cocina", async () => {
  const [a] = menu.sencillos;
  const vieja = await pedir(mesero, mesa(7), [{ productoId: a.id, cantidad: 1 }], aparte());
  const nueva = await pedir(mesero, mesa(7), [{ productoId: a.id, cantidad: 1 }], aparte());
  envejecer(vieja.id, 45);
  await cobrarTodo(vieja.cuentaId);
  await cobrarTodo(nueva.cuentaId);

  const pendientes = await pendientesCocina();
  assert.ok(!pendientes.includes(vieja.id), "la de hace 45 min ya se dio por servida");
  assert.ok(pendientes.includes(nueva.id), "pagada recién (para llevar): cocina todavía la tiene que hacer");

  const c = await comandaEn(vieja.cuentaId, vieja.id);
  assert.ok(c.listaEn, "quedó marcada");
  assert.equal(c.listaAuto, true, "como servida sola, no como 'Lista' de cocina");

  // Que cocina marque la nueva la deja como lista de cocina (no automática).
  assert.equal((await caja.post("/api/comandas/acciones", { accion: "lista", comandaId: nueva.id, lista: true })).status, 200);
  assert.equal((await comandaEn(nueva.cuentaId, nueva.id)).listaAuto, false);
});

test("una cuenta abierta no se vacía de cocina por tiempo, pero lo de un día anterior sí", async () => {
  const [a] = menu.sencillos;
  const lenta = await pedir(mesero, mesa(8), [{ productoId: a.id, cantidad: 1 }], aparte());
  const ayer = await pedir(mesero, mesa(8), [{ productoId: a.id, cantidad: 1 }], aparte());
  envejecer(lenta.id, 90);
  envejecer(ayer.id, 30 * 60);

  const pendientes = await pendientesCocina();
  assert.ok(pendientes.includes(lenta.id), "cuenta abierta: sigue en cocina aunque vaya tarde");
  assert.ok(!pendientes.includes(ayer.id), "de ayer: ya no");

  // Limpieza: se cancelan para liberar las cuentas.
  assert.equal((await cancelar(lenta.id, { preparada: false })).status, 200);
  assert.equal((await cancelar(ayer.id)).status, 200);
});

test("cambio de mesa: sólo se avisa a cocina lo reciente; lo de hace rato ya se sirvió", async () => {
  const [a, b] = menu.sencillos;
  const c = await pedir(mesero, mesa(9), [{ productoId: a.id, cantidad: 1 }], aparte());
  envejecer(c.id, 50);
  const ultimoTrabajo = () => base.prepare(`SELECT coalesce(max(id), 0) AS id FROM trabajos_impresion`).get().id;
  let antes = ultimoTrabajo();
  let r = await mesero.post("/api/cuentas", { envioId: uuid(), accion: "traspaso.mesa", cuentaId: c.cuentaId, mesaId: mesa(10) });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(ultimoTrabajo(), antes, "nada que avisar: no sale ticket de CAMBIO DE MESA");

  // Una ronda nueva en la misma cuenta: esa sí se avisa (y sólo esa).
  const nueva = await pedir(mesero, mesa(10), [{ productoId: b.id, cantidad: 1 }], { tipo: "existente", id: c.cuentaId });
  antes = ultimoTrabajo();
  r = await mesero.post("/api/cuentas", { envioId: uuid(), accion: "traspaso.mesa", cuentaId: c.cuentaId, mesaId: mesa(9) });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const aviso = base.prepare(`SELECT contenido FROM trabajos_impresion WHERE id > ? AND tipo = 'cambio'`).get(antes);
  const contenido = JSON.parse(aviso.contenido);
  assert.deepEqual(contenido.comandas.map((x) => x.comandaId), [nueva.id], "sólo la ronda reciente");

  assert.equal((await cancelar(c.id, { preparada: true })).status, 200);
  assert.equal((await cancelar(nueva.id, { preparada: false })).status, 200);
});

test("cancelar algo que cocina no marcó: quien cancela dice si ya se había preparado", async () => {
  const platillo = menu.sencillos[3];
  const inv = async (a) => {
    const r = await admin.post("/api/inventario", a);
    assert.equal(r.status, 200, JSON.stringify(r.j));
    return r.j.estado;
  };
  let e = await inv({ accion: "insumo.guardar", nombre: "Insumo prueba cocina", unidad: "pieza", minimo: 0 });
  const insumoId = e.insumos.find((i) => i.nombre === "Insumo prueba cocina").id;
  await inv({ accion: "compra", insumoId, cantidad: 10, costoTotalCentavos: 1000 });
  await inv({ accion: "receta.guardar", productoId: platillo.id, items: [{ insumoId, cantidad: 1 }] });
  const stock = async () => (await admin.get("/api/inventario")).j.estado.insumos.find((i) => i.id === insumoId).stock;

  const c = await pedir(mesero, mesa(11), [{ productoId: platillo.id, cantidad: 2 }], aparte());
  assert.equal(await stock(), 8);
  const linea = c.lineas[0];
  // "Todavía no": regresa al inventario.
  assert.equal((await cancelar(c.id, { lineaId: linea.id, cantidad: 1, preparada: false })).status, 200);
  assert.equal(await stock(), 9);
  // "Sí, ya estaba hecho": no regresa.
  assert.equal((await cancelar(c.id, { lineaId: linea.id, cantidad: 1, preparada: true })).status, 200);
  assert.equal(await stock(), 9);

  const filas = base.prepare(`SELECT preparada FROM cancelaciones WHERE comanda_id = ? ORDER BY id`).all(c.id);
  assert.deepEqual(filas.map((f) => f.preparada), [0, 1]);

  // Si cocina la marcó lista, se hizo, diga lo que diga quien cancela.
  const d = await pedir(mesero, mesa(11), [{ productoId: platillo.id, cantidad: 1 }], aparte());
  await caja.post("/api/comandas/acciones", { accion: "lista", comandaId: d.id, lista: true });
  assert.equal((await cancelar(d.id, { preparada: false })).status, 200);
  assert.equal(await stock(), 8);

  await inv({ accion: "receta.guardar", productoId: platillo.id, items: [] });
});

test("sin impresora, todos los teléfonos lo saben", async () => {
  const ctl = new AbortController();
  const r = await fetch(`${process.env.PRUEBA_URL ?? "http://127.0.0.1:3299"}/api/eventos`, { signal: ctl.signal, headers: { cookie: caja.cookie } });
  const lector = r.body.getReader();
  let texto = "";
  while (!texto.includes("\n\n")) texto += new TextDecoder().decode((await lector.read()).value);
  ctl.abort();
  const hola = JSON.parse(texto.split("\n").find((l) => l.startsWith("data: ")).slice(6));
  assert.equal(hola.tipo, "hola");
  assert.equal(hola.impresora.configurada, false);
  assert.equal(hola.impresoraCaja, null, "sin PRINTER_CAJA_URL no hay impresora de caja aparte");
});
