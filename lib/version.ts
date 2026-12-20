import "server-only";
import fs from "node:fs";
import path from "node:path";

/**
 * La versión que está corriendo: el BUILD_ID de la compilación (next.config.ts lo hace igual a la
 * versión que llevan dentro las pantallas). Sin compilar (`next dev`), la que se grabó en el código.
 */
export const VERSION_SERVIDOR: string = (() => {
  try {
    return fs.readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(), ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    return process.env.VERSION_APP ?? "desarrollo";
  }
})();
