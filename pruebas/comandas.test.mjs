// Mandar comandas (precios, opciones, agotados, reintentos) y lo que se hace con ellas después:
// marcar lista, reimprimir y cancelar con autorización.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { abrirBase, accionAdmin, asegurarTurno, catalogo, entrar, escucharEventos, esperar, pedir, URL_BASE, uuid } from "./ayuda.mjs";

let mesero, caja, admin, menu, base;
let conOpciones, termino, extras, otroGrupo;
before(async () => {
  [mesero, caja, admin, menu] = await Promise.all([entrar("Mesero Prueba"), entrar("Caja Prueba"), entrar("Admin Prueba"), catalogo()]);
  await asegurarTurno(caja);
  base = await abrirBase();

  // Un platillo con dos grupos: Término (elegir 1) y Extras (0 a 2, con costo).
  let e = await accionAdmin(admin, { accion: "grupo.guardar", nombre: "Término prueba", minimo: 1, maximo: 1 });
  const gT = e.grupos.find((g) => g.nombre === "Término prueba");
  e = await accionAdmin(admin, { accion: "grupo.guardar", nombre: "Extras prueba", minimo: 0, maximo: 2 });
  const gE = e.grupos.find((g) => g.nombre === "Extras prueba");
  e = await accionAdmin(admin, { accion: "grupo.guardar", nombre: "Otro grupo prueba", minimo: 0, maximo: 1 });
  const gO = e.grupos.find((g) => g.nombre === "Otro grupo prueba");
  for (const [grupoId, nombre, precioExtraCentavos] of [
    [gT.id, "Medio", 0],
    [gT.id, "Bien cocido", 0],
    [gE.id, "Queso", 1500],
    [gE.id, "Tocino", 2000],
    [gE.id, "Aguacate", 2500],
    [gO.id, "Suelta", 0],
  ]) {
    e = await accionAdmin(admin, { accion: "opcion.guardar", grupoId, nombre, precioExtraCentavos });
  }
  const g = (id) => e.grupos.find((x) => x.id === id);
  termino = Object.fromEntries(g(gT.id).opciones.map((o) => [o.nombre, o.id]));
  extras = Object.fromEntries(g(gE.id).opciones.map((o) => [o.nombre, o.id]));
  otroGrupo = g(gO.id).opciones[0].id;
  e = await accionAdmin(admin, {
    accion: "producto.guardar",
    nombre: "Hamburguesa prueba",
    codigo: "HPRU",
    precioCentavos: 15000,
    categoriaId: null,
    descripcion: null,
    grupos: [gT.id, gE.id],
  });
  conOpciones = e.productos.find((p) => p.codigo === "HPRU");
});
after(() => base?.close());

let n = 0;
const aparte = () => ({ tipo: "nueva", nombre: `Com ${++n}` });
const mesa = (i) => menu.mesas[i].id;
const enviar = (cliente, cuerpo) => cliente.post("/api/comandas", { envioId: uuid(), mesaId: mesa(0), cuenta: aparte(), ...cuerpo });
const accion = (cliente, cuerpo) => cliente.post("/api/comandas/acciones", cuerpo);
const cancelar = (cliente, comandaId, extra = {}) => accion(cliente, { accion: "cancelar", envioId: uuid(), comandaId, motivo: "Prueba comandas", ...extra });
const trabajos = (comandaId) => base.prepare(`SELECT tipo, estado, contenido FROM trabajos_impresion WHERE comanda_id = ? ORDER BY id`).all(comandaId);
const abiertas = async () => (await caja.get("/api/caja")).j.estado.cuentas;

test("el precio lo pone el servidor: se ignora cualquier precio que mande el teléfono", async () => {
  const [a, b] = menu.sencillos;
  const r = await enviar(mesero, {
    lineas: [
      { productoId: a.id, cantidad: 2, precioCentavos: 1 },
      { productoId: b.id, cantidad: 1, precioUnitarioCentavos: 1 },
    ],
  });
  assert.equal(r.status, 201, JSON.stringify(r.j));
  assert.equal(r.j.comanda.totalCentavos, a.precioCentavos * 2 + b.precioCentavos);
  assert.equal(r.j.comanda.lineas[0].precioUnitarioCentavos, a.precioCentavos);
  assert.equal(r.j.comanda.mesero, "Mesero Prueba");
  assert.equal((await cancelar(caja, r.j.comanda.id, { preparada: false })).status, 200);
});

