// Admin: platillos, categorías, opciones y mesas, y cómo lo ven los teléfonos.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accionAdmin, asegurarTurno, entrar, escucharEventos, pedir, URL_BASE, uuid } from "./ayuda.mjs";

let admin, mesero, caja;
before(async () => {
  [admin, mesero, caja] = await Promise.all([entrar("Admin Prueba"), entrar("Mesero Prueba"), entrar("Caja Prueba")]);
  await asegurarTurno(caja);
});

const menu = () => fetch(`${URL_BASE}/api/menu`).then((r) => r.json());
const mesasVisibles = () => fetch(`${URL_BASE}/api/mesas`).then((r) => r.json()).then((j) => j.mesas);
const intentar = (accion) => admin.post("/api/admin", accion);
const platillo = (extra) => ({ accion: "producto.guardar", categoriaId: null, descripcion: null, grupos: [], ...extra });

// Las mesas que se crean aquí se ocultan al final: otras pruebas eligen mesas por posición.
const mesasCreadas = [];
after(async () => {
  for (const id of mesasCreadas) await admin.post("/api/admin", { accion: "mesa.activa", id, activa: false });
});

test("platillo nuevo en una categoría nueva: aparece en el menú de los meseros", async () => {
  let e = await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Postres prueba" });
  const cat = e.categorias.find((c) => c.nombre === "Postres prueba");
  let m = await menu();
  assert.ok(!m.categorias.some((c) => c.id === cat.id), "una categoría vacía no se muestra");

  e = await accionAdmin(admin, platillo({ nombre: "Flan prueba", codigo: "FLANP", precioCentavos: 6500, categoriaId: cat.id, descripcion: "De la casa" }));
  const flan = e.productos.find((p) => p.codigo === "FLANP");
  m = await menu();
  assert.ok(m.categorias.some((c) => c.id === cat.id));
  const enMenu = m.productos.find((p) => p.id === flan.id);
  assert.deepEqual(
    { nombre: enMenu.nombre, precio: enMenu.precioCentavos, categoria: enMenu.categoriaId, descripcion: enMenu.descripcion, agotado: enMenu.agotado },
    { nombre: "Flan prueba", precio: 6500, categoria: cat.id, descripcion: "De la casa", agotado: false },
  );
});

test("cambiar precio o nombre no toca lo que ya se pidió", async () => {
  const e = await accionAdmin(admin, platillo({ nombre: "Café prueba", codigo: "CAFEP", precioCentavos: 3000 }));
  const cafe = e.productos.find((p) => p.codigo === "CAFEP");
  const { mesas } = await (await fetch(`${URL_BASE}/api/mesas`)).json();
  const antes = await pedir(mesero, mesas[0].id, [{ productoId: cafe.id, cantidad: 2 }], { tipo: "nueva", nombre: "Admin precio" });

  await accionAdmin(admin, platillo({ id: cafe.id, nombre: "Café de olla prueba", codigo: "CAFEP", precioCentavos: 3500 }));
  const despues = await pedir(mesero, mesas[0].id, [{ productoId: cafe.id, cantidad: 1 }], { tipo: "existente", id: antes.cuentaId });
  assert.equal(despues.lineas[0].precioUnitarioCentavos, 3500, "lo nuevo, al precio nuevo");
  assert.equal(despues.lineas[0].nombre, "Café de olla prueba");

  const cuenta = (await caja.get("/api/caja")).j.estado.cuentas.find((c) => c.id === antes.cuentaId);
  const primera = cuenta.comandas.find((c) => c.id === antes.id).lineas[0];
  assert.equal(primera.precioUnitarioCentavos, 3000, "lo de antes, al precio de antes");
  assert.equal(primera.nombre, "Café prueba");
  assert.equal(cuenta.totalCentavos, 3000 * 2 + 3500);

  for (const c of [antes, despues]) {
    const r = await caja.post("/api/comandas/acciones", { accion: "cancelar", envioId: uuid(), comandaId: c.id, motivo: "Prueba admin", preparada: false });
    assert.equal(r.status, 200);
  }
});

