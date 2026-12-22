"use client";

// Después de actualizar el sistema, las pantallas que ya estaban abiertas (los teléfonos de los
// meseros, la tablet de cocina, caja) siguen corriendo el programa viejo hasta que alguien las
// recarga: no ven lo nuevo (p. ej. "Incluye") y pueden no entenderse con el servidor. Al reconectar,
// el servidor manda su versión; si no es la de la pantalla, se recarga sola en cuanto nadie la usa.
// Recargar no pierde nada: el pedido a medias y los envíos pendientes se guardan en el teléfono.

/** La versión con la que se compiló esta pantalla (next.config.ts). */
export const VERSION_PANTALLA = process.env.VERSION_APP;

const QUIETA_MS = 30_000;
let programada = false;

/** ¿La versión del servidor es otra? (sin versión de algún lado no se puede saber: no). */
export const esOtraVersion = (delServidor: string | undefined) => !!delServidor && !!VERSION_PANTALLA && delServidor !== VERSION_PANTALLA;

/** Recarga en cuanto la pantalla quede quieta 30 s o deje de verse; mientras, avisa con un botón. */
export function recargarAlQuedarQuieta() {
  if (programada || typeof window === "undefined") return;
  programada = true;
  const recargar = () => window.location.reload();
  if (document.visibilityState === "hidden") return recargar();

  let timer = setTimeout(recargar, QUIETA_MS);
  const movimiento = () => {
    clearTimeout(timer);
    timer = setTimeout(recargar, QUIETA_MS);
  };
  for (const ev of ["pointerdown", "keydown", "input", "scroll"]) window.addEventListener(ev, movimiento, { passive: true, capture: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") recargar();
  });

  const aviso = document.createElement("button");
  aviso.type = "button";
  aviso.textContent = "Hay una versión nueva del sistema · Toca para actualizar";
  aviso.setAttribute("role", "status");
  Object.assign(aviso.style, {
    position: "fixed",
    left: "50%",
    bottom: "calc(12px + env(safe-area-inset-bottom, 0px))",
    transform: "translateX(-50%)",
    zIndex: "2147483647",
    padding: "12px 18px",
    borderRadius: "999px",
    border: "0",
    background: "#c2410c",
    color: "#fff",
    font: "600 15px system-ui, sans-serif",
    boxShadow: "0 6px 20px rgba(0,0,0,.35)",
    maxWidth: "calc(100vw - 24px)",
  });
  aviso.addEventListener("click", recargar);
  document.body.appendChild(aviso);
}

// Una pantalla que pasa el día entero abierta (la tablet de caja, la de cocina) va juntando memoria
// en el navegador. Después de 12 h se recarga sola, la primera vez que nadie la toque en 5 min:
// queda como recién abierta. Nunca en medio de algo: con un toque, el reloj de los 5 min vuelve a empezar.
const REFRESCO_ABIERTA_MS = 12 * 60 * 60_000;
const REFRESCO_QUIETA_MS = 5 * 60_000;
let refrescoProgramado = false;

export function refrescarDeVezEnCuando() {
  if (refrescoProgramado || typeof window === "undefined") return;
  refrescoProgramado = true;
  const abierta = Date.now();
  let movimiento = abierta;
  for (const ev of ["pointerdown", "keydown", "input", "scroll"]) {
    window.addEventListener(ev, () => (movimiento = Date.now()), { passive: true, capture: true });
  }
  setInterval(() => {
    const ahora = Date.now();
    if (ahora - abierta > REFRESCO_ABIERTA_MS && ahora - movimiento > REFRESCO_QUIETA_MS) window.location.reload();
  }, 60_000);
}
