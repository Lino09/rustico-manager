import { useEffect, useState } from "react";

const INTERVALO_MS = 5_000;
const TIMEOUT_MS = 3_000;

/**
 * ¿El servidor contesta? `navigator.onLine` sólo dice si hay WiFi, no si el
 * servidor está vivo, así que hacemos ping a /api/salud.
 */
export function useConexion(): boolean | null {
  const [conectado, setConectado] = useState<boolean | null>(null);

  useEffect(() => {
    let vivo = true;
    let timer: ReturnType<typeof setTimeout>;

    async function ping() {
      clearTimeout(timer);
      let ok = false;
      try {
        const r = await fetch("/api/salud", { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
        ok = r.ok;
      } catch {
        ok = false;
      }
      if (!vivo) return;
      setConectado(ok);
      timer = setTimeout(ping, INTERVALO_MS);
    }

    const ahora = () => void ping();
    window.addEventListener("online", ahora);
    window.addEventListener("offline", ahora);
    document.addEventListener("visibilitychange", ahora);
    ping();
    return () => {
      vivo = false;
      clearTimeout(timer);
      window.removeEventListener("online", ahora);
      window.removeEventListener("offline", ahora);
      document.removeEventListener("visibilitychange", ahora);
    };
  }, []);

  return conectado;
}
