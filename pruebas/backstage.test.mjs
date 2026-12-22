// /backstage: consultas de sólo lectura (en otro proceso, con tiempo límite), visores de tickets y
// avisos a las pantallas que se elijan (cada quien da su "Enterado") y/o a las impresoras.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import Database from "better-sqlite3";
import { migraciones, migrar } from "../lib/db/migraciones.mjs";
import {
  asegurarTurno,
  catalogo,
  clienteCon,
  entrar,
  escucharEventos,
  esperar,
  impresoraDePrueba,
  pedir,
  servidorPropio,
  URL_BASE,
  uuid,
} from "./ayuda.mjs";

let admin, caja, mesero, menu;
before(async () => {
  [admin, caja, mesero] = await Promise.all([entrar("Admin Prueba"), entrar("Caja Prueba"), entrar("Mesero Prueba")]);
  await asegurarTurno(caja);
  menu = await catalogo();
});

const consulta = (cliente, sql) => cliente.post("/api/backstage", { accion: "consulta", sql });

test("sólo un administrador entra", async () => {
  assert.equal((await clienteCon().get("/api/backstage")).status, 401);
  assert.equal((await mesero.get("/api/backstage")).status, 403);
  assert.equal((await caja.get("/api/backstage")).status, 403);
  assert.equal((await consulta(caja, "SELECT 1")).status, 403);
  assert.equal((await mesero.get(`/api/backstage?comanda=1`)).status, 403);
  const r = await admin.get("/api/backstage");
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const comandas = r.j.estado.tablas.find((t) => t.nombre === "comandas");
  assert.ok(comandas.columnas.includes("total_centavos"));
  assert.ok(r.j.estado.tablas.some((t) => t.nombre === "avisos"));
  // Todos los activos, por grupo: meseros, caja, cocina, admin.
  const roles = r.j.estado.personas.map((p) => p.rol);
  assert.deepEqual([...new Set(roles)], ["mesero", "caja", "cocina", "admin"].filter((x) => roles.includes(x)));
  for (const n of ["Mesero Prueba", "Caja Prueba", "Admin Prueba"]) assert.ok(r.j.estado.personas.some((p) => p.nombre === n), n);
  assert.deepEqual(r.j.estado.impresoras, { configurada: false, cajaAparte: false });
});

test("una consulta trae columnas con su tabla de origen y las filas", async () => {
  const c = await pedir(mesero, menu.mesas[0].id, [{ productoId: menu.sencillos[0].id, cantidad: 2 }]);
  const r = await consulta(admin, `SELECT c.id AS comanda, c.total_centavos, m.nombre, 1 + 1 AS dos FROM comandas c JOIN mesas m ON m.id = c.mesa_id WHERE c.id = ${c.id}`);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.columnas, [
    { nombre: "comanda", tabla: "comandas", columna: "id" },
    { nombre: "total_centavos", tabla: "comandas", columna: "total_centavos" },
    { nombre: "nombre", tabla: "mesas", columna: "nombre" },
    { nombre: "dos", tabla: null, columna: null },
  ]);
  assert.deepEqual(r.j.filas, [[c.id, c.totalCentavos, menu.mesas[0].nombre, 2]]);
  assert.equal(r.j.truncado, false);

  // El visor de la comanda: sus tickets tal como se mandaron a imprimir.
  const v = await admin.get(`/api/backstage?comanda=${c.id}`);
  assert.equal(v.status, 200, JSON.stringify(v.j));
  assert.ok(v.j.zona);
  const t = v.j.tickets.find((x) => x.titulo === `Comanda #${c.id}`);
  assert.ok(t, JSON.stringify(v.j.tickets.map((x) => x.titulo)));
  assert.match(t.renglones.map((x) => x.texto).join("\n"), new RegExp(menu.sencillos[0].nombre, "i"));
  const uno = await admin.get(`/api/backstage?ticket=${t.id}`);
  assert.equal(uno.status, 200);
  assert.deepEqual(uno.j.tickets, [t]);
  assert.equal((await admin.get(`/api/backstage?ticket=999999`)).status, 404);

  // Se cobra, para no dejar la mesa con cuenta abierta a las pruebas que siguen.
  const cu = (await caja.get("/api/caja")).j.estado.cuentas.find((x) => x.id === c.cuentaId);
  const pago = await caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId: c.cuentaId, metodo: "efectivo", montoCentavos: cu.pendienteCentavos, propinaCentavos: 0 });
  assert.equal(pago.status, 200, JSON.stringify(pago.j));
});

