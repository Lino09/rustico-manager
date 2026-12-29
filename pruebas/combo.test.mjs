// El combo: el mesero elige la pizza y la salsa; cocina ve cada platillo, se cobra un solo precio
// y el inventario descuenta la receta de cada cosa. Con servidor e impresora propios.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import Database from "better-sqlite3";
import { migrar } from "../lib/db/migraciones.mjs";
import { accionAdmin, asegurarTurno, catalogo, entrar, esperar, impresoraDePrueba, servidorPropio, uuid } from "./ayuda.mjs";

let srv, imp, mesero, admin, menu, combo;
const prod = (codigo) => menu.productos.find((p) => p.codigo === codigo);
const opcion = (grupo, nombre) => menu.grupos.find((g) => g.nombre === grupo).opciones.find((o) => o.nombre === nombre).id;
before(async () => {
  imp = await impresoraDePrueba();
  srv = await servidorPropio({ PRINTER_URL: imp.url });
  let caja;
  [mesero, caja, admin] = await Promise.all([entrar("Mesero Prueba", srv.url), entrar("Caja Prueba", srv.url), entrar("Admin Prueba", srv.url)]);
  await asegurarTurno(caja);
  menu = await catalogo(srv.url);
  combo = prod("CMB-1");
});
after(async () => {
  await srv?.cerrar();
  await imp?.apagar();
});

const HAM = "Hamburguesa clásica";
const enviar = (opciones, cantidad = 1, productoId = combo.id) =>
  mesero.post("/api/comandas", { envioId: uuid(), mesaId: menu.mesas[0].id, cuenta: { tipo: "nueva", nombre: uuid().slice(0, 6) }, lineas: [{ productoId, cantidad, opciones }] });
const inventario = async (a) => {
  const r = await admin.post("/api/inventario", a);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return r.j.estado;
};
const guardar = async (codigo, cambios) => {
  const e = (await admin.get("/api/admin")).j;
  const p = (e.estado ?? e).productos.find((x) => x.codigo === codigo);
  const { nombre, precioCentavos, categoriaId, descripcion, grupos, combo: trae } = p;
  return admin.post("/api/admin", { accion: "producto.guardar", id: p.id, nombre, codigo, precioCentavos, categoriaId, descripcion, grupos, combo: trae, ...cambios });
};

let comanda;
// Para simular una base de antes (user_version 22 a 26): lo que agregaron las migraciones 27 en adelante.
const SIN_LO_NUEVO = `
  DROP TABLE receta_preparaciones; DROP TABLE preparacion_items; DROP TABLE preparaciones;
  ALTER TABLE insumos DROP COLUMN receta_cambio_en;
`;

test("un combo cobra $450 y cocina ve la pizza, las alitas con su salsa y la hamburguesa", async () => {
  const r = await enviar([opcion("Pizza", "Peperoni"), opcion("Salsa", "BBQ"), opcion("Hamburguesa", HAM)], 2);
  assert.equal(r.status, 201, JSON.stringify(r.j));
  comanda = r.j.comanda;
  assert.equal(comanda.totalCentavos, 90_000);
  assert.deepEqual(comanda.lineas.map((l) => l.nombre), ["Combo regular"]);
  assert.deepEqual(comanda.lineas[0].opciones.map((o) => o.nombre), ["Pizza Peperoni", "Alitas (BBQ)", "Hamburguesa clásica"]);
  const ticket = await esperar(() => imp.trabajos.find((t) => t.includes(`Comanda #${comanda.id} `)));
  for (const t of ["2 x Combo regular", "PIZZA PEPERONI", "ALITAS (BBQ)", "HAMBURGUESA CL"]) assert.ok(ticket.includes(t), t);
});

test("la cuenta dice Combo regular y lo elegido, con un solo precio", async () => {
  const r = await mesero.post("/api/cuentas", { accion: "imprimir", cuentaId: comanda.cuentaId });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const ticket = await esperar(() => imp.trabajos.find((t) => t.includes("Combo regular") && !t.includes("Comanda #")));
  assert.match(ticket, /Pizza Peperoni, Alitas \(BBQ\)/);
  assert.equal(ticket.match(/900\.00/g).length >= 1, true);
  assert.doesNotMatch(ticket, /450\.00|\+\$/);
});

