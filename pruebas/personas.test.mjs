// Cuántas personas son en cada cuenta (opcional): se toma de la primera ronda sin contar bebidas,
// el mesero lo puede cambiar, caja lo corrige, y sale en el resumen, el reporte y el ticket de corte.
// Con servidor e impresora propios: la prueba cierra el turno sin estorbar a las demás.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accionAdmin, asegurarTurno, catalogo, entrar, esperar, impresoraDePrueba, pedir, servidorPropio, uuid } from "./ayuda.mjs";

let srv, imp, mesero, caja, admin, menu, comida, bebida;
before(async () => {
  imp = await impresoraDePrueba();
  srv = await servidorPropio({ PRINTER_URL: imp.url });
  [mesero, caja, admin, menu] = await Promise.all([
    entrar("Mesero Prueba", srv.url),
    entrar("Caja Prueba", srv.url),
    entrar("Admin Prueba", srv.url),
    catalogo(srv.url),
  ]);
  await asegurarTurno(caja);
  // El menú de prueba no trae bebidas: una categoría marcada "es bebida" con un refresco.
  let e = await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Bebidas personas" });
  const cat = e.categorias.find((c) => c.nombre === "Bebidas personas");
  await accionAdmin(admin, { accion: "categoria.bebida", id: cat.id, esBebida: true });
  e = await accionAdmin(admin, {
    accion: "producto.guardar", nombre: "Agua personas", codigo: "AGUAP", precioCentavos: 2000, categoriaId: cat.id, descripcion: null, grupos: [],
  });
  bebida = e.productos.find((p) => p.codigo === "AGUAP");
  menu = await catalogo(srv.url);
  comida = menu.sencillos.find((p) => !menu.categorias.find((c) => c.id === p.categoriaId)?.esBebida);
  assert.ok(comida && bebida);
});
after(async () => {
  await srv?.cerrar();
  await imp?.apagar();
});

const cuenta = async (id) => (await caja.get("/api/caja")).j.estado.cuentas.find((c) => c.id === id);
const enviar = (mesaId, lineas, extra = {}) => mesero.post("/api/comandas", { envioId: uuid(), mesaId, cuenta: { tipo: "mesa" }, lineas, ...extra });

test("el menú dice qué categorías son de bebidas", () => {
  assert.ok(menu.categorias.some((c) => c.esBebida === true));
  assert.ok(menu.categorias.every((c) => typeof c.esBebida === "boolean"));
});

let conDos, conCinco;
test("sin decir nada: los platillos de la primera ronda sin contar bebidas; la segunda ronda no lo cambia", async () => {
  const c = await pedir(mesero, menu.mesas[1].id, [
    { productoId: comida.id, cantidad: 2 },
    { productoId: bebida.id, cantidad: 3 },
  ]);
  conDos = c.cuentaId;
  assert.equal((await cuenta(conDos)).personas, 2);
  await pedir(mesero, menu.mesas[1].id, [{ productoId: comida.id, cantidad: 4 }]);
  assert.equal((await cuenta(conDos)).personas, 2, "sólo cuenta la primera ronda");
});

test("lo que pone el mesero manda; 0 es que no sabe", async () => {
  let r = await enviar(menu.mesas[2].id, [{ productoId: comida.id, cantidad: 1 }], { personas: 5 });
  assert.equal(r.status, 201, JSON.stringify(r.j));
  conCinco = r.j.comanda.cuentaId;
  assert.equal((await cuenta(conCinco)).personas, 5);

  r = await enviar(menu.mesas[3].id, [{ productoId: comida.id, cantidad: 3 }], { personas: 0 });
  assert.equal(r.status, 201, JSON.stringify(r.j));
  assert.equal((await cuenta(r.j.comanda.cuentaId)).personas, null);

  // En la segunda ronda lo que mande el teléfono no cambia nada.
  r = await enviar(menu.mesas[2].id, [{ productoId: comida.id, cantidad: 1 }], { personas: 9 });
  assert.equal(r.status, 201, JSON.stringify(r.j));
  assert.equal((await cuenta(conCinco)).personas, 5);

  assert.equal((await enviar(menu.mesas[3].id, [{ productoId: comida.id, cantidad: 1 }], { personas: 100 })).status, 400);
});

test("sólo bebidas en la primera ronda: sin dato; caja lo corrige y el mesero no puede", async () => {
  const c = await pedir(mesero, menu.mesas[4].id, [{ productoId: bebida.id, cantidad: 2 }]);
  assert.equal((await cuenta(c.cuentaId)).personas, null);

  let r = await caja.post("/api/caja", { accion: "cuenta.personas", cuentaId: c.cuentaId, personas: 3 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal((await cuenta(c.cuentaId)).personas, 3);
  r = await caja.post("/api/caja", { accion: "cuenta.personas", cuentaId: c.cuentaId, personas: null });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal((await cuenta(c.cuentaId)).personas, null);

  assert.equal((await mesero.post("/api/caja", { accion: "cuenta.personas", cuentaId: c.cuentaId, personas: 2 })).status, 403);
  assert.equal((await caja.post("/api/caja", { accion: "cuenta.personas", cuentaId: 999999, personas: 2 })).status, 404);
  assert.equal((await caja.post("/api/caja", { accion: "cuenta.personas", cuentaId: c.cuentaId, personas: 0 })).status, 400);
});

test("cobradas: personas y gasto por persona en el resumen, el reporte y el ticket de corte", async () => {
  // Un insumo debajo de su mínimo, para "SE ESTA ACABANDO".
  const inv = await admin.post("/api/inventario", { accion: "insumo.guardar", nombre: "Queso prueba corte", unidad: "g", minimo: 500 });
  assert.equal(inv.status, 200, JSON.stringify(inv.j));

  let consumo = 0;
  for (const id of [conDos, conCinco]) {
    const cu = await cuenta(id);
    consumo += cu.aPagarCentavos;
    const r = await caja.post("/api/caja", {
      accion: "pago.registrar", envioId: uuid(), cuentaId: id, metodo: "tarjeta", montoCentavos: cu.pendienteCentavos, propinaCentavos: 0,
    });
    assert.equal(r.status, 200, JSON.stringify(r.j));
  }

  const { j } = await caja.get("/api/caja");
  assert.deepEqual(j.estado.resumen.personas, { personas: 7, cuentas: 2, consumoCentavos: consumo });

  const rep = await admin.get("/api/reportes?periodo=hoy");
  assert.equal(rep.status, 200, JSON.stringify(rep.j));
  assert.deepEqual(rep.j.reporte.personas, { personas: 7, cuentas: 2, consumoCentavos: consumo });

  const r = await caja.post("/api/caja", { accion: "turno.cerrar", efectivoContadoCentavos: j.estado.resumen.efectivoEsperadoCentavos });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const corte = await esperar(() => imp.trabajos.find((t) => t.includes("CORTE DE CAJA")), 8000, "el ticket de corte");
  const porPersona = (Math.round(consumo / 7) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (const esperado of ["Ticket promedio", "Personas", "Gasto por persona", `$${porPersona}`, "SE ESTA ACABANDO", "Queso prueba corte", "0 / 500 g"]) {
    assert.ok(corte.includes(esperado), `el corte dice "${esperado}"`);
  }
});
