"use client";

import { useEffect, useState } from "react";

type EventoInstalar = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

/**
 * Instalar la página principal como app. Chrome/Android (con HTTPS) ofrece el botón; si no
 * (iPhone, o sin HTTPS), se explica dónde está "Agregar a pantalla de inicio". Ya instalada, nada.
 */
export function Instalar() {
  const [estado, setEstado] = useState<"revisando" | "instalada" | "boton" | "iphone" | "menu">("revisando");
  const [evento, setEvento] = useState<EventoInstalar | null>(null);

  useEffect(() => {
    const instalada = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sólo se sabe en el navegador
    setEstado(instalada ? "instalada" : iphone ? "iphone" : "menu");
    const alOfrecer = (e: Event) => {
      e.preventDefault();
      setEvento(e as EventoInstalar);
      setEstado("boton");
    };
    const alInstalar = () => setEstado("instalada");
    addEventListener("beforeinstallprompt", alOfrecer);
    addEventListener("appinstalled", alInstalar);
    return () => {
      removeEventListener("beforeinstallprompt", alOfrecer);
      removeEventListener("appinstalled", alInstalar);
    };
  }, []);

  if (estado === "revisando" || estado === "instalada") return null;
  if (estado === "boton" && evento) {
    return (
      <button
        onClick={async () => {
          await evento.prompt();
          if ((await evento.userChoice).outcome === "accepted") setEstado("instalada");
        }}
        className="w-full rounded-2xl bg-[#ff4fa3] py-4 text-lg font-semibold text-[#15110f] shadow-[0_0_24px_rgb(255_79_163/0.45)] active:bg-[#ff8cc6]"
      >
        Instalar Rústico en este aparato
      </button>
    );
  }
  return (
    <p className="rounded-2xl bg-black/40 px-4 py-3 text-center text-sm text-stone-600 ring-1 ring-white/10">
      Para tenerla como app:{" "}
      {estado === "iphone" ? (
        <>
          toca <strong className="text-stone-800">Compartir</strong> y luego <strong className="text-stone-800">Agregar a inicio</strong>.
        </>
      ) : (
        <>
          en el menú del navegador (⋮), <strong className="text-stone-800">Agregar a pantalla de inicio</strong> o{" "}
          <strong className="text-stone-800">Instalar app</strong>.
        </>
      )}
    </p>
  );
}
