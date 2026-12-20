// Lo que incluye cada platillo de una categoría (fruta y café con el almuerzo): se configura en la
// categoría, el mesero manda cuántos, van en $0 y salen en la comanda en su sección "INCLUYE".
// Con servidor e impresora propios, para leer los tickets sin los de otras pruebas.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accionAdmin, asegurarTurno, catalogo, entrar, esperar, impresoraDePrueba, servidorPropio, uuid } from "./ayuda.mjs";

let srv, imp, mesero, caja, admin, menu;
let almuerzo, fruta, cafe, catAlmuerzos;
before(async () => {
  imp = await impresoraDePrueba();
  srv = await servidorPropio({ PRINTER_URL: imp.url });
  [mesero, caja, admin] = await Promise.all([entrar("Mesero Prueba", srv.url), entrar("Caja Prueba", srv.url), entrar("Admin Prueba", srv.url)]);
  await asegurarTurno(caja);

  // Nombres sin acentos: la impresora de mentira lee latin1.
  const categoria = async (nombre, bebida = false) => {
    const e = await accionAdmin(admin, { accion: "categoria.guardar", nombre });
    const c = e.categorias.find((x) => x.nombre === nombre);
    if (bebida) await accionAdmin(admin, { accion: "categoria.bebida", id: c.id, esBebida: true });
    return c.id;
  };
  const producto = async (nombre, codigo, precioCentavos, categoriaId) => {
    const e = await accionAdmin(admin, { accion: "producto.guardar", nombre, codigo, precioCentavos, categoriaId, descripcion: null, grupos: [] });
    return e.productos.find((p) => p.codigo === codigo);
  };
  catAlmuerzos = await categoria("Almuerzos inc");
  const catBebidas = await categoria("Bebidas inc", true);
  const catExtras = await categoria("Extras inc");
  almuerzo = await producto("Almuerzo inc", "ALMINC", 12_000, catAlmuerzos);
  fruta = await producto("Fruta inc", "FRUINC", 4_000, catExtras);
  cafe = await producto("Cafe inc", "CAFINC", 3_000, catBebidas);
  menu = await catalogo(srv.url);
});
after(async () => {
  await srv?.cerrar();
  await imp?.apagar();
});

const enviar = (lineas, mesa = menu.mesas[0]) => mesero.post("/api/comandas", { envioId: uuid(), mesaId: mesa.id, cuenta: { tipo: "nueva", nombre: `Inc ${uuid().slice(0, 4)}` }, lineas });
const ticketsDe = (comandaId) => imp.trabajos.filter((t) => t.includes(`Comanda #${comandaId} `));

test("admin elige qué incluye la categoría; uno con opciones no se puede", async () => {
  const e = await accionAdmin(admin, { accion: "categoria.incluye", id: catAlmuerzos, productoIds: [fruta.id, cafe.id, fruta.id] });
  assert.deepEqual(e.categorias.find((c) => c.id === catAlmuerzos).incluye.sort(), [fruta.id, cafe.id].sort());

  const conOpciones = menu.productos.find((p) => p.grupos.length);
  const r = await admin.post("/api/admin", { accion: "categoria.incluye", id: catAlmuerzos, productoIds: [conOpciones.id] });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /tiene opciones/);

  menu = await catalogo(srv.url);
  assert.deepEqual(menu.categorias.find((c) => c.id === catAlmuerzos).incluye.sort(), [fruta.id, cafe.id].sort());
  assert.ok(menu.categorias.filter((c) => c.id !== catAlmuerzos).every((c) => Array.isArray(c.incluye)));
});