test("no se puede escribir: ni UPDATE, ni DELETE, ni PRAGMA que cambie algo", async () => {
  const antes = (await consulta(admin, "SELECT count(*) FROM mesas")).j.filas[0][0];
  for (const sql of [
    "DELETE FROM mesas",
    "UPDATE mesas SET nombre = 'x'",
    "INSERT INTO mesas (nombre) VALUES ('x')",
    "DROP TABLE mesas",
    "CREATE TABLE x (a)",
    "PRAGMA user_version = 99",
    "ATTACH DATABASE '/tmp/otra.db' AS otra",
  ]) {
    const r = await consulta(admin, sql);
    assert.equal(r.status, 400, `${sql} → ${r.status}`);
    assert.match(r.j.error, /sólo se puede consultar/, sql);
  }
  // Con RETURNING una escritura parece una consulta que trae filas: la base en sólo lectura la frena.
  const r = await consulta(admin, "DELETE FROM mesas RETURNING id");
  assert.equal(r.status, 400, JSON.stringify(r.j));
  assert.equal((await consulta(admin, "SELECT count(*) FROM mesas")).j.filas[0][0], antes);
});

test("errores en palabras de aquí", async () => {
  let r = await consulta(admin, "SELECT 1; SELECT 2");
  assert.equal(r.status, 400);
  assert.match(r.j.error, /Una consulta a la vez/);
  r = await consulta(admin, "SELECT * FROM no_existe");
  assert.equal(r.status, 400);
  assert.match(r.j.error, /no such table: no_existe/);
  r = await consulta(admin, "   ");
  assert.equal(r.status, 400);
  assert.match(r.j.error, /Escribe una consulta/);
});

test("trae como máximo 2000 filas y avisa que hay más", async () => {
  const r = await consulta(admin, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n LIMIT 5000) SELECT i FROM n");
  assert.equal(r.status, 200, JSON.stringify(r.j).slice(0, 200));
  assert.equal(r.j.filas.length, 2000);
  assert.equal(r.j.truncado, true);
});

test("una consulta que no termina se corta a los 15 s, y mientras el servidor sigue atendiendo", async () => {
  const inicio = Date.now();
  const lenta = consulta(admin, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) FROM n");
  // Mientras corre, los meseros siguen: el servidor no se queda trabado.
  await new Promise((r) => setTimeout(r, 1000));
  const t0 = Date.now();
  const salud = await fetch(`${URL_BASE}/api/salud`);
  assert.equal(salud.status, 200);
  assert.ok(Date.now() - t0 < 1000, `/api/salud tardó ${Date.now() - t0} ms`);
  const r = await lenta;
  assert.equal(r.status, 408, JSON.stringify(r.j));
  assert.match(r.j.error, /tardó más de 15 s/);
  assert.ok(Date.now() - inicio < 25_000);
});

const personaId = async (nombre) => (await admin.get("/api/backstage")).j.estado.personas.find((p) => p.nombre === nombre).id;
const enviar = (a) => admin.post("/api/backstage", { accion: "aviso.enviar", impresoras: [], ...a });
const pendientes = async (cliente) => (await cliente.get("/api/avisos")).j.avisos.map((a) => a.id);

test("un aviso a meseros y caja: sale a cada quien, en vivo, y cada uno da su Enterado", async () => {
  const [idMesero, idCaja] = [await personaId("Mesero Prueba"), await personaId("Caja Prueba")];
  const eventos = await escucharEventos(mesero);
  try {
    const r = await enviar({ texto: "Mesa 4 pidió que no le pongan cebolla a nada", empleadoIds: [idMesero, idCaja] });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    const aviso = r.j.aviso;
    assert.equal(aviso.de, "Admin Prueba");
    // Mesero Prueba es el único mesero: se nombra, no "todos los meseros".
    assert.equal(aviso.paraTexto, "Mesero Prueba, Caja Prueba");
    assert.deepEqual(aviso.impresoras, []);
    assert.deepEqual(
      aviso.destinos.map((d) => [d.nombre, d.leidoEn]),
      [
        ["Caja Prueba", null],
        ["Mesero Prueba", null],
      ],
    );
    await eventos.esperar((e) => e.tipo === "avisos", "el evento de aviso nuevo");

    assert.ok((await pendientes(mesero)).includes(aviso.id));
    assert.ok((await pendientes(caja)).includes(aviso.id));
    assert.ok(!(await pendientes(admin)).includes(aviso.id), "a quien no se eligió no le sale");
    assert.equal((await clienteCon().get("/api/avisos")).status, 401);

    // El mesero da Enterado: a él se le quita; a caja todavía no.
    const p = await mesero.post("/api/avisos", { accion: "leido", id: aviso.id });
    assert.equal(p.status, 200, JSON.stringify(p.j));
    assert.ok(!p.j.avisos.some((a) => a.id === aviso.id));
    assert.ok((await pendientes(caja)).includes(aviso.id));
    let b = (await admin.get("/api/backstage")).j.estado.avisos.find((a) => a.id === aviso.id);
    assert.ok(b.destinos.find((d) => d.nombre === "Mesero Prueba").leidoEn);
    assert.equal(b.destinos.find((d) => d.nombre === "Caja Prueba").leidoEn, null);

    // Alguien a quien no le tocó no puede darlo por leído por otros.
    await admin.post("/api/avisos", { accion: "leido", id: aviso.id });
    assert.ok((await pendientes(caja)).includes(aviso.id));
    await caja.post("/api/avisos", { accion: "leido", id: aviso.id });
    b = (await admin.get("/api/backstage")).j.estado.avisos.find((a) => a.id === aviso.id);
    assert.ok(b.destinos.every((d) => d.leidoEn));
    // Otra vez no hace nada.
    assert.equal((await caja.post("/api/avisos", { accion: "leido", id: aviso.id })).status, 200);
  } finally {
    eventos.cerrar();
  }
});