test("quitar del menú y regresarlo; agotado se ve pero no se pide", async () => {
  const e = await accionAdmin(admin, platillo({ nombre: "Agua prueba", codigo: "AGUAP", precioCentavos: 2000 }));
  const agua = e.productos.find((p) => p.codigo === "AGUAP");

  await accionAdmin(admin, { accion: "producto.agotado", id: agua.id, agotado: true });
  let p = (await menu()).productos.find((x) => x.id === agua.id);
  assert.equal(p.agotado, true, "agotado: sigue en el menú, marcado");

  await accionAdmin(admin, { accion: "producto.agotado", id: agua.id, agotado: false });
  await accionAdmin(admin, { accion: "producto.activo", id: agua.id, activo: false });
  assert.ok(!(await menu()).productos.some((x) => x.id === agua.id), "fuera del menú: ya no aparece");
  const estado = (await admin.get("/api/admin")).j.estado;
  assert.equal(estado.productos.find((x) => x.id === agua.id).activo, false, "admin lo sigue viendo para regresarlo");

  await accionAdmin(admin, { accion: "producto.activo", id: agua.id, activo: true });
  p = (await menu()).productos.find((x) => x.id === agua.id);
  assert.ok(p && !p.agotado);
});

test("validaciones al guardar un platillo", async () => {
  let r = await intentar(platillo({ nombre: "  ", precioCentavos: 100 }));
  assert.equal(r.status, 400);
  assert.match(r.j.error, /Falta el nombre/);
  r = await intentar(platillo({ nombre: "Negativo prueba", precioCentavos: -1 }));
  assert.equal(r.status, 400);
  assert.match(r.j.error, /negativo/);
  r = await intentar(platillo({ nombre: "Repetido prueba", codigo: "FLANP", precioCentavos: 100 }));
  assert.equal(r.status, 409);
  assert.match(r.j.error, /Ya existe un platillo con ese código/);
  r = await intentar({ accion: "producto.agotado", id: 999999, agotado: true });
  assert.equal(r.status, 404);
  assert.match(r.j.error, /Ya no existe/);
});

test("categorías: ordenar con ▲▼ y sin nombres repetidos", async () => {
  await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Orden A prueba" });
  let e = await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Orden B prueba" });
  const idDe = (nombre) => e.categorias.find((c) => c.nombre === nombre).id;
  const pos = (nombre) => e.categorias.findIndex((c) => c.nombre === nombre);
  assert.ok(pos("Orden A prueba") < pos("Orden B prueba"), "la nueva va al final");

  e = await accionAdmin(admin, { accion: "categoria.mover", id: idDe("Orden B prueba"), hacia: -1 });
  assert.equal(pos("Orden B prueba") + 1, pos("Orden A prueba"), "B subió arriba de A");

  const r = await intentar({ accion: "categoria.guardar", nombre: "Orden A prueba" });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /Ya existe una categoría con ese nombre/);
});

test("grupos de opciones: el mínimo no pasa del máximo y no se repiten opciones", async () => {
  let r = await intentar({ accion: "grupo.guardar", nombre: "Mal grupo prueba", minimo: 3, maximo: 2 });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /mínimo no puede ser mayor/);

  const e = await accionAdmin(admin, { accion: "grupo.guardar", nombre: "Salsa prueba", minimo: 0, maximo: 1 });
  const g = e.grupos.find((x) => x.nombre === "Salsa prueba");
  await accionAdmin(admin, { accion: "opcion.guardar", grupoId: g.id, nombre: "Verde", precioExtraCentavos: 0 });
  r = await intentar({ accion: "opcion.guardar", grupoId: g.id, nombre: "Verde", precioExtraCentavos: 500 });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /ya tiene una opción con ese nombre/);
});

