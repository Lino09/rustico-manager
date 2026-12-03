import { useEffect, useRef } from "react";

// Ventanas abiertas, la de hasta arriba al final: Escape sólo cierra ésa (p. ej. el cobro
// encima del detalle de la cuenta en caja).
const pila: symbol[] = [];

/** Cierra una ventana con la tecla Escape (laptop de caja o admin). */
export function useEscape(onCerrar: () => void, activo = true) {
  const cerrar = useRef(onCerrar);
  useEffect(() => {
    cerrar.current = onCerrar;
  });
  useEffect(() => {
    if (!activo) return;
    const yo = Symbol();
    pila.push(yo);
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || pila.at(-1) !== yo) return;
      e.preventDefault();
      cerrar.current();
    };
    window.addEventListener("keydown", alTeclear);
    return () => {
      window.removeEventListener("keydown", alTeclear);
      pila.splice(pila.indexOf(yo), 1);
    };
  }, [activo]);
}
