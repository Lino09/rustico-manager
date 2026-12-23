#!/usr/bin/env node
// Carga el menú desde un archivo JSON (ver scripts/menu-rustico.json).
//
//   npm run menu -- cargar scripts/menu-rustico.json
//   npm run menu -- ver
//
// Se puede correr las veces que haga falta: actualiza por código de producto,
// por código de grupo y por nombre de categoría. Lo que ya no está en el archivo
// se DESACTIVA (no se borra: las comandas viejas lo siguen referenciando).
//
// OJO: desde que existe la pantalla de admin (/admin), éste es sólo para la carga
// inicial. Volver a correrlo pisa precios, nombres y opciones editados en el admin
// con lo que diga el archivo (no toca "agotado").
import "./entorno.mjs";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { migrar } from "../lib/db/migraciones.mjs";

const RUTA = process.env.DB_PATH ?? path.join(process.cwd(), "data", "comandas.db");
const centavos = (pesos) => {
  const c = Math.round(Number(pesos) * 100);
  if (!Number.isFinite(c) || c < 0) throw new Error(`Precio inválido: ${pesos}`);
  return c;
};

function salir(msg) {
  console.error(msg);
  process.exit(1);
}

function validar(menu) {
  if (!Array.isArray(menu.grupos) || !Array.isArray(menu.categorias)) salir("El archivo debe tener 'grupos' y 'categorias'.");
  const grupos = new Set();
  for (const g of menu.grupos) {
    if (!g.codigo || !g.nombre || !Array.isArray(g.opciones) || !g.opciones.length) salir(`Grupo incompleto: ${JSON.stringify(g)}`);
    if (grupos.has(g.codigo)) salir(`Grupo repetido: ${g.codigo}`);
    grupos.add(g.codigo);
    const min = g.minimo ?? 1, max = g.maximo ?? 1;
    if (min < 0 || max < 1 || min > max || max > g.opciones.length) salir(`Mínimo/máximo inválidos en ${g.codigo}`);
  }
  const codigos = new Set();
  for (const c of menu.categorias) {
    if (!c.nombre || !Array.isArray(c.productos)) salir(`Categoría incompleta: ${JSON.stringify(c).slice(0, 80)}`);
    for (const p of c.productos) {
      if (!p.codigo || !p.nombre || p.precio == null) salir(`Producto incompleto en ${c.nombre}: ${JSON.stringify(p)}`);
      if (codigos.has(p.codigo)) salir(`Código repetido: ${p.codigo}`);
      codigos.add(p.codigo);
      for (const g of p.grupos ?? []) if (!grupos.has(g)) salir(`${p.codigo} usa el grupo '${g}', que no existe.`);
      centavos(p.precio);
    }
  }
  const productos = new Map(menu.categorias.flatMap((c) => c.productos).map((p) => [p.codigo, p]));
  const opcionesDe = (codigo) => menu.grupos.find((g) => g.codigo === codigo)?.opciones.map((o) => o.nombre) ?? [];
  for (const p of productos.values()) {
    for (const t of p.trae ?? []) {
      const parte = productos.get(t.codigo);
      if (!parte || parte.trae) salir(`${p.codigo} trae '${t.codigo}', que no existe o es otro combo.`);
      if (t.si && !(p.grupos ?? []).some((g) => opcionesDe(g).includes(t.si))) salir(`${p.codigo}: '${t.si}' no es una de sus opciones.`);
      for (const [g, o] of Object.entries(t.fijas ?? {})) {
        if (!parte.grupos?.includes(g) || !opcionesDe(g).includes(o)) salir(`${p.codigo}: ${t.codigo} no tiene ${g} = ${o}.`);
      }
    }
  }
}

