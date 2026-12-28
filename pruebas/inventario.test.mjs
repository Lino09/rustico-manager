// Inventario: descuento por receta y conteo físico, también durante el servicio.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { accionAdmin, catalogo, entrar, iniciarSesion, pedir } from "./ayuda.mjs";

let admin, mesero, menu, platillo, insumoId;
before(async () => {
  [admin, mesero, menu] = await Promise.all([entrar("Admin Prueba"), entrar("Mesero Prueba"), catalogo()]);
  platillo = menu.sencillos[2];
});

const accion = async (a) => {
  const r = await admin.post("/api/inventario", a);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return r.j.estado;
};
const insumo = (estado) => estado.insumos.find((i) => i.id === insumoId);
const conteo = (contado, contadoEn) => accion({ accion: "conteo", filas: [{ insumoId, contado, ...(contadoEn ? { contadoEn } : {}) }] });

test("preparación: insumo con 1 kg y una receta de 100 g", async () => {
  let e = await accion({ accion: "insumo.guardar", nombre: "Carne prueba conteo", unidad: "g", minimo: 0 });
  insumoId = e.insumos.find((i) => i.nombre === "Carne prueba conteo").id;
  await accion({ accion: "compra", insumoId, cantidad: 1000, costoTotalCentavos: 20_000 });
  e = await accion({ accion: "receta.guardar", productoId: platillo.id, items: [{ insumoId, cantidad: 100 }] });
  assert.equal(insumo(e).stock, 1000);
});

test("cada venta descuenta su receta", async () => {
  await pedir(mesero, menu.mesas[2].id, [{ productoId: platillo.id, cantidad: 1 }]);
  const { j } = await admin.get("/api/inventario");
  assert.equal(insumo(j.estado).stock, 900);
});

test("contar durante el servicio: lo vendido después de contar se descuenta solo", async () => {
  // Se cuentan 850 g (faltan 50 contra los 900 que dice el sistema)…
  const contadoEn = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 20));
  // …y antes de guardar se venden 2 más (200 g).
  await pedir(mesero, menu.mesas[2].id, [{ productoId: platillo.id, cantidad: 2 }]);
  const e = await conteo(850, contadoEn);

  assert.equal(insumo(e).stock, 650, "hay lo contado menos lo vendido después");
  const fila = e.ultimoConteo.filas.find((f) => f.insumoId === insumoId);
  assert.equal(fila.teorico, 900, "el sistema decía 900 al momento de contar");
  assert.equal(fila.contado, 850);
  assert.equal(fila.diferencia, -50, "el faltante real, no inflado por las ventas");
  assert.equal(fila.vendidoAlContar, 200);
  assert.equal(fila.valorCentavos, -1000, "50 g a $200 el kg");
});

test("sin hora de conteo (pantalla vieja), el stock queda en lo contado", async () => {
  const e = await conteo(600);
  assert.equal(insumo(e).stock, 600);
  const fila = e.ultimoConteo.filas[0];
  assert.equal(fila.diferencia, -50);
  assert.equal(fila.vendidoAlContar, 0);
});

test("una hora de conteo de hace más de 12 horas o en el futuro se ignora", async () => {
  // La venta de antes queda dentro de cualquier ventana; con la hora ignorada no se resta nada.
  let e = await conteo(600, new Date(Date.now() - 13 * 3_600_000).toISOString());
  assert.equal(insumo(e).stock, 600);
  e = await conteo(600, new Date(Date.now() + 3_600_000).toISOString());
  assert.equal(insumo(e).stock, 600);
});

test("una cancelación antes de 'listo' devuelve lo que gastó", async () => {
  const comanda = await pedir(mesero, menu.mesas[3].id, [{ productoId: platillo.id, cantidad: 1 }]);
  let { j } = await admin.get("/api/inventario");
  assert.equal(insumo(j.estado).stock, 500);
  const r = await admin.post("/api/comandas/acciones", {
    accion: "cancelar",
    envioId: crypto.randomUUID(),
    comandaId: comanda.id,
    motivo: "Prueba de devolución",
  });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  ({ j } = await admin.get("/api/inventario"));
  assert.equal(insumo(j.estado).stock, 600);
});

