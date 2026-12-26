// El bot de Telegram (scripts/vigia.mjs) contra un Telegram y un Comandas de mentira.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { esperar } from "./ayuda.mjs";

const RAIZ = path.resolve(import.meta.dirname, "..");
const TOKEN = "123456789:AAEprueba_prueba_prueba_prueba_prueba";
const CHAT = 777;
let tmp, tg, app, hijo;
const T = { buzon: [], enviados: [], ping: 0, internet: true };
const salud = { arriba: true, impresora: { ok: true, error: null, configurada: true } };

const escuchar = (manejar) =>
  new Promise((r) => {
    const s = http.createServer(manejar).listen(0, "127.0.0.1", () => r(s));
  });
const url = (s) => `http://127.0.0.1:${s.address().port}`;
let update = 1;
const escribirle = (text, chat = CHAT, mas = {}) =>
  T.buzon.push({ update_id: update++, message: { date: Math.floor(Date.now() / 1000), text, chat: { id: chat, type: "private", first_name: "Lino" }, ...mas } });

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "comandas-vigia-"));
  fs.mkdirSync(path.join(tmp, "scripts"));
  fs.mkdirSync(path.join(tmp, "energia", "AC"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "energia", "AC", "type"), "Mains\n");
  fs.writeFileSync(path.join(tmp, "energia", "AC", "online"), "1\n");
  for (const f of ["vigia.mjs", "entorno.mjs"]) fs.copyFileSync(path.join(RAIZ, "scripts", f), path.join(tmp, "scripts", f));
  tg = await escuchar(async (req, res) => {
    if (req.url === "/ping") return T.ping++, res.end();
    if (!T.internet) return req.socket.destroy();
    let cuerpo = "";
    for await (const c of req) cuerpo += c;
    const datos = cuerpo ? JSON.parse(cuerpo) : {};
    const [, token, metodo] = /^\/bot([^/]+)\/(\w+)$/.exec(req.url) ?? [];
    const contestar = (codigo, j) => res.writeHead(codigo, { "content-type": "application/json" }).end(JSON.stringify(j));
    if (token !== TOKEN) return contestar(401, { ok: false });
    if (metodo === "getMe") return contestar(200, { ok: true, result: { username: "rustico_bot" } });
    if (metodo === "sendMessage") return T.enviados.push(datos), contestar(200, { ok: true, result: {} });
    T.buzon = T.buzon.filter((u) => u.update_id >= datos.offset);
    setTimeout(() => contestar(200, { ok: true, result: T.buzon }), 30);
  });
  app = await escuchar((_req, res) => {
    if (!salud.arriba) return res.writeHead(500).end();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, impresora: salud.impresora, impresoraCaja: null }));
  });
});
after(() => {
  tg?.close();
  app?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() => {
  T.buzon = [];
  T.enviados = [];
});

const correr = (orden, extra = {}) => {
  const h = spawn(process.execPath, [path.join(tmp, "scripts", "vigia.mjs"), ...(orden ? [orden] : [])], {
    cwd: tmp,
    env: {
      PATH: process.env.PATH,
      TELEGRAM_API: url(tg),
      VIGIA_CADA_MS: "80",
      VIGIA_ENERGIA: path.join(tmp, "energia"),
      VIGIA_PING_URL: `${url(tg)}/ping`,
      COMANDAS_CADDYFILE: path.join(tmp, "Caddyfile"),
      DB_PATH: path.join(tmp, "comandas.db"),
      PORT: String(app.address().port),
      ...extra,
    },
  });
  h.texto = "";
  h.stdout.on("data", (d) => (h.texto += d));
  h.stderr.on("data", (d) => (h.texto += d));
  h.fin = new Promise((r) => h.on("exit", r));
  return h;
};
const conVigia = async (hacer) => {
  hijo = correr(null, { TELEGRAM_TOKEN: TOKEN, TELEGRAM_CHAT: String(CHAT) });
  try {
    await esperar(() => hijo.texto.includes("Vigía andando"));
    await hacer();
    assert.ok(!hijo.texto.includes(TOKEN), "la clave no sale en el registro");
  } finally {
    hijo.kill();
    await hijo.fin;
  }
};
const llego = (que) => esperar(() => T.enviados.find((m) => que.test(m.text)), 4000, String(que));

test("vincular: sólo el que manda el número queda conectado, y .env.production conserva lo demás", async () => {
  const env = path.join(tmp, ".env.production");
  fs.writeFileSync(env, "PRINTER_URL=tcp://10.0.0.9\nTELEGRAM_CHAT=1\n", { mode: 0o644 });
  const h = correr("vincular", { TOKEN_NUEVO: TOKEN });
  const codigo = await esperar(() => /número: {2}(\d{6})/.exec(h.texto)?.[1]);
  escribirle("/start", 666);
  escribirle(codigo, 555, { chat: { id: 555, type: "group" } });
  escribirle(codigo);
  assert.equal(await h.fin, 0, h.texto);
  assert.equal(fs.readFileSync(env, "utf8"), `PRINTER_URL=tcp://10.0.0.9\nTELEGRAM_TOKEN=${TOKEN}\nTELEGRAM_CHAT=${CHAT}\n`);
  assert.equal(fs.statSync(env).mode & 0o777, 0o600);
  assert.ok(!h.texto.includes(TOKEN));

  const o = correr("olvidar");
  assert.equal(await o.fin, 0);
  assert.equal(fs.readFileSync(env, "utf8"), "PRINTER_URL=tcp://10.0.0.9\n");
  fs.rmSync(env);
});

test("vincular: una clave mala o adivinar el número no conecta nada", async () => {
  const mala = correr("vincular", { TOKEN_NUEVO: TOKEN.replace("1", "9") });
  assert.equal(await mala.fin, 1);
  assert.match(mala.texto, /no reconoce esa clave/);
  const h = correr("vincular", { TOKEN_NUEVO: TOKEN });
  await esperar(() => /número/.test(h.texto));
  for (let i = 0; i < 5; i++) escribirle(String(i), 666);
  assert.equal(await h.fin, 1);
  assert.match(h.texto, /Demasiados números/);
  assert.equal(fs.existsSync(path.join(tmp, ".env.production")), false);
});

test("contesta el estado a su dueño y a nadie más", async () => {
  await conVigia(async () => {
    escribirle("estado", 666);
    escribirle("estado", CHAT, { chat: { id: CHAT, type: "group" } });
    escribirle("estado");
    const { text } = await llego(/Sistema funcionando/);
    assert.match(text, /^✅/);
    assert.match(text, /Impresora sin fallas/);
    assert.match(text, /Conectada a la corriente/);
    assert.match(text, /falta la USB/);
    assert.doesNotMatch(text, /Caddy/, "esta instalación no usa HTTPS");
    assert.ok(T.enviados.every((m) => String(m.chat_id) === String(CHAT)));
    assert.equal(T.enviados.length, 1, "un mensaje, una respuesta");
    assert.ok(T.ping > 0, "se reporta afuera");
  });
});

test("avisa una vez cuando se cae el sistema o la impresora, y cuando se compone", async () => {
  await conVigia(async () => {
    salud.impresora = { ok: false, error: "no contesta", configurada: true };
    await llego(/❌ Impresora con problema: no contesta/);
    salud.arriba = false;
    await llego(/❌ El sistema no responde/);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(T.enviados.length, 2, "no repite, ni da por compuesta la impresora sin saber");
    salud.arriba = true;
    await llego(/✅ Ya quedó: Sistema funcionando/);
    salud.impresora = { ok: true, error: null, configurada: true };
    await llego(/✅ Ya quedó: Impresora sin fallas/);
  });
});

test("Caddy apagado y sin corriente", async () => {
  await conVigia(async () => {
    fs.writeFileSync(path.join(tmp, "Caddyfile"), "# deploy/https.sh\nhttps://127.0.0.1:9 {\n}\nhttp://127.0.0.1:9 {\n}\n");
    await llego(/❌ Caddy \(HTTPS\) está apagado\n.*systemctl restart caddy/);
    fs.rmSync(path.join(tmp, "Caddyfile"));
    fs.writeFileSync(path.join(tmp, "energia", "AC", "online"), "0\n");
    await llego(/❌ Sin corriente: está usando la batería/);
    fs.writeFileSync(path.join(tmp, "energia", "AC", "online"), "1\n");
    await llego(/Ya quedó: Conectada/);
  });
});

test("sin internet: el aviso y la respuesta salen cuando vuelve", async () => {
  await conVigia(async () => {
    T.internet = false;
    salud.arriba = false;
    escribirle("estado", CHAT, { date: Math.floor(Date.now() / 1000) - 3600 });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(T.enviados.length, 0);
    T.internet = true;
    await llego(/🚨[^]*El sistema no responde/);
    await llego(/apenas vi tu mensaje/);
    salud.arriba = true;
    await llego(/Ya quedó/);
  });
});

test("se reinicia solo cuando una actualización cambia el archivo", async () => {
  hijo = correr(null, { TELEGRAM_TOKEN: TOKEN, TELEGRAM_CHAT: String(CHAT) });
  await esperar(() => hijo.texto.includes("Vigía andando"));
  const f = path.join(tmp, "scripts", "vigia.mjs");
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  assert.equal(await hijo.fin, 0);
  assert.match(hijo.texto, /versión nueva del vigía/);
});