test("borrar un platillo que nunca se vendió; uno ya vendido no se puede (mejor ocultarlo)", async () => {
  let e = await accionAdmin(admin, platillo({ nombre: "Desechable prueba", codigo: "DESEP", precioCentavos: 1000 }));
  const desechable = e.productos.find((p) => p.codigo === "DESEP");
  e = await accionAdmin(admin, { accion: "producto.borrar", id: desechable.id });
  assert.ok(!e.productos.some((p) => p.id === desechable.id));

  e = await accionAdmin(admin, platillo({ nombre: "Vendido prueba", codigo: "VENDP", precioCentavos: 1000 }));
  const vendido = e.productos.find((p) => p.codigo === "VENDP");
  const { mesas } = await (await fetch(`${URL_BASE}/api/mesas`)).json();
  const c = await pedir(mesero, mesas[1].id, [{ productoId: vendido.id, cantidad: 1 }]);
  const r = await intentar({ accion: "producto.borrar", id: vendido.id });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /ya se usó en una venta/);

  const cancelada = await caja.post("/api/comandas/acciones", { accion: "cancelar", envioId: uuid(), comandaId: c.id, motivo: "Prueba admin borrar", preparada: false });
  assert.equal(cancelada.status, 200);
});

test("categorías: no se borra con platillos adentro; vacía sí", async () => {
  let e = await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Borrable prueba" });
  const vacia = e.categorias.find((c) => c.nombre === "Borrable prueba");
  e = await accionAdmin(admin, { accion: "categoria.borrar", id: vacia.id });
  assert.ok(!e.categorias.some((c) => c.id === vacia.id));

  e = await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Con platillos prueba" });
  const conPlatillos = e.categorias.find((c) => c.nombre === "Con platillos prueba");
  await accionAdmin(admin, platillo({ nombre: "Hijo prueba", codigo: "HIJOP", precioCentavos: 1000, categoriaId: conPlatillos.id }));
  const r = await intentar({ accion: "categoria.borrar", id: conPlatillos.id });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /Todavía tiene platillos/);
});

test("grupos de opciones: no se borra si algún platillo lo usa; sin usar sí", async () => {
  let e = await accionAdmin(admin, { accion: "grupo.guardar", nombre: "Borrable prueba", minimo: 0, maximo: 1 });
  const vacio = e.grupos.find((g) => g.nombre === "Borrable prueba");
  e = await accionAdmin(admin, { accion: "grupo.borrar", id: vacio.id });
  assert.ok(!e.grupos.some((g) => g.id === vacio.id));

  e = await accionAdmin(admin, { accion: "grupo.guardar", nombre: "Usado prueba", minimo: 0, maximo: 1 });
  const usado = e.grupos.find((g) => g.nombre === "Usado prueba");
  await accionAdmin(admin, platillo({ nombre: "Con grupo prueba", codigo: "CONGP", precioCentavos: 1000, grupos: [usado.id] }));
  const r = await intentar({ accion: "grupo.borrar", id: usado.id });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /Algún platillo todavía lo usa/);
});