test("sin impresora configurada, un aviso sólo para imprimir no se puede mandar", async () => {
  const r = await enviar({ texto: "Revisen el gas", empleadoIds: [], impresoras: ["cocina"] });
  assert.equal(r.status, 400);
  assert.match(r.j.error, /no hay impresora/);
});

test("avisos inválidos", async () => {
  let r = await enviar({ texto: "hola", empleadoIds: [999999] });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /ya no está activo/);
  r = await enviar({ texto: "  ", empleadoIds: [await personaId("Caja Prueba")] });
  assert.equal(r.status, 400);
  r = await enviar({ texto: "x".repeat(301), empleadoIds: [await personaId("Caja Prueba")] });
  assert.equal(r.status, 400);
  r = await enviar({ texto: "hola", empleadoIds: [] });
  assert.equal(r.status, 400);
  assert.match(r.j.error, /Elige a quién/);
  r = await enviar({ texto: "hola", empleadoIds: [], impresoras: ["sala"] });
  assert.equal(r.status, 400);
  assert.equal((await caja.post("/api/backstage", { accion: "aviso.enviar", texto: "hola", empleadoIds: [], impresoras: [] })).status, 403);
});

test("impresoras por separado: cada aviso sale sólo en la que se eligió", async () => {
  const [impCocina, impCaja] = await Promise.all([impresoraDePrueba(), impresoraDePrueba()]);
  const srv = await servidorPropio({ PRINTER_URL: impCocina.url, PRINTER_CAJA_URL: impCaja.url });
  try {
    const yo = await entrar("Admin Prueba", srv.url);
    const estado = (await yo.get("/api/backstage")).j.estado;
    assert.deepEqual(estado.impresoras, { configurada: true, cajaAparte: true });
    const mandar = (texto, impresoras, empleadoIds = []) => yo.post("/api/backstage", { accion: "aviso.enviar", texto, empleadoIds, impresoras });
    const en = (imp, texto) => imp.trabajos.some((t) => t.includes(texto));

    // Sólo cocina, sin pantalla.
    let r = await mandar("SOLO COCINA gas", ["cocina"]);
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.equal(r.j.aviso.paraTexto, "");
    assert.deepEqual(r.j.aviso.destinos, []);
    await esperar(() => en(impCocina, "SOLO COCINA"), 5000, "el aviso en cocina");
    // Sólo caja, y además en la pantalla de caja.
    const idCaja = estado.personas.find((p) => p.nombre === "Caja Prueba").id;
    r = await mandar("SOLO CAJA fondo", ["caja"], [idCaja]);
    assert.equal(r.status, 200, JSON.stringify(r.j));
    await esperar(() => en(impCaja, "SOLO CAJA"), 5000, "el aviso en caja");
    // Las dos.
    await mandar("LAS DOS cierre", ["cocina", "caja"]);
    await esperar(() => en(impCocina, "LAS DOS") && en(impCaja, "LAS DOS"), 5000, "el aviso en las dos");

    assert.ok(!en(impCaja, "SOLO COCINA"), "lo de cocina no sale en caja");
    assert.ok(!en(impCocina, "SOLO CAJA"), "lo de caja no sale en cocina");
    const ticket = impCocina.trabajos.find((t) => t.includes("SOLO COCINA"));
    assert.match(ticket, /AVISO/);
    assert.match(ticket, /De: Admin Prueba/);
    assert.match(impCaja.trabajos.find((t) => t.includes("SOLO CAJA")), /Para: Caja Prueba/);

    // En backstage, el ticket se ve como "Aviso" y en su impresora.
    const q = await yo.post("/api/backstage", {
      accion: "consulta",
      sql: "SELECT id AS ticket_id, tipo FROM trabajos_impresion WHERE tipo IN ('aviso', 'nota') ORDER BY id",
    });
    const tickets = await Promise.all(q.j.filas.map(async ([id]) => (await yo.get(`/api/backstage?ticket=${id}`)).j.tickets[0]));
    assert.deepEqual(
      tickets.map((t) => [t.titulo, t.impresora]),
      [
        ["Aviso", "cocina"],
        ["Aviso", "caja"],
        ["Aviso", "cocina"],
        ["Aviso", "caja"],
      ],
    );
  } finally {
    await srv.cerrar();
    await impCocina.apagar();
    await impCaja.apagar();
  }
});