test("reintento del mismo envío: una sola comanda, un solo ticket", async () => {
  const [a] = menu.sencillos;
  const cuerpo = { envioId: uuid(), mesaId: mesa(1), cuenta: aparte(), lineas: [{ productoId: a.id, cantidad: 1 }] };
  const r1 = await mesero.post("/api/comandas", cuerpo);
  const r2 = await mesero.post("/api/comandas", cuerpo);
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 200, "el reintento se reconoce");
  assert.equal(r2.j.duplicada, true);
  assert.equal(r2.j.comanda.id, r1.j.comanda.id);
  assert.equal(trabajos(r1.j.comanda.id).filter((t) => t.tipo === "comanda").length, 1, "en cocina sale una vez");
  // Dos reintentos al mismo tiempo tampoco duplican.
  const cuerpo2 = { ...cuerpo, envioId: uuid(), cuenta: aparte() };
  const [x, y] = await Promise.all([mesero.post("/api/comandas", cuerpo2), mesero.post("/api/comandas", cuerpo2)]);
  assert.deepEqual([x.status, y.status].sort(), [200, 201]);
  assert.equal(x.j.comanda.id, y.j.comanda.id);
  for (const id of [r1.j.comanda.id, x.j.comanda.id]) assert.equal((await cancelar(caja, id, { preparada: false })).status, 200);
});

test("opciones: precio con extras, guardadas con su grupo y en el ticket sin precios", async () => {
  const r = await enviar(mesero, {
    lineas: [{ productoId: conOpciones.id, cantidad: 2, notas: "sin cebolla prueba", opciones: [termino["Bien cocido"], extras.Queso, extras.Tocino] }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.j));
  const l = r.j.comanda.lineas[0];
  assert.equal(l.precioUnitarioCentavos, 15000 + 1500 + 2000);
  assert.equal(r.j.comanda.totalCentavos, (15000 + 3500) * 2);
  assert.deepEqual(
    l.opciones.map((o) => `${o.grupo}: ${o.nombre}`),
    ["Término prueba: Bien cocido", "Extras prueba: Queso", "Extras prueba: Tocino"],
    "en el orden de los grupos",
  );
  assert.equal(l.notas, "sin cebolla prueba");

  const [ticket] = trabajos(r.j.comanda.id);
  const contenido = JSON.parse(ticket.contenido);
  assert.deepEqual(contenido.lineas[0].opciones, ["Bien cocido", "Queso", "Tocino"]);
  assert.ok(!/precio|centavos/i.test(ticket.contenido), "el ticket de cocina no lleva precios");
  assert.equal((await cancelar(caja, r.j.comanda.id, { preparada: false })).status, 200);
});

test("opciones mal elegidas no se mandan", async () => {
  const p = conOpciones.id;
  const casos = [
    [[], 422, /elige Término prueba/],
    [[termino.Medio, termino["Bien cocido"]], 422, /máximo 1 en Término prueba/],
    [[termino.Medio, extras.Queso, extras.Tocino, extras.Aguacate], 422, /máximo 2 en Extras prueba/],
    [[termino.Medio, extras.Queso, extras.Queso], 422, /repetida/],
    [[termino.Medio, otroGrupo], 422, /ya no está disponible/],
    [[termino.Medio, 999999], 422, /ya no está disponible/],
  ];
  for (const [opciones, status, error] of casos) {
    const r = await enviar(mesero, { lineas: [{ productoId: p, cantidad: 1, opciones }] });
    assert.equal(r.status, status, `${JSON.stringify(opciones)} → ${JSON.stringify(r.j)}`);
    assert.match(r.j.error, error);
  }
  // Una opción apagada (se acabó la salsa) tampoco.
  await accionAdmin(admin, { accion: "opcion.activa", id: extras.Aguacate, activa: false });
  const r = await enviar(mesero, { lineas: [{ productoId: p, cantidad: 1, opciones: [termino.Medio, extras.Aguacate] }] });
  assert.equal(r.status, 422);
  assert.equal(r.j.opcionesNoDisponibles, true);
  await accionAdmin(admin, { accion: "opcion.activa", id: extras.Aguacate, activa: true });
});

test("agotado o fuera del menú: no se puede pedir y dice cuál", async () => {
  const p = menu.sencillos[5];
  await accionAdmin(admin, { accion: "producto.agotado", id: p.id, agotado: true });
  let r = await enviar(mesero, { lineas: [{ productoId: p.id, cantidad: 1 }] });
  assert.equal(r.status, 422);
  assert.match(r.j.error, new RegExp(`Ya no hay: ${p.nombre}`));
  assert.deepEqual(r.j.productosNoDisponibles, [p.id]);
  await accionAdmin(admin, { accion: "producto.agotado", id: p.id, agotado: false });
  r = await enviar(mesero, { lineas: [{ productoId: p.id, cantidad: 1 }] });
  assert.equal(r.status, 201, "ya hay otra vez");
  assert.equal((await cancelar(caja, r.j.comanda.id, { preparada: false })).status, 200);

  r = await enviar(mesero, { lineas: [{ productoId: 999999, cantidad: 1 }] });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /producto #999999/);
});

test("datos que no tienen sentido se rechazan antes de guardar nada", async () => {
  const [a] = menu.sencillos;
  const malos = [
    { lineas: [] },
    { lineas: [{ productoId: a.id, cantidad: 0 }] },
    { lineas: [{ productoId: a.id, cantidad: 51 }] },
    { lineas: [{ productoId: a.id, cantidad: 1.5 }] },
    { lineas: [{ productoId: a.id, cantidad: 1, notas: "x".repeat(201) }] },
    { envioId: "no-es-uuid", lineas: [{ productoId: a.id, cantidad: 1 }] },
  ];
  for (const m of malos) assert.equal((await enviar(mesero, m)).status, 400, JSON.stringify(m).slice(0, 80));
  const r = await enviar(mesero, { mesaId: 999999, lineas: [{ productoId: a.id, cantidad: 1 }] });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /no existe o no está activa/);
});