test("opciones: se borra si no se ha usado; si ya se vendió, no (mejor ocultarla)", async () => {
  let e = await accionAdmin(admin, { accion: "grupo.guardar", nombre: "Grupo opción prueba", minimo: 0, maximo: 1 });
  const g = e.grupos.find((x) => x.nombre === "Grupo opción prueba");
  e = await accionAdmin(admin, { accion: "opcion.guardar", grupoId: g.id, nombre: "Sin usar prueba", precioExtraCentavos: 0 });
  const sinUsar = e.grupos.find((x) => x.id === g.id).opciones.find((o) => o.nombre === "Sin usar prueba");
  e = await accionAdmin(admin, { accion: "opcion.borrar", id: sinUsar.id });
  assert.ok(!e.grupos.find((x) => x.id === g.id).opciones.some((o) => o.id === sinUsar.id));

  e = await accionAdmin(admin, { accion: "opcion.guardar", grupoId: g.id, nombre: "Vendida prueba", precioExtraCentavos: 500 });
  const vendida = e.grupos.find((x) => x.id === g.id).opciones.find((o) => o.nombre === "Vendida prueba");
  e = await accionAdmin(admin, platillo({ nombre: "Con opción prueba", codigo: "CONOP", precioCentavos: 1000, grupos: [g.id] }));
  const prod = e.productos.find((p) => p.codigo === "CONOP");
  const { mesas } = await (await fetch(`${URL_BASE}/api/mesas`)).json();
  const c = await pedir(mesero, mesas[2].id, [{ productoId: prod.id, cantidad: 1, opciones: [vendida.id] }]);
  const r = await intentar({ accion: "opcion.borrar", id: vendida.id });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /ya se usó en una venta/);

  const cancelada = await caja.post("/api/comandas/acciones", { accion: "cancelar", envioId: uuid(), comandaId: c.id, motivo: "Prueba admin borrar opción", preparada: false });
  assert.equal(cancelada.status, 200);
});

test("mesas: nueva, sin repetir, no se oculta con cuenta abierta, y se ordena", async () => {
  let e = await accionAdmin(admin, { accion: "mesa.guardar", nombre: "Terraza 1 prueba" });
  e = await accionAdmin(admin, { accion: "mesa.guardar", nombre: "Terraza 2 prueba" });
  const t1 = e.mesas.find((m) => m.nombre === "Terraza 1 prueba");
  const t2 = e.mesas.find((m) => m.nombre === "Terraza 2 prueba");
  mesasCreadas.push(t1.id, t2.id);
  let visibles = await mesasVisibles();
  assert.ok(visibles.findIndex((m) => m.id === t1.id) < visibles.findIndex((m) => m.id === t2.id));

  e = await accionAdmin(admin, { accion: "mesa.mover", id: t2.id, hacia: -1 });
  visibles = await mesasVisibles();
  assert.ok(visibles.findIndex((m) => m.id === t2.id) < visibles.findIndex((m) => m.id === t1.id), "Terraza 2 subió");

  let r = await intentar({ accion: "mesa.guardar", nombre: "Terraza 1 prueba" });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /Ya existe una mesa con ese nombre/);

  // Con una cuenta abierta no se puede ocultar (los meseros dejarían de verla).
  const menuActual = await menu();
  const sencillo = menuActual.productos.find((p) => !p.agotado && p.grupos.length === 0);
  const c = await pedir(mesero, t1.id, [{ productoId: sencillo.id, cantidad: 1 }]);
  r = await intentar({ accion: "mesa.activa", id: t1.id, activa: false });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /cuenta abierta/);

  const cancelada = await caja.post("/api/comandas/acciones", { accion: "cancelar", envioId: uuid(), comandaId: c.id, motivo: "Prueba admin", preparada: false });
  assert.equal(cancelada.status, 200);
  await accionAdmin(admin, { accion: "mesa.activa", id: t1.id, activa: false });
  assert.ok(!(await mesasVisibles()).some((m) => m.id === t1.id), "oculta: los meseros ya no la ven");
  r = await mandarAMesa(t1.id, sencillo.id);
  assert.equal(r.status, 422, "y no se le pueden mandar comandas");
});

async function mandarAMesa(mesaId, productoId) {
  return mesero.post("/api/comandas", { envioId: uuid(), mesaId, lineas: [{ productoId, cantidad: 1 }] });
}

test("cambios de menú o mesas avisan a los teléfonos para que recarguen", async () => {
  const oyente = await escucharEventos(admin);
  try {
    await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Aviso prueba" });
    await oyente.esperar((e) => e.tipo === "catalogo", "el aviso de catálogo");
  } finally {
    oyente.cerrar();
  }
});
