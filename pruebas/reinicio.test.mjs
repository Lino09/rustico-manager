// Lo que pasa en un servicio de verdad: el servidor se cae de golpe, la impresora se apaga o se
// queda sin papel. Estas pruebas levantan su propio servidor (para poder matarlo) y una impresora
// de mentira que controlan.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { abrirBase, asegurarTurno, catalogo, entrar, esperar, impresoraDePrueba, pedir, servidorPropio, uuid } from "./ayuda.mjs";

let imp, srv, caja, mesero, menu, base;
before(async () => {
  imp = await impresoraDePrueba();
  srv = await servidorPropio({ PRINTER_URL: imp.url });
  [caja, mesero, menu] = await Promise.all([entrar("Caja Prueba", srv.url), entrar("Mesero Prueba", srv.url), catalogo(srv.url)]);
  base = await abrirBase(srv.dbPath);
  await asegurarTurno(caja, 100_000);
});
after(async () => {
  base?.close();
  await srv?.cerrar();
  await imp?.apagar();
});

/** ¿Llegó a la impresora el ticket de esta comanda? (sin confundir la #1 con la #12) */
const ticketDe = (comandaId) => (t) => t.includes(`Comanda #${comandaId} `);
const impresora = async () => (await (await fetch(`${srv.url}/api/salud`)).json()).impresora;
const trabajo = (comandaId) =>
  base.prepare(`SELECT estado, posible_duplicado AS duplicado FROM trabajos_impresion WHERE comanda_id = ? ORDER BY id LIMIT 1`).get(comandaId);

test("si el servidor se cae de golpe, al volver siguen el turno, la cuenta, el cobro y las sesiones", async () => {
  const [a] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[0].id, [{ productoId: a.id, cantidad: 2 }]);
  const r = await caja.post("/api/caja", {
    accion: "pago.registrar", envioId: uuid(), cuentaId: c.cuentaId, metodo: "efectivo", montoCentavos: a.precioCentavos, propinaCentavos: 1000,
  });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  await esperar(() => imp.trabajos.some(ticketDe(c.id)), 5000, "el ticket de la comanda");
  const antes = (await caja.get("/api/caja")).j.estado;

  await srv.matar(); // como si se colgara la máquina: sin cerrar nada
  await srv.arrancar();

  // Las mismas cookies siguen sirviendo: nadie tiene que volver a poner su PIN.
  const despues = await caja.get("/api/caja");
  assert.equal(despues.status, 200);
  const e = despues.j.estado;
  assert.equal(e.turno.id, antes.turno.id, "el turno sigue abierto");
  assert.deepEqual(e.resumen, antes.resumen, "el corte da lo mismo");
  const cuenta = e.cuentas.find((x) => x.id === c.cuentaId);
  assert.ok(cuenta, "la cuenta sigue abierta");
  assert.equal(cuenta.pagadoCentavos, a.precioCentavos, "con su cobro parcial");
  assert.equal(cuenta.pendienteCentavos, a.precioCentavos, "y lo que falta por cobrar");
  assert.equal((await mesero.get("/api/comandas")).status, 200, "el mesero sigue dentro");
  // El ticket ya había salido: no se vuelve a imprimir.
  assert.equal(imp.trabajos.filter(ticketDe(c.id)).length, 1);
});

test("lo que se estaba imprimiendo cuando se cayó sale otra vez marcado POSIBLE DUPLICADO", async () => {
  imp.colgada = true; // la impresora acepta la conexión y no contesta: queda a media impresión
  const [, b] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[1].id, [{ productoId: b.id, cantidad: 1 }]);
  await esperar(() => trabajo(c.id)?.estado === "imprimiendo", 3000, "que empiece a imprimir");
  await srv.matar();

  imp.colgada = false;
  await srv.arrancar();
  const t = await esperar(() => imp.trabajos.find(ticketDe(c.id)), 8000, "que se reimprima al volver");
  assert.match(t, /POSIBLE DUPLICADO/, "avisa a cocina que revise si ya lo hizo");
  // La impresora lo tiene antes de que la app alcance a anotarlo como impreso.
  await esperar(() => trabajo(c.id).estado === "impreso", 3000, "que quede anotado como impreso");
  assert.equal(trabajo(c.id).duplicado, 1);
});

test("con la impresora apagada los tickets esperan y salen solos, en orden, al prenderla", async () => {
  const [a, b] = menu.sencillos;
  await imp.apagar();
  const comandas = [];
  for (const [i, p] of [a, b, a].entries()) {
    comandas.push(await pedir(mesero, menu.mesas[2 + i].id, [{ productoId: p.id, cantidad: 1 }]));
  }
  const estado = await esperar(async () => {
    const e = await impresora();
    return !e.ok && e;
  }, 5000, "que la app note que la impresora no responde");
  assert.match(estado.error, /apagada o desconectada/);
  assert.equal(comandas.filter((c) => imp.trabajos.some(ticketDe(c.id))).length, 0, "nada salió mientras estaba apagada");

  await imp.prender();
  await esperar(() => comandas.every((c) => imp.trabajos.some(ticketDe(c.id))), 15_000, "que salgan los tres tickets");
  const orden = comandas.map((c) => imp.trabajos.findIndex(ticketDe(c.id)));
  assert.deepEqual(orden, [...orden].sort((x, y) => x - y), "salen en el orden en que se pidieron");
  for (const c of comandas) assert.equal(imp.trabajos.filter(ticketDe(c.id)).length, 1, `la #${c.id} sale una sola vez`);
  await esperar(async () => (await impresora()).ok, 5000, "que la app vea que volvió");
});

test("sin papel: avisa, no pierde el ticket y lo imprime al poner el rollo", async () => {
  imp.papel = "sin";
  const [a] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[5].id, [{ productoId: a.id, cantidad: 1 }]);
  const estado = await esperar(async () => {
    const e = await impresora();
    return !e.ok && e;
  }, 5000, "el aviso de sin papel");
  assert.match(estado.error, /sin papel/);
  assert.equal(trabajo(c.id).estado, "pendiente");

  imp.papel = "ok";
  await esperar(() => imp.trabajos.some(ticketDe(c.id)), 15_000, "que salga al poner papel");
  await esperar(() => trabajo(c.id).estado === "impreso", 3000, "que quede anotado como impreso");
});
