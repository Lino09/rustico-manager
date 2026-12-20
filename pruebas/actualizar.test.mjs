// deploy/actualizar.sh: una versión nueva se compila aparte y, si no compila o no arranca, la que
// estaba sigue atendiendo. Se prueba en una carpeta temporal con un repositorio de git de verdad,
// un npm de mentira (compila al instante, o falla si la versión trae el archivo ROTA) y un servidor
// de mentira (contesta /api/salud con su versión, o no arranca si la versión trae NO_ARRANCA).
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { esperar, puertoLibre } from "./ayuda.mjs";

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "comandas-actualizar-"));
const origen = path.join(tmp, "origen.git"); // GitHub
const desarrollo = path.join(tmp, "desarrollo"); // donde se programa
const proyecto = path.join(tmp, "proyecto"); // la laptop del restaurante
let puerto;

const git = (cwd, ...a) =>
  execFileSync("git", a, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_AUTHOR_NAME: "Prueba", GIT_AUTHOR_EMAIL: "prueba@ejemplo.invalid", GIT_COMMITTER_NAME: "Prueba", GIT_COMMITTER_EMAIL: "prueba@ejemplo.invalid" },
  }).trim();

const escribir = (dir, archivo, texto) => {
  fs.mkdirSync(path.dirname(path.join(dir, archivo)), { recursive: true });
  fs.writeFileSync(path.join(dir, archivo), texto);
};

/** Publica una versión desde "desarrollo"; `cambios` son archivos a escribir (null = borrar). */
function publicar(mensaje, cambios = {}) {
  for (const [archivo, texto] of Object.entries(cambios)) {
    if (texto === null) fs.rmSync(path.join(desarrollo, archivo), { force: true });
    else escribir(desarrollo, archivo, texto);
  }
  escribir(desarrollo, "LEEME.txt", `${mensaje}\n`);
  git(desarrollo, "add", "-A");
  git(desarrollo, "commit", "-qm", mensaje);
  git(desarrollo, "push", "-q");
  return git(desarrollo, "rev-parse", "--short", "HEAD");
}

const entorno = () => ({
  ...process.env,
  COMANDAS_NPM: path.join(proyecto, "herramientas", "npm-falso.mjs"),
  COMANDAS_REINICIAR: `node ${path.join(proyecto, "herramientas", "reiniciar.mjs")}`,
  COMANDAS_RESPALDAR: "true",
  COMANDAS_ESPERA: "3",
  COMANDAS_SIN_PREGUNTAR: "1",
  PUERTO_FALSO: String(puerto),
});

