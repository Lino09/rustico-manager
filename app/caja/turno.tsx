"use client";

import { useState } from "react";
import { ETIQUETA_TURNO, NOMBRES_TURNO, type NombreTurno } from "@/lib/caja-tipos";
import { claseBotonPrincipal, claseBotonSecundario, Hoja } from "../admin/ui";

/** Sugerencia por la hora: antes de las 3 de la tarde, mañana. Sólo marca el botón; igual hay que tocarlo. */
const sugerido = (): NombreTurno => (new Date().getHours() < 15 ? "manana" : "tarde");

/**
 * ¿Mañana o tarde? Al abrir el turno se elige con un toque. Para cambiarlo (o ponerlo a un turno
 * que se abrió sin decir) pide confirmar, porque cambia lo que dice el corte.
 */
export function DialogoTurno({
  actual,
  titulo,
  ayuda,
  confirmar,
  onElegir,
  onCerrar,
}: {
  actual: NombreTurno | null;
  titulo: string;
  ayuda?: string;
  /** Pedir "¿Seguro?" antes de mandar. */
  confirmar: boolean;
  onElegir: (nombre: NombreTurno) => Promise<boolean>;
  onCerrar: () => void;
}) {
  const [elegido, setElegido] = useState<NombreTurno | null>(null);
  const [enviando, setEnviando] = useState(false);
  const marcado = actual ?? sugerido();

  const mandar = async (n: NombreTurno) => {
    setEnviando(true);
    const ok = await onElegir(n);
    setEnviando(false);
    if (ok) onCerrar();
  };

  if (confirmar && elegido) {
    return (
      <Hoja
        titulo="¿Cambiar el turno?"
        onCerrar={onCerrar}
        pie={
          <div className="flex w-full gap-2">
            <button onClick={() => setElegido(null)} className={`${claseBotonSecundario} flex-1`}>
              No, regresar
            </button>
            <button disabled={enviando} onClick={() => void mandar(elegido)} className={`${claseBotonPrincipal} flex-1`}>
              Sí, es de la {ETIQUETA_TURNO[elegido].toLowerCase()}
            </button>
          </div>
        }
      >
        <p className="text-lg">
          {actual ? (
            <>
              Este turno dice <strong>{ETIQUETA_TURNO[actual]}</strong>. ¿Cambiarlo a <strong>{ETIQUETA_TURNO[elegido]}</strong>?
            </>
          ) : (
            <>
              ¿Este turno es el de la <strong>{ETIQUETA_TURNO[elegido].toLowerCase()}</strong>?
            </>
          )}
        </p>
        <p className="mt-2 text-sm text-stone-600">Así saldrá en el corte y en los reportes.</p>
      </Hoja>
    );
  }

  return (
    <Hoja titulo={titulo} onCerrar={onCerrar}>
      {ayuda && <p className="mb-4 text-sm text-stone-600">{ayuda}</p>}
      <div className="grid grid-cols-2 gap-3">
        {NOMBRES_TURNO.map((n) => {
          const esActual = actual === n;
          return (
            <button
              key={n}
              disabled={enviando || esActual}
              onClick={() => (confirmar ? setElegido(n) : void mandar(n))}
              aria-pressed={esActual}
              className={`flex min-h-28 flex-col items-center justify-center gap-2 rounded-2xl text-2xl font-bold ring-2 active:scale-[0.98] disabled:cursor-default ${
                n === marcado ? "bg-orange-700 text-white ring-orange-700" : "bg-superficie ring-stone-300"
              }`}
            >
              {ETIQUETA_TURNO[n]}
              {esActual && <span className="text-sm font-normal">(es el actual)</span>}
            </button>
          );
        })}
      </div>
    </Hoja>
  );
}
