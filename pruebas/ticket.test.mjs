// Pie de la cuenta impresa: mensaje del día (fechas de la lista o frase al azar) y mensaje del
// dueño. Las fechas y frases se agregan, editan y borran en Admin → Ticket.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { abrirBase, accionAdmin, asegurarTurno, catalogo, entrar, pedir } from "./ayuda.mjs";

let t, admin, mesero, caja, base, menu;
before(async () => {
  t = await import("../lib/temporadas.ts");
  [admin, mesero, caja, menu] = await Promise.all([entrar("Admin Prueba"), entrar("Mesero Prueba"), entrar("Caja Prueba"), catalogo()]);
  await asegurarTurno(caja);
  base = await abrirBase();
});
after(async () => {
  // Que las demás pruebas vean el ticket como de fábrica.
  await admin?.post("/api/admin", { accion: "ticket.guardar", mensaje: "", fechasEspeciales: true });
  await admin?.post("/api/admin", { accion: "ticket.listas", ...t.LISTAS_DE_FABRICA });
  base?.close();
});

const R = "Rústico";
const frasesDeFabrica = () => t.FRASES_DE_FABRICA.map((f) => t.ponerNombre(f, R));

test("fechas de fábrica: cada una en su día, rangos y domingos incluidos", () => {
  const de = (fecha) => t.mensajeDelDia(fecha, R);
  assert.equal(de("2026-12-25"), "¡Feliz Navidad!");
  assert.equal(de("2026-12-24"), "¡Feliz Navidad!");
  assert.equal(de("2026-12-30"), "¡Felices fiestas!");
  assert.equal(de("2027-05-10"), "¡Feliz Día de las Madres!");
  assert.equal(de("2026-09-16"), "¡Viva México! Felices fiestas patrias.");
  assert.equal(de("2026-10-31"), "Feliz Día de Muertos. Gracias por acompañarnos.");
  assert.equal(de("2026-11-02"), "Feliz Día de Muertos. Gracias por acompañarnos.", "el rango cruza de octubre a noviembre");
  assert.equal(de("2026-06-21"), "¡Feliz Día del Padre!", "tercer domingo de junio de 2026");
  assert.equal(de("2027-06-20"), "¡Feliz Día del Padre!", "tercer domingo de junio de 2027");
  assert.equal(de("2027-05-01"), "¡Hoy Rústico cumple años! Gracias por celebrar con nosotros.", "1 de mayo: aniversario");
  assert.ok(frasesDeFabrica().includes(de("2026-06-14")), "el segundo domingo de junio es un día normal");
  assert.ok(frasesDeFabrica().includes(de("2026-11-03")), "Muertos termina el 2");
  assert.ok(frasesDeFabrica().includes(t.mensajeDelDia("2026-12-25", R, t.LISTAS_DE_FABRICA, false)), "apagadas: también Navidad lleva una frase");
});

test("fechas del dueño: rango que cruza el año, 29 de febrero sólo en bisiesto, la primera de la lista gana", () => {
  const listas = {
    fechas: [
      { mes: 12, dia: 31, dias: 3, mensaje: "Fin y principio" },
      { mes: 2, dia: 29, dias: 1, mensaje: "Bisiesto" },
      { mes: 1, dia: 1, dias: 1, mensaje: "Encimada" },
    ],
    frases: ["Única frase de {r}"],
  };
  const de = (fecha) => t.mensajeDelDia(fecha, R, listas);
  assert.equal(de("2027-01-02"), "Fin y principio");
  assert.equal(de("2027-01-01"), "Fin y principio", "la primera de la lista gana");
  assert.equal(de("2028-02-29"), "Bisiesto");
  assert.equal(de("2027-03-01"), "Única frase de Rústico", "en año no bisiesto el 29 no se recorre al 1 de marzo");
  assert.equal(t.mensajeDelDia("2027-03-01", R, { fechas: [], frases: [] }), "¡Gracias por elegir Rústico!", "sin frases, el agradecimiento");
});

test("días normales: la frase cambia de una cuenta a otra, pero la misma cuenta siempre lleva la suya", () => {
  const de = (cuenta) => t.mensajeDelDia("2026-03-03", R, t.LISTAS_DE_FABRICA, true, cuenta);
  assert.equal(de(17), de(17), "reimprimir no la cambia");
  const distintas = new Set(Array.from({ length: 40 }, (_, i) => de(i + 1)));
  assert.ok(distintas.size >= t.FRASES_DE_FABRICA.length / 2, `40 cuentas seguidas usan muchas frases distintas (${distintas.size})`);
  assert.ok(![...distintas].some((f) => f.includes("{r}")), "el nombre del restaurante se pone");
});

test("ninguna frase de fábrica pasa de dos renglones del ticket", () => {
  for (const f of [...t.FECHAS_DE_FABRICA.map((x) => x.mensaje), ...t.FRASES_DE_FABRICA]) {
    assert.ok(t.ponerNombre(f, "Rústico Grill House").length <= t.MAX_FRASE, f);
  }
});

