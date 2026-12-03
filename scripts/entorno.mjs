// Los scripts de terminal leen la misma configuración que el servidor (.env.production),
// para usar la misma base, las mismas carpetas de respaldo y el mismo puerto.
// Lo que ya venga en el entorno manda (igual que en Next.js y systemd).
// Importarlo PRIMERO, antes de cualquier módulo que lea process.env al cargarse.
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

for (const nombre of [".env.production.local", ".env.production", ".env"]) {
  const ruta = path.join(process.cwd(), nombre);
  if (!fs.existsSync(ruta)) continue;
  for (const [clave, valor] of Object.entries(parseEnv(fs.readFileSync(ruta, "utf8")))) {
    if (process.env[clave] === undefined) process.env[clave] = valor;
  }
}
