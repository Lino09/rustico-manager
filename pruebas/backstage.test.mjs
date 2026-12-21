// /backstage: consultas de sólo lectura (en otro proceso, con tiempo límite), visores de tickets y
// notas a caja con su "Enterado".
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { asegurarTurno, catalogo, clienteCon, entrar, escucharEventos, pedir, URL_BASE, uuid } from "./ayuda.mjs";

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
  assert.ok(r.j.estado.tablas.some((t) => t.nombre === "notas_caja"));
  assert.ok(r.j.estado.cajeros.some((e) => e.nombre === "Caja Prueba"));
  assert.ok(!r.j.estado.cajeros.some((e) => e.rol === "mesero"));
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

test("notas a caja: salen en caja, avisan en vivo y se quitan con Enterado", async () => {
  const eventos = await escucharEventos(caja);
  try {
    const r = await admin.post("/api/backstage", { accion: "nota.enviar", texto: "Se acabó el cambio de $500", paraEmpleadoId: null, imprimir: false });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    const nota = r.j.nota;
    assert.equal(nota.de, "Admin Prueba");
    assert.equal(nota.para, null);
    assert.equal(nota.leidaEn, null);
    await eventos.esperar((e) => e.tipo === "notas", "el aviso de nota nueva");

    let p = await caja.get("/api/notas");
    assert.equal(p.status, 200);
    assert.ok(p.j.notas.some((n) => n.id === nota.id && n.texto === "Se acabó el cambio de $500"));
    assert.equal((await mesero.get("/api/notas")).status, 403, "los meseros no ven las notas de caja");

    p = await caja.post("/api/notas", { accion: "leida", id: nota.id });
    assert.equal(p.status, 200, JSON.stringify(p.j));
    assert.ok(!p.j.notas.some((n) => n.id === nota.id));
    const enBackstage = (await admin.get("/api/backstage")).j.estado.notas.find((n) => n.id === nota.id);
    assert.equal(enBackstage.leidaPor, "Caja Prueba");
    assert.ok(enBackstage.leidaEn);
    // Dar "Enterado" otra vez no hace nada.
    assert.equal((await caja.post("/api/notas", { accion: "leida", id: nota.id })).status, 200);
  } finally {
    eventos.cerrar();
  }
});

test("una nota para alguien en específico sólo la ve esa persona", async () => {
  const estado = (await admin.get("/api/backstage")).j.estado;
  const yo = estado.cajeros.find((e) => e.nombre === "Admin Prueba");
  const r = await admin.post("/api/backstage", { accion: "nota.enviar", texto: "Sólo para el admin", paraEmpleadoId: yo.id, imprimir: false });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.ok(!(await caja.get("/api/notas")).j.notas.some((n) => n.id === r.j.nota.id));
  assert.ok((await admin.get("/api/notas")).j.notas.some((n) => n.id === r.j.nota.id));
  // Caja no puede darla por leída en su nombre.
  await caja.post("/api/notas", { accion: "leida", id: r.j.nota.id });
  assert.ok((await admin.get("/api/notas")).j.notas.some((n) => n.id === r.j.nota.id));
  await admin.post("/api/notas", { accion: "leida", id: r.j.nota.id });
});

test("una nota impresa sale en la impresora de caja, con su ticket", async () => {
  const r = await admin.post("/api/backstage", { accion: "nota.enviar", texto: "Revisen el fondo antes del corte", paraEmpleadoId: null, imprimir: true });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const q = await consulta(admin, `SELECT id AS ticket_id FROM trabajos_impresion WHERE tipo = 'nota' ORDER BY id DESC LIMIT 1`);
  const id = q.j.filas[0][0];
  const t = (await admin.get(`/api/backstage?ticket=${id}`)).j.tickets[0];
  assert.equal(t.titulo, "Nota para caja");
  assert.equal(t.impresora, "caja");
  const texto = t.renglones.map((x) => x.texto).join("\n");
  assert.match(texto, /NOTA PARA CAJA/);
  assert.match(texto, /Revisen el fondo/);
  assert.match(texto, /De: Admin Prueba/);
  await caja.post("/api/notas", { accion: "leida", id: r.j.nota.id });
});

test("notas inválidas", async () => {
  const meseroId = (await consulta(admin, "SELECT id FROM empleados WHERE rol = 'mesero' LIMIT 1")).j.filas[0][0];
  let r = await admin.post("/api/backstage", { accion: "nota.enviar", texto: "hola", paraEmpleadoId: meseroId, imprimir: false });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /no entra a Caja/);
  r = await admin.post("/api/backstage", { accion: "nota.enviar", texto: "  ", paraEmpleadoId: null, imprimir: false });
  assert.equal(r.status, 400);
  r = await admin.post("/api/backstage", { accion: "nota.enviar", texto: "x".repeat(301), paraEmpleadoId: null, imprimir: false });
  assert.equal(r.status, 400);
  assert.equal((await caja.post("/api/backstage", { accion: "nota.enviar", texto: "hola", paraEmpleadoId: null, imprimir: false })).status, 403);
});