/** Imprime la cuenta y devuelve el pie que se guardó en la cola de impresión. */
async function pieDeCuenta() {
  const [p] = menu.sencillos;
  const c = await pedir(mesero, menu.mesas[2].id, [{ productoId: p.id, cantidad: 1 }]);
  const r = await caja.post("/api/caja", { accion: "cuenta.imprimir", cuentaId: c.cuentaId });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  // Por cuenta: otras pruebas imprimen cuentas al mismo tiempo.
  const fila = base
    .prepare(`SELECT contenido FROM trabajos_impresion WHERE tipo = 'cuenta' AND json_extract(contenido, '$.cuentaId') = ? ORDER BY id DESC LIMIT 1`)
    .get(c.cuentaId);
  return JSON.parse(fila.contenido).mensajes;
}

test("de fábrica, Admin trae las listas del sistema con el aniversario", async () => {
  const e = await accionAdmin(admin, { accion: "ticket.listas", ...t.LISTAS_DE_FABRICA });
  assert.ok(e.ticket.listas.fechas.some((f) => f.mes === 5 && f.dia === 1 && f.mensaje.includes("cumple años")));
  assert.equal(e.ticket.listas.frases.length, t.FRASES_DE_FABRICA.length);
});

test("el mensaje del dueño sale después del mensaje del día", async () => {
  const e = await accionAdmin(admin, { accion: "ticket.guardar", mensaje: "  Síguenos en Instagram @rustico\r\nWiFi: Rustico  ", fechasEspeciales: false });
  assert.deepEqual({ mensaje: e.ticket.mensaje, fechas: e.ticket.fechasEspeciales }, { mensaje: "Síguenos en Instagram @rustico\nWiFi: Rustico", fechas: false });
  const pie = await pieDeCuenta();
  assert.equal(pie.length, 2);
  assert.ok(e.ticket.listas.frases.map((f) => t.ponerNombre(f, "Rústico Grill House")).includes(pie[0]), `con las fechas apagadas va una frase: ${pie[0]}`);
  assert.equal(pie[1], "Síguenos en Instagram @rustico\nWiFi: Rustico");
});

test("editar y borrar frases: el ticket usa la lista guardada", async () => {
  await accionAdmin(admin, { accion: "ticket.guardar", mensaje: "", fechasEspeciales: false });
  let e = await accionAdmin(admin, { accion: "ticket.listas", fechas: [], frases: ["Frase única de {r}", " Frase única de {r} "] });
  assert.deepEqual(e.ticket.listas, { fechas: [], frases: ["Frase única de {r}"] }, "sin repetidas ni espacios");
  assert.deepEqual(await pieDeCuenta(), ["Frase única de Rústico Grill House"]);

  e = await accionAdmin(admin, { accion: "ticket.listas", fechas: [], frases: [] });
  assert.deepEqual(await pieDeCuenta(), ["¡Gracias por elegir Rústico Grill House!"], "sin frases queda el agradecimiento");
});

test("las fechas se guardan ordenadas por el año", async () => {
  const e = await accionAdmin(admin, {
    accion: "ticket.listas",
    fechas: [
      { mes: 12, dia: 24, dias: 2, mensaje: "Navidad" },
      { mes: 6, dia: -3, dias: 1, mensaje: "Padre" },
      { mes: 1, dia: 6, dias: 1, mensaje: "Reyes" },
    ],
    frases: ["Hola"],
  });
  assert.deepEqual(
    e.ticket.listas.fechas.map((f) => f.mensaje),
    ["Reyes", "Padre", "Navidad"],
  );
});

test("validación: días que no existen, frases largas y sólo un admin", async () => {
  const intentar = (cuerpo, quien = admin) => quien.post("/api/admin", { accion: "ticket.listas", fechas: [], frases: [], ...cuerpo });
  assert.equal((await intentar({ fechas: [{ mes: 2, dia: 30, dias: 1, mensaje: "x" }] })).status, 400, "30 de febrero");
  assert.equal((await intentar({ fechas: [{ mes: 4, dia: 31, dias: 1, mensaje: "x" }] })).status, 400, "31 de abril");
  assert.equal((await intentar({ fechas: [{ mes: 6, dia: -5, dias: 1, mensaje: "x" }] })).status, 400, "quinto domingo");
  assert.equal((await intentar({ fechas: [{ mes: 6, dia: 1, dias: 11, mensaje: "x" }] })).status, 400, "más de 10 días");
  assert.equal((await intentar({ frases: ["x".repeat(t.MAX_FRASE + 1)] })).status, 400, "frase larga");
  assert.equal((await intentar({ frases: ["  "] })).status, 400, "frase vacía");
  assert.equal((await intentar({}, mesero)).status, 403);
  const largo = await admin.post("/api/admin", { accion: "ticket.guardar", mensaje: "x".repeat(201), fechasEspeciales: true });
  assert.equal(largo.status, 400);
});