test("pizza especial o hamburguesa especial suben $50 cada una", async () => {
  const pedido = async (pizza, hamburguesa) => {
    const r = await enviar([opcion("Pizza", pizza), opcion("Salsa", "BBQ"), opcion("Hamburguesa", hamburguesa)]);
    assert.equal(r.status, 201, JSON.stringify(r.j));
    assert.equal(r.j.comanda.lineas[0].nombre, "Combo especial");
    return [r.j.comanda.totalCentavos, ...r.j.comanda.lineas[0].opciones.map((o) => o.nombre)];
  };
  assert.deepEqual(await pedido("Arrachera", HAM), [50_000, "Pizza Arrachera", "Alitas (BBQ)", HAM]);
  assert.deepEqual(await pedido("Hawaiana", "Hamburguesa hawaiana"), [50_000, "Pizza Hawaiana", "Alitas (BBQ)", "Hamburguesa hawaiana"]);
  assert.deepEqual(await pedido("4 quesos", "Hamburguesa suprema"), [55_000, "Pizza 4 quesos", "Alitas (BBQ)", "Hamburguesa suprema"]);
});

test("sin elegir pizza, salsa o hamburguesa no pasa", async () => {
  assert.equal((await enviar([opcion("Pizza", "Peperoni")])).status, 422);
  assert.equal((await enviar([opcion("Salsa", "BBQ"), opcion("Hamburguesa", HAM)])).status, 422);
  assert.equal((await enviar([opcion("Pizza", "Peperoni"), opcion("Salsa", "BBQ")])).status, 422);
});

test("el inventario descuenta la receta de cada platillo y la cancelación la devuelve", async () => {
  const crear = async (nombre) => (await inventario({ accion: "insumo.guardar", nombre, unidad: "g", minimo: 0 })).insumos.find((i) => i.nombre === nombre).id;
  const masa = await crear("Masa combo");
  const pollo = await crear("Pollo combo");
  const carne = await crear("Carne combo");
  const salsa = await crear("Salsa combo");
  for (const [dueno, insumoId, cantidad] of [
    [{ productoId: prod("PZC-HAW").id }, masa, 100],
    [{ opcionId: opcion("Tamaño", "Grande") }, masa, 50],
    [{ productoId: prod("PZC-PEP").id }, masa, 999], // no es la elegida
    [{ productoId: prod("ALI-ALI").id }, pollo, 300],
    [{ opcionId: opcion("Salsa", "Búfalo") }, salsa, 40],
    [{ productoId: prod("HAM-CLA").id }, carne, 150],
  ]) await inventario({ accion: "receta.guardar", ...dueno, items: [{ insumoId, cantidad }] });
  const stock = async () => {
    const { insumos } = (await admin.get("/api/inventario")).j.estado;
    return [masa, pollo, salsa, carne].map((id) => insumos.find((i) => i.id === id).stock);
  };

  const r = await enviar([opcion("Pizza", "Hawaiana"), opcion("Salsa", "Búfalo"), opcion("Hamburguesa", HAM)], 2);
  assert.equal(r.status, 201, JSON.stringify(r.j));
  assert.deepEqual(await stock(), [-300, -600, -80, -300]);

  const c = await admin.post("/api/comandas/acciones", {
    envioId: uuid(),
    accion: "cancelar",
    comandaId: r.j.comanda.id,
    motivo: "Prueba",
    lineaId: r.j.comanda.lineas[0].id,
    cantidad: 1,
  });
  assert.equal(c.status, 200, JSON.stringify(c.j));
  assert.deepEqual(await stock(), [-150, -300, -40, -150]);

  // Con receta propia del combo, sólo se gasta ésa.
  await inventario({ accion: "receta.guardar", productoId: combo.id, items: [{ insumoId: carne, cantidad: 1 }] });
  await enviar([opcion("Pizza", "Hawaiana"), opcion("Salsa", "BBQ"), opcion("Hamburguesa", HAM)]);
  assert.deepEqual(await stock(), [-150, -300, -40, -151]);
  await inventario({ accion: "receta.guardar", productoId: combo.id, items: [] });
});

