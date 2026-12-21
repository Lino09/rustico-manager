// Lo que ve el mesero al buscar o al elegir categoría (app/mesero/menu.ts): lo agotado va al final.
import assert from "node:assert/strict";
import { before, test } from "node:test";

let productosParaMostrar;
before(async () => {
  ({ productosParaMostrar } = await import("../app/mesero/menu.ts"));
});

const p = (id, nombre, categoriaId, extra = {}) => ({ id, codigo: `P${id}`, nombre, precioCentavos: 10000, categoriaId, descripcion: null, grupos: [], ...extra });
const MENU = [
  p(1, "Pizza pepperoni", 1, { agotado: true }),
  p(2, "Pizza hawaiana", 1),
  p(3, "Pizza champiñón", 1, { agotado: true }),
  p(4, "Hamburguesa clásica", 2),
  p(5, "Pizza mexicana", 1),
];
const nombres = (lista) => lista.map((x) => x.nombre);

test("al buscar, lo agotado va al final y lo demás queda en el orden del menú", () => {
  assert.deepEqual(nombres(productosParaMostrar(MENU, "pizza", null)), ["Pizza hawaiana", "Pizza mexicana", "Pizza pepperoni", "Pizza champiñón"]);
});

test("también en la categoría y en Todo", () => {
  assert.deepEqual(nombres(productosParaMostrar(MENU, "", 1)), ["Pizza hawaiana", "Pizza mexicana", "Pizza pepperoni", "Pizza champiñón"]);
  assert.deepEqual(nombres(productosParaMostrar(MENU, "  ", null)), [
    "Pizza hawaiana",
    "Hamburguesa clásica",
    "Pizza mexicana",
    "Pizza pepperoni",
    "Pizza champiñón",
  ]);
});

test("la búsqueda sigue igual: sin acentos, todas las palabras, por código", () => {
  assert.deepEqual(nombres(productosParaMostrar(MENU, "CHAMPINON", null)), ["Pizza champiñón"], "lo agotado se sigue encontrando");
  assert.deepEqual(nombres(productosParaMostrar(MENU, "pizza mex", null)), ["Pizza mexicana"]);
  assert.deepEqual(nombres(productosParaMostrar(MENU, "p4", null)), ["Hamburguesa clásica"]);
  assert.deepEqual(productosParaMostrar(MENU, "sushi", null), []);
});