test("a qué cuenta va: de otra mesa, cerrada o mesa con varias cuentas sin elegir", async () => {
  const [a] = menu.sencillos;
  const linea = [{ productoId: a.id, cantidad: 1 }];
  const c1 = await pedir(mesero, mesa(2), linea, aparte());
  const c2 = await pedir(mesero, mesa(2), linea, aparte());

  let r = await mesero.post("/api/comandas", { envioId: uuid(), mesaId: mesa(3), cuenta: { tipo: "existente", id: c1.cuentaId }, lineas: linea });
  assert.equal(r.status, 422);
  assert.equal(r.j.cuentaInvalida, true, "esa cuenta es de otra mesa");

  r = await mesero.post("/api/comandas", { envioId: uuid(), mesaId: mesa(2), cuenta: { tipo: "mesa" }, lineas: linea });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /2 cuentas abiertas; elige a cuál va/);

  assert.equal((await cancelar(caja, c2.id, { preparada: false })).status, 200);
  r = await mesero.post("/api/comandas", { envioId: uuid(), mesaId: mesa(2), cuenta: { tipo: "existente", id: c2.cuentaId }, lineas: linea });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /ya se cerró/);

  // Con una sola abierta, "la de la mesa" es ésa.
  r = await mesero.post("/api/comandas", { envioId: uuid(), mesaId: mesa(2), cuenta: { tipo: "mesa" }, lineas: linea });
  assert.equal(r.status, 201);
  assert.equal(r.j.comanda.cuentaId, c1.cuentaId);
  assert.equal(r.j.comanda.ronda, 2);
  for (const id of [c1.id, r.j.comanda.id]) assert.equal((await cancelar(caja, id, { preparada: false })).status, 200);
});

test("la comanda nueva le llega en vivo a cocina y a los demás teléfonos", async () => {
  const oyente = await escucharEventos(caja);
  try {
    const c = await pedir(mesero, mesa(1), [{ productoId: menu.sencillos[0].id, cantidad: 1 }], aparte());
    const e = await oyente.esperar((x) => x.tipo === "comanda.creada" && x.comanda.id === c.id, "comanda.creada");
    assert.equal(typeof e.seq, "number");
    assert.equal(e.comanda.lineas.length, 1);
    assert.ok((await caja.get("/api/comandas")).j.comandas.some((x) => x.id === c.id), "y en la lista de cocina");
    assert.equal((await cancelar(caja, c.id, { preparada: false })).status, 200);
  } finally {
    oyente.cerrar();
  }
});

test("sin impresora el ticket sale en la consola del servidor y queda como impreso", async () => {
  const c = await pedir(mesero, mesa(1), [{ productoId: conOpciones.id, cantidad: 1, notas: "nota de consola", opciones: [termino.Medio] }], aparte());
  await esperar(() => trabajos(c.id)[0]?.estado === "impreso", 8000, "que se imprima");
  const log = path.join(path.dirname(process.env.DB_PATH), "servidor.log");
  assert.ok(fs.existsSync(log), `falta ${log} (lo escribe npm run probar)`);
  const texto = await esperar(() => {
    const t = fs.readFileSync(log, "utf8");
    return t.includes("NOTA DE CONSOLA") && t;
  }, 4000, "el ticket en el log");
  assert.match(texto, /▓ >> NOTA DE CONSOLA/, "la nota va resaltada y en mayúsculas");
  assert.match(texto, /\+ MEDIO/, "las opciones en mayúsculas, con acentos");
  assert.equal((await cancelar(caja, c.id, { preparada: false })).status, 200);
});