test("agotado: una pizza sólo se quita de las opciones; las alitas agotan el combo", async () => {
  const agotar = (codigo, agotado) => accionAdmin(admin, { accion: "producto.agotado", id: prod(codigo).id, agotado });
  const pep = opcion("Pizza", "Peperoni");
  await agotar("PZC-PEP", true);
  let c = (await catalogo(srv.url)).productos.find((p) => p.id === combo.id);
  assert.equal(c.agotado, false);
  assert.deepEqual(c.opcionesAgotadas, [pep]);
  const r = await enviar([pep, opcion("Salsa", "BBQ"), opcion("Hamburguesa", HAM)]);
  assert.equal(r.status, 422);
  assert.match(r.j.error, /ya no hay Pizza Peperoni; elige otra/);
  assert.equal((await enviar([opcion("Pizza", "Margarita"), opcion("Salsa", "BBQ"), opcion("Hamburguesa", HAM)])).status, 201);
  await agotar("PZC-PEP", false);

  await agotar("ALI-ALI", true);
  c = (await catalogo(srv.url)).productos.find((p) => p.id === combo.id);
  assert.equal(c.agotado, true);
  const e = (await admin.get("/api/admin")).j;
  assert.deepEqual((e.estado ?? e).productos.find((p) => p.id === combo.id).falta, ["Alitas"], "Admin dice por qué");
  assert.equal((await enviar([pep, opcion("Salsa", "BBQ"), opcion("Hamburguesa", HAM)])).status, 422);
  await agotar("ALI-ALI", false);
});

test("Admin arma otro combo; no deja huecos ni combos dentro de combos", async () => {
  const salsa = menu.grupos.find((g) => g.nombre === "Salsa").id;
  const tamano = menu.grupos.find((g) => g.nombre === "Tamaño").id;
  const parte = (codigo, mas = {}) => ({ productoId: prod(codigo).id, cantidad: 1, opcionId: null, fijas: [], ...mas });
  const nuevo = (cambios) =>
    admin.post("/api/admin", { accion: "producto.guardar", nombre: "Combo dos", codigo: "CMB-2", precioCentavos: 30_000, categoriaId: null, descripcion: null, grupos: [salsa, tamano], ...cambios });

  let r = await nuevo({ grupos: [], combo: [parte("ALI-ALI")] });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /falta decidir Salsa/);
  r = await nuevo({ combo: [parte("CMB-1")] });
  assert.match(r.j.error, /es un combo/);
  r = await nuevo({ combo: [parte("ALI-ALI", { opcionId: opcion("Pizza", "Peperoni") })] });
  assert.match(r.j.error, /depende de una opción/);
  r = await guardar("HAM-CLA", { combo: [parte("PZC-PEP", { fijas: [opcion("Tamaño", "Chica")] })] });
  assert.match(r.j.error, /ya va en Combo/);

  // La misma salsa para dos platillos y el tamaño con costo extra, cobrado una vez.
  r = await nuevo({ combo: [parte("ALI-ALI", { cantidad: 2 }), parte("PZC-PEP"), parte("PZC-HAW", { fijas: [opcion("Tamaño", "Chica")] })] });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const id = (await catalogo(srv.url)).productos.find((p) => p.codigo === "CMB-2").id;
  const p = await enviar([opcion("Salsa", "BBQ"), opcion("Tamaño", "Grande")], 1, id);
  assert.equal(p.j.comanda.totalCentavos, 40_000);
  assert.deepEqual(p.j.comanda.lineas[0].opciones.map((o) => [o.nombre, o.precioExtraCentavos]), [
    ["2 Alitas (BBQ)", 0],
    ["Pizza Peperoni (Grande)", 10_000],
    ["Pizza Hawaiana", 0],
  ]);
});