test("cocina sólo ve y hace el conteo, sin costos ni recetas; otros puestos no ven nada", async () => {
  const alta = await accionAdmin(admin, { accion: "empleado.guardar", nombre: "Cocina Prueba Inv", rol: "cocina", pin: "444400" });
  const id = alta.empleados.find((e) => e.nombre === "Cocina Prueba Inv" && e.activo).id;
  const { status: entroStatus, cliente: cocina } = await iniciarSesion(id, "444400");
  assert.equal(entroStatus, 200);

  const { status, j } = await cocina.get("/api/inventario");
  assert.equal(status, 200);
  assert.deepEqual(j.estado.productos, []);
  assert.deepEqual(j.estado.opciones, []);
  assert.ok(j.estado.insumos.length > 0 && j.estado.insumos.every((i) => i.costoUnitarioCentavos === null), "sin costos");

  const compra = await cocina.post("/api/inventario", { accion: "compra", insumoId, cantidad: 100, costoTotalCentavos: 1000 });
  assert.equal(compra.status, 403);
  assert.match(compra.j.error, /sólo puede capturar el conteo/);

  const conteoCocina = await cocina.post("/api/inventario", { accion: "conteo", filas: [{ insumoId, contado: 600 }] });
  assert.equal(conteoCocina.status, 200, JSON.stringify(conteoCocina.j));
  assert.deepEqual(conteoCocina.j.estado.productos, []);
  assert.equal(conteoCocina.j.estado.ultimoConteo.filas.find((f) => f.insumoId === insumoId).valorCentavos, null);

  const sinAcceso = await mesero.get("/api/inventario");
  assert.equal(sinAcceso.status, 403);
  assert.match(sinAcceso.j.error, /Sólo un administrador/);
});

// Cambiar la unidad de un insumo ya creado: lo capturado en la unidad grande (kg, L, pz) conserva su
// número, las recetas (g, ml, pz) también. g, ml y pieza no se convierten entre sí.
const cerca = (a, b, que) => assert.ok(Math.abs(a - b) < 1e-6, `${que}: ${a} ≠ ${b}`);
test("cambiar la unidad: lo que se ve queda igual y el historial cuadra", async () => {
  const otro = menu.sencillos[3];
  let e = await accion({ accion: "insumo.guardar", nombre: "Pan prueba unidad", unidad: "g", minimo: 5000 });
  const pan = e.insumos.find((i) => i.nombre === "Pan prueba unidad").id;
  await accion({ accion: "compra", insumoId: pan, cantidad: 50_000, costoTotalCentavos: 25_000 }); // "50 kg" a $250
  await accion({ accion: "receta.guardar", productoId: otro.id, items: [{ insumoId: pan, cantidad: 1 }] }); // "1 g"
  await pedir(mesero, menu.mesas[5].id, [{ productoId: otro.id, cantidad: 1 }]);

  // Era por pieza: "50 kg" eran 50 piezas y "1 g" en la receta era 1 pan.
  e = await accion({ accion: "insumo.guardar", id: pan, nombre: "Pan prueba unidad", unidad: "pieza", minimo: 5, costoUnitarioCentavos: 500 });
  let i = e.insumos.find((x) => x.id === pan);
  assert.equal(i.unidad, "pieza");
  cerca(i.stock, 49.999, "lo que había en kg queda en piezas");
  assert.equal(i.minimo, 5);
  assert.equal(i.costoUnitarioCentavos, 500);

  const { j } = await admin.get(`/api/inventario?movimientos=${pan}`);
  const compra = j.movimientos.find((m) => m.tipo === "compra");
  cerca(compra.cantidad, 50, "la compra del historial");
  cerca(compra.saldo, 50, "el saldo del historial");

  // La receta se quedó en 1: ahora es 1 pieza por platillo.
  await pedir(mesero, menu.mesas[5].id, [{ productoId: otro.id, cantidad: 1 }]);
  i = (await admin.get("/api/inventario")).j.estado.insumos.find((x) => x.id === pan);
  cerca(i.stock, 48.999, "la venta descuenta 1 pieza");

  // El costo convertido sin dar uno: de vuelta a g, el costo por kg es el mismo número que por pieza.
  e = await accion({ accion: "insumo.unidad", id: pan, unidad: "g" });
  i = e.insumos.find((x) => x.id === pan);
  cerca(i.stock, 48_999, "de piezas a g");
  assert.equal(i.minimo, 5000);
  cerca(i.costoUnitarioCentavos, 0.5, "costo por g");

  // g ↔ ml tienen el mismo factor: sólo cambia el nombre.
  e = await accion({ accion: "insumo.unidad", id: pan, unidad: "ml" });
  i = e.insumos.find((x) => x.id === pan);
  assert.equal(i.unidad, "ml");
  cerca(i.stock, 48_999, "de g a ml");
  await accion({ accion: "receta.guardar", productoId: otro.id, items: [] });
  await accion({ accion: "insumo.activo", id: pan, activo: false });
});