test("lista y deshacer: sale y regresa a la pantalla de cocina; un mesero no puede marcarla", async () => {
  const c = await pedir(mesero, mesa(1), [{ productoId: menu.sencillos[0].id, cantidad: 1 }], aparte());
  assert.equal((await accion(mesero, { accion: "lista", comandaId: c.id, lista: true })).status, 403);
  let r = await accion(caja, { accion: "lista", comandaId: c.id, lista: true });
  assert.equal(r.status, 200);
  assert.ok(r.j.comanda.listaEn);
  assert.ok(!(await caja.get("/api/comandas")).j.comandas.some((x) => x.id === c.id));
  r = await accion(caja, { accion: "lista", comandaId: c.id, lista: false });
  assert.equal(r.j.comanda.listaEn, null);
  assert.ok((await caja.get("/api/comandas")).j.comandas.some((x) => x.id === c.id), "regresó");
  assert.equal((await accion(caja, { accion: "lista", comandaId: 999999, lista: true })).status, 404);
  assert.equal((await cancelar(caja, c.id, { preparada: false })).status, 200);
});

test("reimprimir: sale otro ticket marcado como copia, sólo con lo que sigue en pie", async () => {
  const [a, b] = menu.sencillos;
  const c = await pedir(mesero, mesa(1), [{ productoId: a.id, cantidad: 2 }, { productoId: b.id, cantidad: 1 }], aparte());
  assert.equal((await cancelar(caja, c.id, { lineaId: c.lineas[1].id, preparada: false })).status, 200);
  assert.equal((await accion(mesero, { accion: "reimprimir", comandaId: c.id })).status, 200, "el mesero puede");
  const copias = trabajos(c.id).filter((t) => t.tipo === "comanda");
  assert.equal(copias.length, 2);
  const copia = JSON.parse(copias[1].contenido);
  assert.equal(copia.reimpresion, true);
  assert.deepEqual(copia.lineas.map((l) => [l.cantidad, l.nombre]), [[2, a.nombre]], "sin lo cancelado");

  assert.equal((await cancelar(caja, c.id, { preparada: false })).status, 200);
  const r = await accion(caja, { accion: "reimprimir", comandaId: c.id });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /cancelada/);
});

test("cancelar siendo mesero: hace falta el PIN de caja o admin", async () => {
  const [a] = menu.sencillos;
  const c = await pedir(mesero, mesa(1), [{ productoId: a.id, cantidad: 3 }], aparte());
  const linea = { lineaId: c.lineas[0].id, cantidad: 1, preparada: false };

  let r = await cancelar(mesero, c.id, linea);
  assert.equal(r.status, 403);
  assert.equal(r.j.pideAutorizacion, true);

  r = await cancelar(mesero, c.id, { ...linea, autoriza: { empleadoId: caja.empleado.id, pin: "000000" } });
  assert.equal(r.status, 403);
  assert.equal(r.j.autorizacion, true, "PIN equivocado del supervisor (la sesión del mesero sigue bien)");
  assert.equal((await mesero.get("/api/sesion")).status, 200);

  r = await cancelar(mesero, c.id, { ...linea, autoriza: { empleadoId: mesero.empleado.id, pin: "123412" } });
  assert.equal(r.status, 403);
  assert.match(r.j.error, /no puede autorizar/, "un mesero no autoriza");

  r = await cancelar(mesero, c.id, { ...linea, autoriza: { empleadoId: caja.empleado.id, pin: "567856" } });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const fila = base.prepare(`SELECT empleado_id, autorizo_id FROM cancelaciones WHERE comanda_id = ?`).get(c.id);
  assert.deepEqual([fila.empleado_id, fila.autorizo_id], [mesero.empleado.id, caja.empleado.id], "queda quién pidió y quién autorizó");
  const aviso = trabajos(c.id).find((t) => t.tipo === "cambio");
  assert.equal(JSON.parse(aviso.contenido).autorizo, "Caja Prueba", "y en el aviso de cocina");

  assert.equal((await cancelar(caja, c.id, { preparada: false })).status, 200);
});