/** Corre un script de deploy/ en el proyecto: { codigo, salida }. */
const correr = (script, ...args) => correrCon({}, script, ...args);
function correrCon(extra, script, ...args) {
  try {
    const salida = execFileSync("bash", [path.join(proyecto, "deploy", script), ...args], {
      cwd: proyecto,
      env: { ...entorno(), ...extra },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { codigo: 0, salida };
  } catch (e) {
    return { codigo: e.status, salida: `${e.stdout}${e.stderr}` };
  }
}

// Puede fallar una vez justo después de reiniciar (fetch reusa la conexión con el servidor que
// ya se apagó): por eso, tras un cambio, se espera con esperar(versionQueResponde, …).
const versionQueResponde = () =>
  fetch(`http://127.0.0.1:${puerto}/api/salud`, { signal: AbortSignal.timeout(1000) })
    .then((r) => r.json())
    .then((j) => j.version, () => null);
const actual = () => path.basename(fs.readlinkSync(path.join(proyecto, "actual")));

before(async () => {
  puerto = await puertoLibre();
  git(tmp, "init", "-q", "--bare", "-b", "main", origen);
  git(tmp, "clone", "-q", origen, desarrollo);
  git(desarrollo, "checkout", "-q", "-b", "main");
  // "¿Está quieto el local?" de mentira: sí, salvo que QUIETO_FALSO diga el motivo para esperar.
  escribir(tmp, "quieto-falso.mjs", `if (process.env.QUIETO_FALSO) { console.log(process.env.QUIETO_FALSO); process.exit(1); }\n`);
  for (const f of ["versiones.sh", "actualizar.sh"]) escribir(desarrollo, `deploy/${f}`, fs.readFileSync(path.join(RAIZ, "deploy", f), "utf8"));
  // npm de mentira: `ci` no hace nada; `run build` falla si la versión trae ROTA.
  escribir(desarrollo, "herramientas/npm-falso.mjs", `#!/usr/bin/env node
import fs from "node:fs";
if (process.argv[2] === "run" && process.argv[3] === "build") {
  if (fs.existsSync("ROTA")) { console.error("error de compilación"); process.exit(1); }
  fs.mkdirSync(".next", { recursive: true });
  fs.writeFileSync(".next/BUILD_ID", "x");
}
`);
  // Servidor de mentira: contesta con el nombre de su carpeta (la versión), o no arranca.
  escribir(desarrollo, "servidor.mjs", `import fs from "node:fs";
import http from "node:http";
import path from "node:path";
if (fs.existsSync("NO_ARRANCA")) process.exit(1);
const version = path.basename(process.cwd());
http.createServer((q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ ok: true, version })); })
  .listen(Number(process.env.PUERTO_FALSO), "127.0.0.1");
`);
  // "systemctl restart": apaga el servidor anterior y arranca el de actual/.
  escribir(desarrollo, "herramientas/reiniciar.mjs", `import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const pidArchivo = path.join(dir, "servidor.pid");
if (fs.existsSync(pidArchivo)) {
  const pid = Number(fs.readFileSync(pidArchivo, "utf8"));
  try { process.kill(pid, "SIGKILL"); } catch {}
  for (let i = 0; i < 100; i++) { try { process.kill(pid, 0); } catch { break; } await new Promise((r) => setTimeout(r, 30)); }
}
const cwd = fs.realpathSync(path.join(dir, "actual"));
const p = spawn(process.execPath, ["servidor.mjs"], { cwd, detached: true, stdio: "ignore", env: process.env });
fs.writeFileSync(pidArchivo, String(p.pid));
p.unref();
`);
  fs.chmodSync(path.join(desarrollo, "herramientas/npm-falso.mjs"), 0o755);
  escribir(desarrollo, ".gitignore", "versiones/\nactual\nactual.nuevo\nservidor.pid\n.env.production\n");
  publicar("versión 1");
  git(tmp, "clone", "-q", origen, proyecto);
  fs.chmodSync(path.join(proyecto, "herramientas/npm-falso.mjs"), 0o755);
  escribir(proyecto, ".env.production", `PORT=${puerto}\n`);
});

after(() => {
  try {
    process.kill(Number(fs.readFileSync(path.join(proyecto, "servidor.pid"), "utf8")), "SIGKILL");
  } catch {
    // no estaba corriendo
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

let v1, v2;

test("instalación: compila la versión en su carpeta y el servicio corre de `actual`", async () => {
  v1 = git(proyecto, "rev-parse", "--short", "HEAD");
  // Lo que hace deploy/instalar.sh con las versiones (el resto es systemd).
  execFileSync("bash", ["-c", `set -e; DIR="${proyecto}"; source deploy/versiones.sh; preparar_version ${v1}; cambiar_a ${v1}`], {
    cwd: proyecto, env: entorno(), stdio: "ignore",
  });
  assert.equal(actual(), v1);
  assert.ok(fs.existsSync(path.join(proyecto, "versiones", v1, ".lista")));
  assert.equal(await esperar(versionQueResponde, 3000, "que responda"), v1);
});

test("actualización buena: compila aparte, cambia y deja la anterior para regresar", async () => {
  v2 = publicar("versión 2");
  const r = correr("actualizar.sh");
  assert.equal(r.codigo, 0, r.salida);
  assert.equal(actual(), v2);
  assert.equal(await versionQueResponde(), v2);
  assert.equal(fs.readFileSync(path.join(proyecto, "versiones", ".anterior"), "utf8").trim(), v1);
  assert.equal(git(proyecto, "rev-parse", "--short", "HEAD"), v2, "los comandos también quedan en la versión nueva");
  assert.match(correr("actualizar.sh").salida, /Ya está corriendo la versión más nueva/);
});

test("si la versión nueva no compila, la que está corriendo ni se entera", async () => {
  const v3 = publicar("versión 3 rota", { ROTA: "x" });
  const r = correr("actualizar.sh");
  assert.notEqual(r.codigo, 0);
  assert.match(r.salida, new RegExp(`La versión ${v3} no compiló`));
  assert.equal(actual(), v2);
  assert.equal(await versionQueResponde(), v2, "sigue atendiendo la misma");
  assert.ok(!fs.existsSync(path.join(proyecto, "versiones", v3)), "no deja la compilación a medias");
  assert.equal(git(proyecto, "rev-parse", "--short", "HEAD"), v2);
});

test("si la versión nueva compila pero no arranca, regresa sola a la anterior", async () => {
  const v4 = publicar("versión 4 no arranca", { ROTA: null, NO_ARRANCA: "x" });
  const r = correr("actualizar.sh");
  assert.notEqual(r.codigo, 0);
  assert.match(r.salida, new RegExp(`La versión ${v4} no respondió.*regreso a ${v2}`, "s"));
  assert.equal(actual(), v2);
  assert.equal(await esperar(versionQueResponde, 3000, "que vuelva a responder"), v2);
  assert.equal(fs.readFileSync(path.join(proyecto, "versiones", ".anterior"), "utf8").trim(), v1, "la anterior sigue siendo la buena");
});

test("regresar a mano vuelve a la versión anterior", async () => {
  const r = correr("actualizar.sh", "regresar");
  assert.equal(r.codigo, 0, r.salida);
  assert.equal(actual(), v1);
  assert.equal(await versionQueResponde(), v1);
});

test("se quedan sólo las últimas versiones en disco", async () => {
  publicar("versión 5", { NO_ARRANCA: null });
  assert.equal(correr("actualizar.sh").codigo, 0);
  const v6 = publicar("versión 6");
  const r = correr("actualizar.sh");
  assert.equal(r.codigo, 0, r.salida);
  assert.equal(await versionQueResponde(), v6);
  const carpetas = fs.readdirSync(path.join(proyecto, "versiones")).filter((f) => !f.startsWith("."));
  assert.ok(carpetas.length <= 3, `quedaron ${carpetas.join(", ")}`);
  assert.ok(carpetas.includes(v6));
});

// ---------- Actualización automática (comandas-actualizar.timer) ----------
const auto = (motivo = "") => correrCon({ COMANDAS_QUIETO: `node ${path.join(tmp, "quieto-falso.mjs")}`, QUIETO_FALSO: motivo }, "actualizar.sh", "auto");
const fallida = () => {
  try {
    return fs.readFileSync(path.join(proyecto, "versiones", ".fallida"), "utf8").trim();
  } catch {
    return null;
  }
};

test("auto: compila la versión nueva pero no cambia mientras el local no esté quieto", async () => {
  const antes = actual();
  const v7 = publicar("versión 7");
  const r = auto("hay 2 cuentas abiertas");
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, new RegExp(`${v7} está lista; se cambia cuando el local esté quieto \\(ahora: hay 2 cuentas abiertas\\)`));
  assert.ok(fs.existsSync(path.join(proyecto, "versiones", v7, ".lista")), "ya quedó compilada");
  assert.equal(actual(), antes);
  assert.equal(await versionQueResponde(), antes);

  const r2 = auto();
  assert.equal(r2.codigo, 0, r2.salida);
  assert.match(r2.salida, /ya estaba compilada/, "no compila dos veces");
  assert.equal(actual(), v7);
  assert.equal(await esperar(versionQueResponde, 3000, "que responda la nueva"), v7);
  assert.match(auto().salida, /Ya está corriendo la versión más nueva/);
});

test("auto: una versión que falla no se reintenta sola cada 15 minutos; la siguiente sí entra", async () => {
  const antes = actual();
  const v8 = publicar("versión 8 rota", { ROTA: "x" });
  assert.notEqual(auto().codigo, 0);
  assert.equal(fallida(), v8);
  const r = auto();
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, new RegExp(`La versión ${v8} ya falló antes`));
  assert.doesNotMatch(r.salida, /Compilando/);
  assert.equal(actual(), antes);
  assert.notEqual(correr("actualizar.sh").codigo, 0, "a mano sí se reintenta");

  const v9 = publicar("versión 9 arreglada", { ROTA: null });
  const r2 = auto();
  assert.equal(r2.codigo, 0, r2.salida);
  assert.equal(actual(), v9);
  assert.equal(await esperar(versionQueResponde, 3000, "que responda la nueva"), v9);
  assert.equal(fallida(), null, "se olvida la que falló");
});

test("auto: una versión que no arranca también queda como fallida y sigue la anterior", async () => {
  const antes = actual();
  const v10 = publicar("versión 10 no arranca", { NO_ARRANCA: "x" });
  assert.notEqual(auto().codigo, 0);
  assert.equal(fallida(), v10);
  assert.equal(actual(), antes);
  assert.equal(await esperar(versionQueResponde, 3000, "que vuelva a responder"), antes);
  publicar("versión 11", { NO_ARRANCA: null });
  assert.equal(auto().codigo, 0);
});

test("ACTUALIZAR_RAMA: el restaurante sigue otra rama (p. ej. estable) y sólo baja lo que llega ahí", async () => {
  const envArchivo = path.join(proyecto, ".env.production");
  const envAntes = fs.readFileSync(envArchivo, "utf8");
  try {
    const probada = actual();
    git(desarrollo, "push", "-q", "origin", "HEAD:estable");
    fs.writeFileSync(envArchivo, `${envAntes}ACTUALIZAR_RAMA=estable\n`);
    const v12 = publicar("versión 12, todavía en prueba");
    const r = auto();
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /Ya está corriendo la versión más nueva/);
    assert.equal(actual(), probada);

    git(desarrollo, "push", "-q", "origin", "HEAD:estable");
    const r2 = auto();
    assert.equal(r2.codigo, 0, r2.salida);
    assert.equal(actual(), v12);
  } finally {
    fs.writeFileSync(envArchivo, envAntes);
  }
});

test("no corren dos actualizaciones a la vez", async () => {
  const candado = path.join(proyecto, "versiones", ".candado");
  const otro = spawn("flock", ["-x", candado, "sleep", "5"], { stdio: "ignore" });
  try {
    await esperar(() => {
      try {
        execFileSync("flock", ["-n", candado, "true"]);
        return false;
      } catch {
        return true;
      }
    }, 3000, "que el otro tome el candado");
    const r = auto();
    assert.notEqual(r.codigo, 0);
    assert.match(r.salida, /Ya hay una actualización corriendo/);
  } finally {
    otro.kill();
  }
});
