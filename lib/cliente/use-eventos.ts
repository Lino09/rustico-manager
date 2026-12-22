"use client";

import { useEffect, useRef, useState } from "react";
import type { Evento } from "../eventos-tipos";
import { esOtraVersion, recargarAlQuedarQuieta, refrescarDeVezEnCuando } from "./version";

/**
 * Escucha /api/eventos. EventSource se reconecta solo; cada vez que conecta
 * llega un evento "hola" y conviene recargar el estado completo, porque los
 * eventos ocurridos mientras estaba desconectado no se reenvían.
 *
 * El stream pide sesión: con `activo = false` (nadie ha entrado) no se conecta, y al
 * entrar se conecta. Si el servidor lo rechaza (la sesión venció), EventSource ya no
 * reintenta por su cuenta: se reintenta aquí cada pocos segundos.
 * Devuelve si el stream está conectado.
 */
export function useEventos(alEvento: (e: Evento) => void, activo = true): boolean {
  const manejador = useRef(alEvento);
  const [conectado, setConectado] = useState(false);

  useEffect(() => {
    manejador.current = alEvento;
  });

  useEffect(() => {
    if (!activo) return;
    refrescarDeVezEnCuando();
    let fuente: EventSource | null = null;
    let reintento: ReturnType<typeof setTimeout> | undefined;
    const abrir = () => {
      const f = new EventSource("/api/eventos");
      fuente = f;
      f.onmessage = (m) => {
        let e: Evento;
        try {
          e = JSON.parse(m.data);
        } catch {
          return;
        }
        if (e.tipo === "hola") {
          setConectado(true);
          // Se actualizó el sistema mientras esta pantalla estaba abierta.
          if (esOtraVersion(e.version)) recargarAlQuedarQuieta();
        }
        manejador.current(e);
      };
      f.onerror = () => {
        setConectado(false);
        if (f.readyState === EventSource.CLOSED) reintento = setTimeout(abrir, 5_000);
      };
    };
    abrir();
    return () => {
      clearTimeout(reintento);
      fuente?.close();
      setConectado(false);
    };
  }, [activo]);

  return activo && conectado;
}
