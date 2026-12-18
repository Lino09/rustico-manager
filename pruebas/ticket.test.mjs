// Pie de la cuenta impresa: mensaje según la fecha (o agradecimiento) y el mensaje del dueño,
// que se cambia en Admin → Ticket.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { abrirBase, accionAdmin, asegurarTurno, entrar, pedir, catalogo } from "./ayuda.mjs";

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
  base?.close();
});

test("fechas especiales: cada una en su día, y el resto del año el agradecimiento", () => {
  const r = "Rústico";
  assert.equal(t.mensajeDelDia("2026-12-25", r), "¡Feliz Navidad!");
  assert.equal(t.mensajeDelDia("2027-05-10", r), "¡Feliz Día de las Madres!");
  assert.equal(t.mensajeDelDia("2026-09-16", r), "¡Viva México! Felices fiestas patrias.");
  assert.equal(t.mensajeDelDia("2026-11-02", r), "Feliz Día de Muertos. Gracias por acompañarnos.");
  assert.equal(t.mensajeDelDia("2026-06-21", r), "¡Feliz Día del Padre!", "tercer domingo de junio de 2026");
  assert.equal(t.mensajeDelDia("2027-06-20", r), "¡Feliz Día del Padre!", "tercer domingo de junio de 2027");
  const frases = t.FRASES_GENERALES.flatMap((g) => g.frases).map((f) => f.replaceAll("{r}", r));
  assert.ok(frases.includes(t.mensajeDelDia("2026-06-14", r)), "el segundo domingo de junio es un día normal");
  assert.ok(frases.includes(t.mensajeDelDia("2026-03-03", r)));
  assert.ok(frases.includes(t.mensajeDelDia("2026-12-25", r, false)), "apagadas: también Navidad lleva una frase normal");
});

test("días normales: la frase cambia de una cuenta a otra, pero la misma cuenta siempre lleva la suya", () => {
  const r = "Rústico";
  const de = (cuenta) => t.mensajeDelDia("2026-03-03", r, true, cuenta);
  assert.equal(de(17), de(17), "reimprimir no la cambia");
  const distintas = new Set(Array.from({ length: 40 }, (_, i) => de(i + 1)));
  const total = t.FRASES_GENERALES.flatMap((g) => g.frases).length;
  assert.ok(distintas.size >= total / 2, `40 cuentas seguidas usan muchas frases distintas (${distintas.size} de ${total})`);
  assert.ok(![...distintas].some((f) => f.includes("{r}")), "el nombre del restaurante se pone");
});

test("ningún mensaje de fecha ni frase pasa de dos renglones del ticket (48 letras)", () => {
  for (const f of t.FECHAS_ESPECIALES) assert.ok(f.mensaje.length <= 96, f.mensaje);
  for (const f of t.FRASES_GENERALES.flatMap((g) => g.frases)) assert.ok(f.replaceAll("{r}", "Rústico Grill House").length <= 96, f);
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

test("el mensaje del dueño sale en la cuenta, después del mensaje del día", async () => {
  const e = await accionAdmin(admin, { accion: "ticket.guardar", mensaje: "  Síguenos en Instagram @rustico\r\nWiFi: Rustico  ", fechasEspeciales: false });
  assert.deepEqual({ mensaje: e.ticket.mensaje, fechas: e.ticket.fechasEspeciales }, { mensaje: "Síguenos en Instagram @rustico\nWiFi: Rustico", fechas: false });
  const pie = await pieDeCuenta();
  assert.equal(pie.length, 2);
  const frases = t.FRASES_GENERALES.flatMap((g) => g.frases).map((f) => f.replaceAll("{r}", "Rústico Grill House"));
  assert.ok(frases.includes(pie[0]), `con las fechas apagadas va una frase normal: ${pie[0]}`);
  assert.equal(pie[1], "Síguenos en Instagram @rustico\nWiFi: Rustico");
});

test("sin mensaje del dueño sólo va el del día", async () => {
  await accionAdmin(admin, { accion: "ticket.guardar", mensaje: "", fechasEspeciales: true });
  const pie = await pieDeCuenta();
  assert.equal(pie.length, 1);
});

test("el mensaje tiene límite y sólo un admin lo cambia", async () => {
  const largo = await admin.post("/api/admin", { accion: "ticket.guardar", mensaje: "x".repeat(201), fechasEspeciales: true });
  assert.equal(largo.status, 400);
  const ajeno = await mesero.post("/api/admin", { accion: "ticket.guardar", mensaje: "hola", fechasEspeciales: true });
  assert.equal(ajeno.status, 403);
});
