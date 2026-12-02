"use client";

import { useEffect, useRef, useState } from "react";
import type { Evento } from "../eventos-tipos";

/**
 * Escucha /api/eventos. EventSource se reconecta solo; cada vez que conecta
 * llega un evento "hola" y conviene recargar el estado completo, porque los
 * eventos ocurridos mientras estaba desconectado no se reenvían.
 * Devuelve si el stream está conectado.
 */
export function useEventos(alEvento: (e: Evento) => void): boolean {
  const manejador = useRef(alEvento);
  const [conectado, setConectado] = useState(false);

  useEffect(() => {
    manejador.current = alEvento;
  });

  useEffect(() => {
    const fuente = new EventSource("/api/eventos");
    fuente.onmessage = (m) => {
      let e: Evento;
      try {
        e = JSON.parse(m.data);
      } catch {
        return;
      }
      if (e.tipo === "hola") setConectado(true);
      manejador.current(e);
    };
    fuente.onerror = () => setConectado(false);
    return () => fuente.close();
  }, []);

  return conectado;
}