function cargar(db, menu) {
  const resumen = { categorias: 0, productos: 0, grupos: 0, opciones: 0, desactivados: 0 };
  db.transaction(() => {
    // Grupos y opciones
    const idGrupo = new Map();
    const upGrupo = db.prepare(
      `INSERT INTO grupos_opciones (codigo, nombre, minimo, maximo) VALUES (@codigo, @nombre, @minimo, @maximo)
       ON CONFLICT(codigo) DO UPDATE SET nombre = excluded.nombre, minimo = excluded.minimo, maximo = excluded.maximo
       RETURNING id`,
    );
    const upOpcion = db.prepare(
      `INSERT INTO opciones (grupo_id, nombre, precio_extra_centavos, orden, activa) VALUES (?, ?, ?, ?, 1)
       ON CONFLICT(grupo_id, nombre) DO UPDATE SET precio_extra_centavos = excluded.precio_extra_centavos,
         orden = excluded.orden, activa = 1`,
    );
    for (const g of menu.grupos) {
      const { id } = upGrupo.get({ codigo: g.codigo, nombre: g.nombre, minimo: g.minimo ?? 1, maximo: g.maximo ?? 1 });
      idGrupo.set(g.codigo, id);
      g.opciones.forEach((o, i) => upOpcion.run(id, o.nombre, centavos(o.extra ?? 0), i));
      db.prepare(`UPDATE opciones SET activa = 0 WHERE grupo_id = ? AND nombre NOT IN (SELECT value FROM json_each(?))`)
        .run(id, JSON.stringify(g.opciones.map((o) => o.nombre)));
      resumen.grupos++;
      resumen.opciones += g.opciones.length;
    }

    // Categorías y productos
    const upCategoria = db.prepare(
      `INSERT INTO categorias (nombre, orden, activa, es_bebida) VALUES (?, ?, 1, ?)
       ON CONFLICT(nombre) DO UPDATE SET orden = excluded.orden, activa = 1, es_bebida = excluded.es_bebida RETURNING id`,
    );
    const upProducto = db.prepare(
      `INSERT INTO productos (codigo, nombre, precio_centavos, activo, categoria_id, descripcion, orden)
       VALUES (@codigo, @nombre, @precio, 1, @categoria, @descripcion, @orden)
       ON CONFLICT(codigo) DO UPDATE SET nombre = excluded.nombre, precio_centavos = excluded.precio_centavos,
         activo = 1, categoria_id = excluded.categoria_id, descripcion = excluded.descripcion, orden = excluded.orden
       RETURNING id`,
    );
    const borrarGrupos = db.prepare(`DELETE FROM producto_grupos WHERE producto_id = ?`);
    const ligarGrupo = db.prepare(`INSERT INTO producto_grupos (producto_id, grupo_id, orden) VALUES (?, ?, ?)`);
    const codigos = [];
    menu.categorias.forEach((c, ci) => {
      const { id: categoria } = upCategoria.get(c.nombre, ci, c.bebida ? 1 : 0);
      resumen.categorias++;
      c.productos.forEach((p, pi) => {
        const { id } = upProducto.get({
          codigo: p.codigo, nombre: p.nombre, precio: centavos(p.precio),
          categoria, descripcion: p.descripcion ?? null, orden: pi,
        });
        borrarGrupos.run(id);
        (p.grupos ?? []).forEach((g, gi) => ligarGrupo.run(id, idGrupo.get(g), gi));
        codigos.push(p.codigo);
        resumen.productos++;
      });
    });

    // Combos: qué trae cada uno ("si" = sólo con esa opción; "fijas" = opciones ya decididas).
    const idProducto = db.prepare(`SELECT id FROM productos WHERE codigo = ?`).pluck();
    const idOpcion = db.prepare(`SELECT o.id FROM opciones o JOIN grupos_opciones g ON g.id = o.grupo_id WHERE g.codigo = ? AND o.nombre = ?`).pluck();
    const ponerParte = db.prepare(`INSERT INTO combo_platillos (combo_id, producto_id, cantidad, opcion_id, fijas, orden) VALUES (?, ?, ?, ?, ?, ?)`);
    for (const p of menu.categorias.flatMap((c) => c.productos)) {
      const combo = idProducto.get(p.codigo);
      db.prepare(`DELETE FROM combo_platillos WHERE combo_id = ?`).run(combo);
      (p.trae ?? []).forEach((t, i) => {
        const si = t.si ? p.grupos.map((g) => idOpcion.get(g, t.si)).find((x) => x != null) : null;
        const fijas = Object.entries(t.fijas ?? {}).map(([g, o]) => idOpcion.get(g, o));
        ponerParte.run(combo, idProducto.get(t.codigo), t.cantidad ?? 1, si, JSON.stringify(fijas), i);
      });
    }

    resumen.desactivados = db
      .prepare(`UPDATE productos SET activo = 0 WHERE activo = 1 AND codigo NOT IN (SELECT value FROM json_each(?))`)
      .run(JSON.stringify(codigos)).changes;
    db.prepare(`UPDATE categorias SET activa = 0 WHERE nombre NOT IN (SELECT value FROM json_each(?))`)
      .run(JSON.stringify(menu.categorias.map((c) => c.nombre)));
  })();
  return resumen;
}

const [cmd, archivo] = process.argv.slice(2);
fs.mkdirSync(path.dirname(RUTA), { recursive: true });
const db = new Database(RUTA);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");
migrar(db);

if (cmd === "cargar") {
  if (!archivo) salir("Falta el archivo: npm run menu -- cargar scripts/menu-rustico.json");
  let menu;
  try {
    menu = JSON.parse(fs.readFileSync(archivo, "utf8"));
  } catch (e) {
    salir(`No se pudo leer ${archivo}: ${e.message}`);
  }
  validar(menu);
  const r = cargar(db, menu);
  console.log(`Menú cargado: ${r.categorias} categorías, ${r.productos} productos, ${r.grupos} grupos (${r.opciones} opciones). Desactivados: ${r.desactivados}.`);
  console.log("Los teléfonos lo ven al recargar el menú (al reconectar o reabrir la app).");
} else if (cmd === "ver") {
  const filas = db.prepare(
    `SELECT c.nombre AS categoria, p.codigo, p.nombre, p.precio_centavos / 100.0 AS precio,
            (SELECT group_concat(g.nombre, ', ') FROM producto_grupos pg JOIN grupos_opciones g ON g.id = pg.grupo_id
             WHERE pg.producto_id = p.id) AS opciones
     FROM productos p LEFT JOIN categorias c ON c.id = p.categoria_id
     WHERE p.activo = 1 ORDER BY c.orden, p.orden`,
  ).all();
  console.table(filas);
} else {
  salir("Uso: cargar <archivo.json> | ver");
}