test("lo que lleva un combo no se quita del menú ni se borra su opción fija; sin 'combo' no se toca", async () => {
  let r = await admin.post("/api/admin", { accion: "producto.activo", id: prod("HAM-CLA").id, activo: false });
  assert.equal(r.status, 409);
  r = await admin.post("/api/admin", { accion: "producto.borrar", id: prod("HAM-CLA").id });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /Va en Combo; quítalo de ahí primero/);
  // Con el combo fuera del menú ya no estorba.
  await accionAdmin(admin, { accion: "producto.activo", id: combo.id, activo: false });
  await accionAdmin(admin, { accion: "producto.activo", id: prod("HAM-CLA").id, activo: false });
  for (const p of [prod("HAM-CLA"), combo]) await accionAdmin(admin, { accion: "producto.activo", id: p.id, activo: true });
  r = await admin.post("/api/admin", { accion: "opcion.borrar", id: opcion("Tamaño", "Grande") });
  assert.equal(r.status, 409);
  r = await guardar("CMB-1", { precioCentavos: 46_000, combo: undefined });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const p = await enviar([opcion("Pizza", "Peperoni"), opcion("Salsa", "BBQ"), opcion("Hamburguesa", HAM)]);
  assert.equal(p.j.comanda.totalCentavos, 46_000);
  assert.equal(p.j.comanda.lineas[0].opciones.length, 3);
});

test("una base que ya tenía el menú queda con el combo armado al actualizar", async () => {
  const propio = await servidorPropio();
  try {
    await propio.matar();
    const db = new Database(propio.dbPath);
    const ver = () => ({
      trae: db.prepare(`SELECT p.codigo, cp.cantidad, o.nombre AS si, o.precio_extra_centavos AS extra, cp.fijas
        FROM combo_platillos cp JOIN productos p ON p.id = cp.producto_id LEFT JOIN opciones o ON o.id = cp.opcion_id ORDER BY cp.orden, cp.id`).all(),
      grupos: db.prepare(`SELECT g.codigo, g.nombre FROM producto_grupos pg JOIN grupos_opciones g ON g.id = pg.grupo_id JOIN productos p ON p.id = pg.producto_id
        WHERE p.codigo = 'CMB-1' ORDER BY pg.orden`).all(),
      descripcion: db.prepare(`SELECT descripcion FROM productos WHERE codigo = 'CMB-1'`).pluck().get(),
    });
    const delArchivo = ver();
    assert.equal(delArchivo.trae.length, 11 + 1 + 6);
    // Como estaba el menú antes de los combos.
    db.exec(`
      ${SIN_LO_NUEVO}
      DROP TABLE producto_opcion_extra;
      DROP TABLE combo_platillos;
      DELETE FROM producto_grupos WHERE grupo_id IN (SELECT id FROM grupos_opciones WHERE codigo = 'hamburguesa-combo');
      DELETE FROM opciones WHERE grupo_id IN (SELECT id FROM grupos_opciones WHERE codigo = 'hamburguesa-combo');
      DELETE FROM grupos_opciones WHERE codigo = 'hamburguesa-combo';
      DELETE FROM opciones WHERE precio_extra_centavos > 0 AND grupo_id = (SELECT id FROM grupos_opciones WHERE codigo = 'pizza-combo');
      UPDATE grupos_opciones SET nombre = 'Pizza clásica' WHERE codigo = 'pizza-combo';
      UPDATE productos SET descripcion = 'Pizza clásica grande, orden de alitas y hamburguesa clásica' WHERE codigo = 'CMB-1';
    `);
    db.pragma("journal_mode = DELETE"); // en WAL la copia no se puede abrir en memoria
    const antes = db.serialize();
    db.pragma("user_version = 22");
    migrar(db, () => {});
    assert.deepEqual(ver(), delArchivo);
    assert.deepEqual(db.pragma("foreign_key_check"), []);

    // Con el combo ya cambiado en Admin (la hamburguesa quitada), la 24 no le mueve nada.
    const otra = new Database(antes);
    otra.exec(`DELETE FROM productos WHERE codigo = 'HAM-CLA'`);
    otra.pragma("user_version = 22");
    migrar(otra, () => {});
    assert.equal(otra.prepare(`SELECT count(*) FROM combo_platillos`).pluck().get(), 5);
    assert.equal(otra.prepare(`SELECT count(*) FROM grupos_opciones WHERE codigo = 'hamburguesa-combo'`).pluck().get(), 0);
    otra.close();
    db.close();
  } finally {
    await propio.cerrar();
  }
});