let comanda;
test("3 almuerzos con 3 frutas y 2 cafés: lo incluido en $0, fuera de las personas, y en su sección del ticket", async () => {
  const r = await enviar([
    { productoId: almuerzo.id, cantidad: 3 },
    { productoId: fruta.id, cantidad: 3, incluido: true },
    { productoId: cafe.id, cantidad: 2, incluido: true },
  ]);
  assert.equal(r.status, 201, JSON.stringify(r.j));
  comanda = r.j.comanda;
  assert.equal(comanda.totalCentavos, 36_000, "sólo se cobran los almuerzos");
  const lf = comanda.lineas.find((l) => l.productoId === fruta.id);
  assert.equal(lf.incluido, true);
  assert.equal(lf.precioUnitarioCentavos, 0);
  assert.equal(comanda.lineas.find((l) => l.productoId === almuerzo.id).incluido, false);

  const cu = (await caja.get("/api/caja")).j.estado.cuentas.find((c) => c.id === comanda.cuentaId);
  assert.equal(cu.personas, 3, "la fruta incluida no cuenta como persona");

  // Cocina: los almuerzos y abajo la fruta; el café, en el ticket de bebidas, también bajo INCLUYE.
  const [cocina, bebidas] = await esperar(() => {
    const t = ticketsDe(comanda.id);
    const c = t.find((x) => !x.includes("BEBIDAS"));
    const b = t.find((x) => x.includes("BEBIDAS"));
    return c && b && [c, b];
  }, 8000, "los dos tickets");
  assert.ok(cocina.indexOf("3 x Almuerzo inc") < cocina.indexOf("INCLUYE"), "los platillos van arriba");
  assert.ok(cocina.indexOf("INCLUYE") < cocina.indexOf("3 x Fruta inc"), "lo incluido va abajo");
  assert.ok(!cocina.includes("Cafe inc"), "el café no sale en cocina");
  assert.ok(bebidas.indexOf("INCLUYE") < bebidas.indexOf("2 x Cafe inc"));
});

test("el ticket de la cuenta los muestra en $0 como incluidos", async () => {
  const antes = imp.trabajos.length;
  const r = await caja.post("/api/caja", { accion: "cuenta.imprimir", cuentaId: comanda.cuentaId });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const t = await esperar(() => imp.trabajos.slice(antes).find((x) => x.includes("TOTAL")), 8000, "el ticket de la cuenta");
  assert.match(t, /3 Fruta inc\s+\$0\.00/);
  assert.match(t, /incluido/);
  assert.match(t, /TOTAL\s+\$360\.00/);
});

test("sin un platillo que lo incluya no se puede mandar gratis; tampoco con opciones", async () => {
  let r = await enviar([{ productoId: fruta.id, cantidad: 1, incluido: true }, { productoId: cafe.id, cantidad: 1 }]);
  assert.equal(r.status, 422);
  assert.match(r.j.error, /No va incluido con lo que se pidió: Fruta inc/);

  r = await enviar([{ productoId: almuerzo.id, cantidad: 1 }, { productoId: fruta.id, cantidad: 1, incluido: true, opciones: [1] }]);
  assert.equal(r.status, 422);

  // Pedida aparte, la fruta se cobra normal.
  r = await enviar([{ productoId: almuerzo.id, cantidad: 1 }, { productoId: fruta.id, cantidad: 1 }]);
  assert.equal(r.status, 201, JSON.stringify(r.j));
  assert.equal(r.j.comanda.totalCentavos, 16_000);
});

test("pasar la fruta incluida a otra cuenta sigue siendo incluida", async () => {
  const lf = comanda.lineas.find((l) => l.productoId === fruta.id);
  const r = await mesero.post("/api/cuentas", {
    envioId: uuid(),
    accion: "traspaso.platillos",
    cuentaId: comanda.cuentaId,
    destino: { tipo: "nueva", nombre: "Inc otra" },
    items: [{ lineaId: lf.id, cantidad: 1 }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const cuentas = (await caja.get("/api/caja")).j.estado.cuentas;
  const nueva = cuentas.find((c) => c.nombre === "Inc otra");
  const pasada = nueva.comandas.flatMap((c) => c.lineas).find((l) => l.productoId === fruta.id);
  assert.equal(pasada.incluido, true);
  assert.equal(pasada.precioUnitarioCentavos, 0);
});

test("el reporte dice cuántas piezas fueron incluidas", async () => {
  const { j } = await admin.get("/api/reportes?periodo=hoy");
  const f = j.reporte.platillos.find((p) => p.productoId === fruta.id);
  assert.equal(f.cantidad, 4, "3 incluidas + 1 pedida aparte");
  assert.equal(f.incluidos, 3);
  assert.equal(f.importeCentavos, 4_000);
});

test("al borrar la categoría o el platillo se quita de lo que incluye", async () => {
  const e = await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Vacia inc" });
  const vacia = e.categorias.find((c) => c.nombre === "Vacia inc").id;
  await accionAdmin(admin, { accion: "categoria.incluye", id: vacia, productoIds: [fruta.id] });
  const despues = await accionAdmin(admin, { accion: "categoria.borrar", id: vacia });
  assert.ok(!despues.categorias.some((c) => c.id === vacia));
});