test("cocina puede corregir la unidad; los meseros no", async () => {
  const alta = await accionAdmin(admin, { accion: "empleado.guardar", nombre: "Cocina Prueba Unidad", rol: "cocina", pin: "444411" });
  const id = alta.empleados.find((e) => e.nombre === "Cocina Prueba Unidad" && e.activo).id;
  const { cliente: cocina } = await iniciarSesion(id, "444411");
  const e = await accion({ accion: "insumo.guardar", nombre: "Aceite prueba unidad", unidad: "g", minimo: 2000 });
  const aceite = e.insumos.find((i) => i.nombre === "Aceite prueba unidad").id;

  const r = await cocina.post("/api/inventario", { accion: "insumo.unidad", id: aceite, unidad: "ml" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const i = r.j.estado.insumos.find((x) => x.id === aceite);
  assert.equal(i.unidad, "ml");
  assert.equal(i.minimo, 2000);
  assert.equal(i.costoUnitarioCentavos, null, "cocina sigue sin ver costos");

  assert.equal((await cocina.post("/api/inventario", { accion: "insumo.guardar", id: aceite, nombre: "Otro", minimo: 0 })).status, 403);
  assert.equal((await mesero.post("/api/inventario", { accion: "insumo.unidad", id: aceite, unidad: "g" })).status, 403);
  assert.equal((await cocina.post("/api/inventario", { accion: "insumo.unidad", id: 999_999, unidad: "g" })).status, 404);
  await accion({ accion: "insumo.activo", id: aceite, activo: false });
});

// Zonas (carnes frías, pan…): el conteo sale agrupado y en el orden en que se recorren.
test("zonas: alta, orden, renombrar, asignar insumos y no ocultar una con insumos", async () => {
  let e = await accion({ accion: "zona.guardar", nombre: "Carnes frias prueba" });
  e = await accion({ accion: "zona.guardar", nombre: "Pan prueba zona" });
  const nombres = (est) => est.zonas.map((z) => z.nombre).filter((n) => n.endsWith("prueba") || n.endsWith("zona"));
  assert.deepEqual(nombres(e), ["Carnes frias prueba", "Pan prueba zona"], "las nuevas van al final");
  const carnes = e.zonas.find((z) => z.nombre === "Carnes frias prueba").id;
  const pan = e.zonas.find((z) => z.nombre === "Pan prueba zona").id;

  const repetida = await admin.post("/api/inventario", { accion: "zona.guardar", nombre: "carnes FRIAS prueba" });
  assert.equal(repetida.status, 409);
  assert.match(repetida.j.error, /Ya hay una zona/);

  e = await accion({ accion: "zona.mover", id: pan, hacia: -1 });
  assert.deepEqual(nombres(e), ["Pan prueba zona", "Carnes frias prueba"]);
  e = await accion({ accion: "zona.guardar", id: pan, nombre: "Panaderia prueba" });
  assert.equal(e.zonas.find((z) => z.id === pan).nombre, "Panaderia prueba");

  // Un insumo nuevo ya en su zona; uno viejo se cambia; sin el campo (pantalla vieja) se queda donde estaba.
  e = await accion({ accion: "insumo.guardar", nombre: "Jamon prueba zona", unidad: "g", minimo: 0, zonaId: carnes });
  const jamon = e.insumos.find((i) => i.nombre === "Jamon prueba zona");
  assert.equal(jamon.zonaId, carnes);
  e = await accion({ accion: "insumo.guardar", id: jamon.id, nombre: "Jamon prueba zona", minimo: 100 });
  assert.equal(e.insumos.find((i) => i.id === jamon.id).zonaId, carnes, "sin zonaId no se mueve");

  const ocultar = await admin.post("/api/inventario", { accion: "zona.activa", id: carnes, activa: false });
  assert.equal(ocultar.status, 409);
  assert.match(ocultar.j.error, /tiene 1 insumo; pásalos a otra/);

  e = await accion({ accion: "insumo.guardar", id: jamon.id, nombre: "Jamon prueba zona", minimo: 100, zonaId: null });
  assert.equal(e.insumos.find((i) => i.id === jamon.id).zonaId, null);
  e = await accion({ accion: "zona.activa", id: carnes, activa: false });
  assert.equal(e.zonas.find((z) => z.id === carnes).activa, false);

  const noExiste = await admin.post("/api/inventario", { accion: "insumo.guardar", id: jamon.id, nombre: "Jamon prueba zona", minimo: 0, zonaId: 999_999 });
  assert.equal(noExiste.status, 404);
  await accion({ accion: "insumo.activo", id: jamon.id, activo: false });
});

test("cocina ve las zonas en el conteo pero no las cambia", async () => {
  const alta = await accionAdmin(admin, { accion: "empleado.guardar", nombre: "Cocina Prueba Zonas", rol: "cocina", pin: "444422" });
  const id = alta.empleados.find((e) => e.nombre === "Cocina Prueba Zonas" && e.activo).id;
  const { cliente: cocina } = await iniciarSesion(id, "444422");
  const { j } = await cocina.get("/api/inventario");
  assert.ok(j.estado.zonas.some((z) => z.nombre === "Panaderia prueba"));
  assert.ok(j.estado.insumos.every((i) => "zonaId" in i));
  assert.equal((await cocina.post("/api/inventario", { accion: "zona.guardar", nombre: "Otra" })).status, 403);
  assert.equal((await cocina.post("/api/inventario", { accion: "zona.mover", id: j.estado.zonas[0].id, hacia: 1 })).status, 403);
});

test("preparaciones: la venta descuenta lo que llevan, también una dentro de otra", async () => {
  const alta = async (nombre, costoTotalCentavos) => {
    const id = (await accion({ accion: "insumo.guardar", nombre, unidad: "g", minimo: 0 })).insumos.find((i) => i.nombre === nombre).id;
    await accion({ accion: "compra", insumoId: id, cantidad: 10_000, costoTotalCentavos });
    return id;
  };
  const [molida, cebolla, chile] = [await alta("Molida prep", 200_000), await alta("Cebolla prep", 20_000), await alta("Chile prep", 100_000)];
  const guardar = async (nombre, datos) => (await accion({ accion: "preparacion.guardar", nombre, items: [], preparaciones: [], ...datos })).preparaciones.find((p) => p.nombre === nombre);
  // Salsa: 500 g de chile rinden 1 L. Carne: 4 kg de molida, 500 g de cebolla y 500 ml de salsa rinden 5 kg.
  const salsa = await guardar("Salsa prep", { unidad: "ml", rinde: 1000, items: [{ insumoId: chile, cantidad: 500 }] });
  const carneDatos = {
    unidad: "g",
    rinde: 5000,
    items: [{ insumoId: molida, cantidad: 4000 }, { insumoId: cebolla, cantidad: 500 }],
    preparaciones: [{ preparacionId: salsa.id, cantidad: 500 }],
  };
  const carne = await guardar("Carne prep", carneDatos);
  assert.equal(carne.costoCompleto, true);
  assert.equal(Math.round(carne.costoUnitarioCentavos * 5000), 80_000 + 1000 + 2500);

  // El platillo lleva 150 g de carne y 10 g más de cebolla: 120 g molida, 25 g cebolla, 7.5 g chile.
  const otro = menu.sencillos[3];
  const receta = { accion: "receta.guardar", productoId: otro.id, items: [{ insumoId: cebolla, cantidad: 10 }] };
  let e = await accion({ ...receta, preparaciones: [{ preparacionId: carne.id, cantidad: 150 }] });
  const p = e.productos.find((x) => x.productoId === otro.id);
  assert.equal(p.alcanza, 83, "10 kg de molida entre 120 g");
  assert.equal(p.costoCentavos, 2400 + 50 + 75);
  e = await accion(receta);
  assert.equal(e.productos.find((x) => x.productoId === otro.id).preparaciones.length, 1, "una pantalla vieja no las borra");

  const stock = async () => {
    const { j } = await admin.get("/api/inventario");
    return [molida, cebolla, chile].map((id) => j.estado.insumos.find((i) => i.id === id).stock);
  };
  const comanda = await pedir(mesero, menu.mesas[4].id, [{ productoId: otro.id, cantidad: 2 }]);
  assert.deepEqual(await stock(), [9760, 9950, 9985]);

  // Cambiar la preparación después no cambia lo que se devuelve.
  await guardar("Carne prep", { ...carneDatos, id: carne.id, rinde: 2500 });
  const r = await admin.post("/api/comandas/acciones", { accion: "cancelar", envioId: crypto.randomUUID(), comandaId: comanda.id, motivo: "Prueba preparaciones" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(await stock(), [10_000, 10_000, 10_000]);

  const falla = async (a, status, texto) => {
    const x = await admin.post("/api/inventario", a);
    assert.equal(x.status, status, JSON.stringify(x.j));
    assert.match(x.j.error, texto);
  };
  await falla({ accion: "preparacion.guardar", id: salsa.id, nombre: "Salsa prep", unidad: "ml", rinde: 1000, items: [], preparaciones: [{ preparacionId: carne.id, cantidad: 1 }] }, 409, /a sí misma/);
  await falla({ accion: "preparacion.guardar", nombre: "salsa PREP", unidad: "ml", rinde: 1, items: [{ insumoId: chile, cantidad: 1 }], preparaciones: [] }, 409, /Ya hay una preparación/);
  await falla({ accion: "preparacion.guardar", nombre: "Vacía", unidad: "g", rinde: 1, items: [], preparaciones: [] }, 422, /lo que lleva/);
  await falla({ accion: "preparacion.borrar", id: salsa.id }, 409, /Va en Carne prep/);
  await falla({ accion: "preparacion.borrar", id: carne.id }, 409, new RegExp(`Va en ${otro.nombre}`));
  assert.ok(!JSON.stringify((await mesero.get("/api/menu")).j).includes("Carne prep"), "el mesero no la ve");

  await accion({ accion: "receta.guardar", productoId: otro.id, items: [], preparaciones: [] });
  await accion({ accion: "preparacion.borrar", id: carne.id });
  e = await accion({ accion: "preparacion.borrar", id: salsa.id });
  assert.deepEqual(e.preparaciones.filter((x) => / prep$/.test(x.nombre)), []);
});

test("una opción puede quitar la preparación ('sin carne')", async () => {
  const conGrupo = menu.productos.find((p) => p.grupos.length && !p.esCombo);
  const opciones = conGrupo.grupos.flatMap((g) => menu.grupos.find((x) => x.id === g).opciones.slice(0, menu.grupos.find((x) => x.id === g).min || 1));
  const prep = (await accion({ accion: "preparacion.guardar", nombre: "Mezcla sin", unidad: "pieza", rinde: 10, items: [{ insumoId, cantidad: 1000 }], preparaciones: [] })).preparaciones.find((p) => p.nombre === "Mezcla sin");
  await accion({ accion: "receta.guardar", productoId: conGrupo.id, items: [], preparaciones: [{ preparacionId: prep.id, cantidad: 1 }] });
  await accion({ accion: "receta.guardar", opcionId: opciones[0].id, items: [], preparaciones: [{ preparacionId: prep.id, cantidad: -1 }] });
  const hay = async () => insumo((await admin.get("/api/inventario")).j.estado).stock;
  const antes = await hay();
  await pedir(mesero, menu.mesas[4].id, [{ productoId: conGrupo.id, cantidad: 1, opciones: opciones.map((o) => o.id) }]);
  assert.equal(await hay(), antes);
  for (const dueno of [{ productoId: conGrupo.id }, { opcionId: opciones[0].id }]) await accion({ accion: "receta.guardar", ...dueno, items: [], preparaciones: [] });
  await accion({ accion: "preparacion.borrar", id: prep.id });
});
