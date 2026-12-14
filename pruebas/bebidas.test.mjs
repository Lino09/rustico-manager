// Bebidas: una categoría marcada "es bebida" manda sus platillos al ticket de caja aparte,
// no al de cocina (ver TIPOS_CAJA en impresion/cola.ts y contenidoDe en comandas.ts).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accionAdmin, asegurarTurno, catalogo, entrar, esperar, impresoraDePrueba, pedir, servidorPropio } from "./ayuda.mjs";

let cocina, caja, srv, admin, cajero, mesero, menu, refresco, platillo;
before(async () => {
  [cocina, caja] = await Promise.all([impresoraDePrueba(), impresoraDePrueba()]);
  srv = await servidorPropio({ PRINTER_URL: cocina.url, PRINTER_CAJA_URL: caja.url });
  [admin, cajero, mesero, menu] = await Promise.all([
    entrar("Admin Prueba", srv.url),
    entrar("Caja Prueba", srv.url),
    entrar("Mesero Prueba", srv.url),
    catalogo(srv.url),
  ]);
  await asegurarTurno(cajero, 100_000);

  // Nombres sin acentos: la impresora de mentira lee latin1 y los acentos salen distintos
  // según el juego de caracteres (ver pruebas/comandas.test.mjs); con ASCII no hay ambigüedad.
  let e = await accionAdmin(admin, {
    accion: "producto.guardar",
    nombre: "Tacos prueba",
    codigo: "TACOP",
    precioCentavos: 4000,
    categoriaId: null,
    descripcion: null,
    grupos: [],
  });
  platillo = e.productos.find((p) => p.codigo === "TACOP");

  e = await accionAdmin(admin, { accion: "categoria.guardar", nombre: "Bebidas prueba" });
  const cat = e.categorias.find((c) => c.nombre === "Bebidas prueba");
  await accionAdmin(admin, { accion: "categoria.bebida", id: cat.id, esBebida: true });
  e = await accionAdmin(admin, {
    accion: "producto.guardar",
    nombre: "Refresco prueba",
    codigo: "REFP",
    precioCentavos: 2500,
    categoriaId: cat.id,
    descripcion: null,
    grupos: [],
  });
  refresco = e.productos.find((p) => p.codigo === "REFP");
});
after(async () => {
  await srv?.cerrar();
  await cocina?.apagar();
  await caja?.apagar();
});

const ticketDe = (imp, id) => imp.trabajos.find((t) => t.includes(`Comanda #${id} `));

test("una bebida sola: sale en caja marcada BEBIDAS; en cocina no aparece", async () => {
  const c = await pedir(mesero, menu.mesas[0].id, [{ productoId: refresco.id, cantidad: 2 }]);
  await esperar(() => ticketDe(caja, c.id), 5000, "el ticket de bebidas en caja");
  const enCaja = ticketDe(caja, c.id);
  assert.match(enCaja, /BEBIDAS/);
  assert.ok(enCaja.includes("2 x Refresco prueba"));

  // La comanda de cocina se manda siempre (seguimiento), aunque no tenga nada que cocinar.
  await esperar(() => ticketDe(cocina, c.id), 5000, "el ticket en cocina");
  const enCocina = ticketDe(cocina, c.id);
  assert.ok(!enCocina.includes("BEBIDAS"), "no se marca como bebidas en cocina");
  assert.ok(!enCocina.includes("Refresco"), "la bebida no se cocina");
});

test("comida y bebida en el mismo pedido: cada quien a su impresora, mismo número de comanda", async () => {
  const c = await pedir(mesero, menu.mesas[1].id, [
    { productoId: platillo.id, cantidad: 1 },
    { productoId: refresco.id, cantidad: 1 },
  ]);
  await esperar(() => ticketDe(cocina, c.id), 5000, "la comida en cocina");
  await esperar(() => ticketDe(caja, c.id), 5000, "la bebida en caja");

  const enCocina = ticketDe(cocina, c.id);
  assert.ok(enCocina.includes(`1 x ${platillo.nombre}`));
  assert.ok(!enCocina.includes("Refresco"), "la bebida no sale en cocina");

  const enCaja = ticketDe(caja, c.id);
  assert.match(enCaja, /BEBIDAS/);
  assert.ok(enCaja.includes("1 x Refresco prueba"));
  assert.ok(!enCaja.includes(platillo.nombre), "la comida no sale en caja");
});

test("sin impresora de caja aparte: la bebida sale igual, en la única impresora", async () => {
  const una = await impresoraDePrueba();
  const otro = await servidorPropio({ PRINTER_URL: una.url });
  try {
    const [a, m, menu2] = await Promise.all([
      entrar("Admin Prueba", otro.url),
      entrar("Mesero Prueba", otro.url),
      catalogo(otro.url),
    ]);
    let e = await accionAdmin(a, { accion: "categoria.guardar", nombre: "Bebidas prueba" });
    const cat = e.categorias.find((c) => c.nombre === "Bebidas prueba");
    await accionAdmin(a, { accion: "categoria.bebida", id: cat.id, esBebida: true });
    e = await accionAdmin(a, {
      accion: "producto.guardar",
      nombre: "Agua prueba",
      codigo: "AGUAP2",
      precioCentavos: 1500,
      categoriaId: cat.id,
      descripcion: null,
      grupos: [],
    });
    const agua = e.productos.find((p) => p.codigo === "AGUAP2");

    const c = await pedir(m, menu2.mesas[0].id, [{ productoId: agua.id, cantidad: 1 }]);
    await esperar(
      () => una.trabajos.some((t) => t.includes(`Comanda #${c.id} `) && t.includes("BEBIDAS")),
      5000,
      "la bebida en la única impresora",
    );
  } finally {
    await otro.cerrar();
    await una.apagar();
  }
});