test("cancelar: no más de lo que queda, un reintento no cancela dos veces, y lo cobrado no se toca", async () => {
  const [a] = menu.sencillos;
  const c = await pedir(mesero, mesa(1), [{ productoId: a.id, cantidad: 2 }], aparte());
  const lineaId = c.lineas[0].id;

  let r = await cancelar(caja, c.id, { lineaId, cantidad: 3 });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /Sólo quedan 2/);

  const mismo = { accion: "cancelar", envioId: uuid(), comandaId: c.id, lineaId, cantidad: 1, motivo: "Reintento", preparada: false };
  assert.equal((await accion(caja, mismo)).status, 200);
  assert.equal((await accion(caja, mismo)).status, 200, "el reintento responde bien…");
  r = (await abiertas()).find((x) => x.id === c.cuentaId);
  assert.equal(r.totalCentavos, a.precioCentavos, "…pero se canceló una sola");
  assert.equal(base.prepare(`SELECT count(*) AS n FROM cancelaciones WHERE envio_id = ?`).get(mismo.envioId).n, 1);

  // Se cobra la cuenta: ya no se puede cancelar sin anular el pago.
  const pago = await caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId: c.cuentaId, metodo: "efectivo", montoCentavos: a.precioCentavos, propinaCentavos: 0 });
  assert.equal(pago.status, 200, JSON.stringify(pago.j));
  r = await cancelar(caja, c.id);
  assert.equal(r.status, 409);
  assert.match(r.j.error, /ya se cobró/);
});

test("cancelar toda la única ronda de una cuenta sin pagos la cierra y libera la mesa", async () => {
  const [a, b] = menu.sencillos;
  const c = await pedir(mesero, mesa(1), [{ productoId: a.id, cantidad: 1 }, { productoId: b.id, cantidad: 2 }], aparte());
  const r = await cancelar(caja, c.id, { preparada: false });
  assert.equal(r.status, 200);
  assert.equal(r.j.comanda.estado, "cancelada");
  assert.equal(r.j.comanda.totalCentavos, 0);
  assert.ok(!(await abiertas()).some((x) => x.id === c.cuentaId), "la cuenta ya no está abierta");
  const aviso = JSON.parse(trabajos(c.id).find((t) => t.tipo === "cambio").contenido);
  assert.equal(aviso.completa, true, "el aviso dice CANCELAR TODO");
  assert.deepEqual(aviso.lineas.map((l) => l.cantidad), [1, 2]);

  const otra = await cancelar(caja, c.id);
  assert.equal(otra.status, 422);
  assert.match(otra.j.error, /ya estaba cancelada/);
});

test("un motivo es obligatorio para cancelar", async () => {
  const c = await pedir(mesero, mesa(1), [{ productoId: menu.sencillos[0].id, cantidad: 1 }], aparte());
  const r = await accion(caja, { accion: "cancelar", envioId: uuid(), comandaId: c.id, motivo: " a " });
  assert.equal(r.status, 400);
  assert.match(r.j.error, /motivo/);
  assert.equal((await cancelar(caja, c.id, { preparada: false })).status, 200);
});

test("cuenta aparte sin nombre: lleva la hora del pedido y no se repite en la mesa", async () => {
  const [a] = menu.sencillos;
  const mesaLlamada = async (nombre) => {
    let { mesas } = await (await fetch(`${URL_BASE}/api/mesas`)).json();
    if (!mesas.some((m) => m.nombre.toLowerCase() === nombre.toLowerCase())) {
      await accionAdmin(admin, { accion: "mesa.guardar", nombre });
      ({ mesas } = await (await fetch(`${URL_BASE}/api/mesas`)).json());
    }
    return mesas.find((m) => m.nombre.toLowerCase() === nombre.toLowerCase());
  };
  // Vale igual para Para llevar y para cualquier mesa: se prueba en una propia, que no estorba a las demás pruebas.
  const llevar = await mesaLlamada("Mesa hora prueba");
  const pedirCon = async (mesaId, nombre) => {
    const r = await mesero.post("/api/comandas", { envioId: uuid(), mesaId, cuenta: { tipo: "nueva", nombre }, lineas: [{ productoId: a.id, cantidad: 1 }] });
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.j));
    return (await abiertas()).find((c) => c.id === r.j.comanda.cuentaId);
  };
  const hora = /^\d{2}:\d{2}( \(\d+\))?$/;
  const uno = await pedirCon(llevar.id, "  ");
  const dos = await pedirCon(llevar.id, "");
  assert.match(uno.nombre, hora);
  assert.match(dos.nombre, hora);
  assert.notEqual(uno.nombre, dos.nombre, "dos pedidos en el mismo minuto no se llaman igual");
  assert.equal((await pedirCon(llevar.id, "Lupita")).nombre, "Lupita", "con nombre, se queda el nombre");
});