test("una opción del combo que comparte grupo con un platillo viejo y apagado se activa igual", async () => {
  const propio = await servidorPropio();
  try {
    await propio.matar();
    const db = new Database(propio.dbPath);
    // Como en Rústico: "Hamburguesas" también la tenía el platillo "Hamburguesa" de antes de
    // los combos, ya desactivado. La 25 no reactiva ahí por no saber que ese platillo ya no se vende.
    db.exec(`
      ${SIN_LO_NUEVO}
      INSERT INTO grupos_opciones (id, codigo, nombre, minimo, maximo) VALUES (9900, 'g9900prueba', 'Hamburguesas prueba', 1, 1);
      INSERT INTO opciones (id, grupo_id, nombre, precio_extra_centavos, orden, activa) VALUES
        (99001, 9900, 'Clásica prueba', 0, 0, 1), (99002, 9900, 'Suprema prueba', 5000, 1, 0);
      INSERT INTO productos (id, codigo, nombre, precio_centavos, activo) VALUES
        (9900, 'VIEJOHAMP', 'Hamburguesa prueba', 10000, 0),
        (9901, 'COMBOP', 'Combo de prueba', 45000, 1),
        (9902, 'HAMCLAP', 'Hamburguesa clásica prueba', 11500, 1),
        (9903, 'HAMSUPP', 'Hamburguesa suprema prueba', 16500, 1);
      INSERT INTO producto_grupos (producto_id, grupo_id, orden) VALUES (9900, 9900, 0), (9901, 9900, 0);
      INSERT INTO combo_platillos (combo_id, producto_id, opcion_id, orden) VALUES
        (9901, 9902, 99001, 0), (9901, 9903, 99002, 0);
    `);
    db.pragma("user_version = 25");
    migrar(db, () => {});
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    const activa = (id) => db.prepare(`SELECT activa FROM opciones WHERE id = ?`).pluck().get(id);
    assert.equal(activa(99001), 1, "ya estaba activa");
    assert.equal(
      activa(99002),
      1,
      "se activa: va armada en un combo cuyo platillo sigue vendiéndose, aunque su grupo también esté en el viejo 'Hamburguesa' ya apagado",
    );
    db.close();
  } finally {
    await propio.cerrar();
  }
});

test("una base de la rama donde la 26 era otra recibe las preparaciones", async () => {
  // La laptop de Rústico quedó en 26 con el arreglo de las hamburguesas; las preparaciones son la 27.
  const propio = await servidorPropio();
  try {
    await propio.matar();
    const db = new Database(propio.dbPath);
    db.exec(SIN_LO_NUEVO);
    db.pragma("user_version = 26");
    db.close();
    await propio.arrancar();
    const { status, j } = await (await entrar("Admin Prueba", propio.url)).get("/api/inventario");
    assert.equal(status, 200);
    assert.deepEqual(j.estado.preparaciones, []);
  } finally {
    await propio.cerrar();
  }
});