test("con una sola impresora, pedir cocina y caja imprime una vez", async () => {
  const imp = await impresoraDePrueba();
  const srv = await servidorPropio({ PRINTER_URL: imp.url });
  try {
    const yo = await entrar("Admin Prueba", srv.url);
    assert.deepEqual((await yo.get("/api/backstage")).j.estado.impresoras, { configurada: true, cajaAparte: false });
    const r = await yo.post("/api/backstage", { accion: "aviso.enviar", texto: "UNA VEZ", empleadoIds: [], impresoras: ["cocina", "caja"] });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.deepEqual(r.j.aviso.impresoras, ["cocina"]);
    await esperar(() => imp.trabajos.some((t) => t.includes("UNA VEZ")), 5000, "el aviso impreso");
    await new Promise((res) => setTimeout(res, 500));
    assert.equal(imp.trabajos.filter((t) => t.includes("UNA VEZ")).length, 1);
  } finally {
    await srv.cerrar();
    await imp.apagar();
  }
});

test("migración 22: las notas a caja de antes pasan a avisos, con quién las leyó", () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  // Hasta la 21, con dos cajeros, un mesero y dos notas: una a todas las cajas ya leída, otra a una persona.
  const hasta21 = migraciones.slice(0, 21);
  db.transaction(() => {
    for (const m of hasta21) db.exec(m);
    db.pragma(`user_version = ${hasta21.length}`);
  })();
  const emp = db.prepare("INSERT INTO empleados (nombre, rol, pin_hash) VALUES (?, ?, 'x')");
  const [c1, c2, m1, a1] = [["Caja Uno", "caja"], ["Caja Dos", "caja"], ["Mesero", "mesero"], ["Jefe", "admin"]].map(([n, r]) => Number(emp.run(n, r).lastInsertRowid));
  db.prepare("INSERT INTO notas_caja (texto, de_empleado_id, para_empleado_id, imprimir, leida_en, leida_por) VALUES (?, ?, ?, ?, ?, ?)").run("A todas", a1, null, 1, "2026-12-20T10:00:00.000Z", c2);
  db.prepare("INSERT INTO notas_caja (texto, de_empleado_id, para_empleado_id, imprimir) VALUES (?, ?, ?, 0)").run("A Caja Uno", a1, c1);

  migrar(db, () => {});
  const avisos = db.prepare("SELECT id, texto, para_texto, impresoras FROM avisos ORDER BY id").all();
  assert.deepEqual(
    avisos.map((a) => [a.texto, a.para_texto, a.impresoras]),
    [
      ["A todas", "caja", '["caja"]'],
      ["A Caja Uno", "Caja Uno", "[]"],
    ],
  );
  const destinos = db.prepare("SELECT aviso_id, empleado_id, leido_en FROM aviso_destinos ORDER BY aviso_id, empleado_id").all();
  assert.deepEqual(
    destinos.map((d) => [d.aviso_id, d.empleado_id, d.leido_en]),
    [
      [avisos[0].id, c1, "2026-12-20T10:00:00.000Z"],
      [avisos[0].id, c2, "2026-12-20T10:00:00.000Z"],
      [avisos[0].id, a1, "2026-12-20T10:00:00.000Z"],
      [avisos[1].id, c1, null],
    ],
  );
  assert.ok(!destinos.some((d) => d.empleado_id === m1), "los meseros no estaban en 'todas las cajas'");
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  db.close();
});