test("los combos que Rústico hizo en Admin: la opción ya no les mueve el precio", async () => {
  const propio = await servidorPropio();
  try {
    await propio.matar();
    const db = new Database(propio.dbPath);
    // El menú como lo tienen: otros códigos, "Topings" opcionales y extras en la opción.
    db.exec(`
      ${SIN_LO_NUEVO}
      DROP TABLE producto_opcion_extra;
      DELETE FROM combo_platillos;
      UPDATE productos SET activo = 0;
      INSERT INTO grupos_opciones (id, codigo, nombre, minimo, maximo) VALUES
        (901, 'g901', 'Hamburguesas', 1, 1), (902, 'g902', 'Salsas', 1, 2), (903, 'g903', 'Topings clásicas', 0, 2), (904, 'g904', 'Topings especiales', 0, 3);
      INSERT INTO opciones (id, grupo_id, nombre, precio_extra_centavos, orden, activa) VALUES
        (9011, 901, 'Clásica', 1500, 0, 1), (9012, 901, 'Pollo', 3000, 1, 1), (9013, 901, 'Suprema', 6500, 2, 0),
        (9021, 902, 'BBQ', 0, 0, 1), (9031, 903, 'Peperoni', 0, 0, 1), (9032, 903, 'Hawaiana', 0, 1, 1),
        (9041, 904, 'Arrachera', 0, 0, 1), (9042, 904, 'ESPECIAL', 5000, 1, 1);
      INSERT INTO productos (id, codigo, nombre, precio_centavos) VALUES
        (932, 'P32', 'Alitas', 15000), (995, 'P95', 'Combo rústico', 45000), (996, 'P96', 'Combo rústico especial', 50000),
        (919, 'P119', 'Pizza GR', 20000), (941, 'P41', 'Hamburguesa clásica', 11500), (942, 'P42', 'Hamburguesa suprema', 16500);
      INSERT INTO producto_grupos (producto_id, grupo_id, orden) VALUES
        (932, 902, 0), (995, 901, 0), (995, 902, 1), (995, 903, 2), (996, 901, 0), (996, 902, 1), (996, 904, 2), (919, 903, 0), (919, 904, 1);
    `);
    db.pragma("user_version = 24");
    migrar(db, () => {});
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
    await propio.arrancar();

    const m = await entrar("Mesero Prueba", propio.url);
    const a = await entrar("Admin Prueba", propio.url);
    await asegurarTurno(await entrar("Caja Prueba", propio.url));
    const mesa = (await catalogo(propio.url)).mesas[0].id;
    const pedir = async (productoId, opciones) => {
      const r = await m.post("/api/comandas", { envioId: uuid(), mesaId: mesa, lineas: [{ productoId, cantidad: 1, opciones }] });
      assert.equal(r.status, 201, JSON.stringify(r.j));
      const l = r.j.comanda.lineas[0];
      return [r.j.comanda.totalCentavos, l.nombre, ...l.opciones.map((o) => o.nombre)];
    };
    const casos = async () => {
      assert.deepEqual(await pedir(995, [9011, 9021, 9031, 9032]), [45_000, "Combo rústico regular", "Pizza GR (Peperoni, Hawaiana)", "Alitas (BBQ)", "Hamburguesa clásica"]);
      assert.deepEqual(await pedir(995, [9013, 9021, 9031]), [50_000, "Combo rústico especial", "Pizza GR (Peperoni)", "Alitas (BBQ)", "Hamburguesa suprema"]);
      assert.deepEqual(await pedir(996, [9011, 9021, 9041, 9042]), [50_000, "Combo rústico especial", "Pizza GR (Arrachera, ESPECIAL)", "Alitas (BBQ)", "Hamburguesa clásica"]);
      // Mitad clásica, mitad especial.
      assert.deepEqual(await pedir(996, [9011, 9021, 9031, 9041]), [50_000, "Combo rústico especial", "Pizza GR (Arrachera, Peperoni)", "Alitas (BBQ)", "Hamburguesa clásica"]);
      // Sin platillo propio en el menú, la opción sale tal cual.
      assert.deepEqual(await pedir(996, [9012, 9021, 9041]), [55_000, "Combo rústico especial", "Pizza GR (Arrachera)", "Alitas (BBQ)", "Pollo"]);
      // Fuera del combo, la opción cuesta lo de siempre.
      assert.equal((await pedir(919, [9041, 9042]))[0], 25_000);
    };
    await casos();

    // Guardarlo desde Admin sin cambiarle nada lo deja igual; y se puede poner otro extra.
    const p = (await a.get("/api/admin")).j;
    const combo = (p.estado ?? p).productos.find((x) => x.id === 995);
    const { id, nombre, codigo, precioCentavos, categoriaId, descripcion, grupos, combo: trae, extras } = combo;
    const lista = Object.entries(extras).map(([o, c]) => ({ opcionId: Number(o), extraCentavos: c }));
    const guardarla = async (nuevos) => {
      const r = await a.post("/api/admin", { accion: "producto.guardar", id, nombre, codigo, precioCentavos, categoriaId, descripcion, grupos, combo: trae, extras: nuevos });
      assert.equal(r.status, 200, JSON.stringify(r.j));
    };
    await guardarla(lista);
    await casos();
    await guardarla([{ opcionId: 9013, extraCentavos: 7_000 }]);
    assert.equal((await pedir(995, [9013, 9021, 9031]))[0], 52_000);
    assert.equal((await pedir(995, [9011, 9021, 9031]))[0], 46_500, "sin extra propio, el de la opción");
  } finally {
    await propio.cerrar();
  }
});
