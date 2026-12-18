"use client";

import { useState } from "react";
import type { Cuenta } from "@/lib/cuentas";
import type { ResultadoPago } from "@/lib/caja";
import { METODOS_PAGO, NOMBRE_METODO, type MetodoPago } from "@/lib/caja-tipos";
import { nuevoUuid, pesos } from "../mesero/almacen";
import { aCentavos, aTextoPesos, Campo, claseBotonPrincipal, claseBotonSecundario, claseInput, Hoja } from "../admin/ui";
import { claseBotonCobrar, type HacerCaja } from "./app-caja";

const PORCENTAJES = [0, 10, 15, 20] as const;
/** Billetes con los que suelen pagar: se ofrecen los que alcanzan. */
const BILLETES = [5000, 10000, 20000, 50000, 100000];

/** Propina sobre el monto, redondeada a pesos enteros. */
const propinaDe = (monto: number, pct: number) => Math.round((monto * pct) / 100 / 100) * 100;

export function Cobrar({
  inicial,
  actual,
  hacer,
  onImprimir,
  onCerrar,
}: {
  /** La cuenta como estaba al empezar (sigue aquí aunque se cierre). */
  inicial: Cuenta;
  /** La cuenta como está ahora en el servidor; null si ya se cerró. */
  actual: Cuenta | null;
  hacer: HacerCaja;
  onImprimir: (cuentaId: number) => void;
  onCerrar: () => void;
}) {
  const cu = actual ?? inicial;
  const falta = actual ? actual.pendienteCentavos : 0;

  const [metodo, setMetodo] = useState<MetodoPago>("efectivo");
  const [montoTxt, setMontoTxt] = useState(() => aTextoPesos(inicial.pendienteCentavos));
  const [pct, setPct] = useState<number | "otra">(0);
  const [propinaTxt, setPropinaTxt] = useState("");
  const [recibidoTxt, setRecibidoTxt] = useState("");
  // Un id por cobro: si se corta la red y se reintenta, el servidor no cobra dos veces.
  const [envioId, setEnvioId] = useState(nuevoUuid);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<(ResultadoPago & { metodo: MetodoPago; montoCentavos: number; propinaCentavos: number }) | null>(null);

  const monto = aCentavos(montoTxt);
  const propina = pct === "otra" ? (propinaTxt.trim() === "" ? 0 : aCentavos(propinaTxt)) : propinaDe(monto ?? 0, pct);
  const aPagar = (monto ?? 0) + (propina ?? 0);
  const recibido = metodo === "efectivo" ? (recibidoTxt.trim() === "" ? aPagar : aCentavos(recibidoTxt)) : null;
  const cambio = recibido == null ? 0 : recibido - aPagar;

  const problema =
    monto == null || monto <= 0
      ? "Escribe cuánto se paga"
      : monto > falta
        ? `Sólo faltan ${pesos(falta)}`
        : propina == null
          ? "La propina no es una cantidad válida"
          : metodo === "efectivo" && (recibido == null || recibido < aPagar)
            ? `Recibido no alcanza: son ${pesos(aPagar)}`
            : null;

  const cobrar = async () => {
    if (problema || monto == null || propina == null) return;
    setEnviando(true);
    setError(null);
    const r = await hacer({
      accion: "pago.registrar",
      envioId,
      cuentaId: cu.id,
      metodo,
      montoCentavos: monto,
      propinaCentavos: propina,
      ...(metodo === "efectivo" && recibido != null ? { recibidoCentavos: recibido } : {}),
    });
    setEnviando(false);
    if (r.ok) {
      setHecho({ ...(r.j.pago as ResultadoPago), metodo, montoCentavos: monto, propinaCentavos: propina });
      setEnvioId(nuevoUuid());
      return;
    }
    setError(r.error);
    // Sin red no se sabe si llegó: se conserva el id para que el reintento no duplique.
    if (r.status !== 0) setEnvioId(nuevoUuid());
    if (typeof r.j.pendienteCentavos === "number") setMontoTxt(aTextoPesos(r.j.pendienteCentavos));
  };

  const otroPago = () => {
    setHecho(null);
    setMontoTxt(aTextoPesos(falta));
    setPct(0);
    setPropinaTxt("");
    setRecibidoTxt("");
    setError(null);
  };

  const titulo = `Cobrar ${cu.nombre ? `${cu.mesa} · ${cu.nombre}` : cu.mesa}`;

  if (hecho) {
    return (
      <Hoja
        titulo={titulo}
        onCerrar={onCerrar}
        pie={
          <>
            <button onClick={() => onImprimir(hecho.cuentaId)} className={claseBotonSecundario}>
              Imprimir comprobante
            </button>
            {hecho.cuentaCerrada || falta === 0 ? (
              <button onClick={onCerrar} className={`${claseBotonPrincipal} flex-1`}>
                Listo
              </button>
            ) : (
              <button onClick={otroPago} className={`${claseBotonPrincipal} flex-1`}>
                Cobrar lo que falta ({pesos(falta)})
              </button>
            )}
          </>
        }
      >
        <div role="status" className="py-4 text-center">
          <p className="text-lg font-semibold text-green-800">
            {NOMBRE_METODO[hecho.metodo]} {pesos(hecho.montoCentavos)}
            {hecho.propinaCentavos > 0 && ` + propina ${pesos(hecho.propinaCentavos)}`} ✓
          </p>
          {hecho.metodo === "efectivo" && (
            <p className="mt-4">
              <span className="block text-stone-600">Cambio</span>
              <span className="text-5xl font-bold tabular-nums">{pesos(hecho.cambioCentavos)}</span>
            </p>
          )}
          <p className="mt-4 text-lg font-bold">{hecho.cuentaCerrada ? "Cuenta pagada" : `Falta ${pesos(hecho.pendienteCentavos)}`}</p>
        </div>
      </Hoja>
    );
  }

  return (
    <Hoja
      titulo={titulo}
      onCerrar={onCerrar}
      pie={
        <button onClick={() => void cobrar()} disabled={!!problema || enviando || !actual} className={`${claseBotonCobrar} w-full text-lg`}>
          {enviando ? "Cobrando…" : `Cobrar ${pesos(aPagar)}`}
        </button>
      }
    >
      {!actual && <p className="rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-900">Esta cuenta ya se cerró.</p>}
      <p className="flex items-baseline justify-between text-lg">
        <span>Falta por pagar</span>
        <span className="text-2xl font-bold tabular-nums">{pesos(falta)}</span>
      </p>
      {cu.descuentoCentavos > 0 && (
        <p className="-mt-2 text-sm text-amber-800">
          Ya con {pesos(cu.descuentoCentavos)} de descuento ({cu.descuentos.map((d) => d.descripcion).join(", ")}).
        </p>
      )}

      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-stone-700">Método</legend>
        <div className="grid grid-cols-3 gap-2">
          {METODOS_PAGO.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMetodo(m)}
              aria-pressed={metodo === m}
              className={`rounded-xl py-3 font-semibold ${metodo === m ? "bg-stone-900 text-stone-50" : "bg-superficie ring-1 ring-stone-300 active:bg-stone-100"}`}
            >
              {NOMBRE_METODO[m]}
            </button>
          ))}
        </div>
      </fieldset>

      <div>
        <Campo etiqueta="Monto de este pago" ayuda="Si pagan por separado, cobra una parte y luego lo que falta.">
          <input inputMode="decimal" value={montoTxt} onChange={(e) => setMontoTxt(e.target.value)} className={claseInput} />
        </Campo>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={() => setMontoTxt(aTextoPesos(falta))} className="min-h-11 rounded-full px-4 text-sm font-semibold ring-1 ring-stone-300">
            Todo
          </button>
          {[2, 3, 4].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setMontoTxt(aTextoPesos(Math.min(falta, Math.ceil(falta / n / 100) * 100)))}
              className="min-h-11 rounded-full px-4 text-sm font-semibold ring-1 ring-stone-300"
            >
              Entre {n}
            </button>
          ))}
        </div>
      </div>

      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-stone-700">Propina</legend>
        <div className="grid grid-cols-5 gap-2">
          {PORCENTAJES.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPct(p)}
              aria-pressed={pct === p}
              className={`rounded-xl py-3 text-sm font-semibold ${pct === p ? "bg-stone-900 text-stone-50" : "bg-superficie ring-1 ring-stone-300 active:bg-stone-100"}`}
            >
              {p === 0 ? "Sin" : `${p}%`}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPct("otra")}
            aria-pressed={pct === "otra"}
            className={`rounded-xl py-3 text-sm font-semibold ${pct === "otra" ? "bg-stone-900 text-stone-50" : "bg-superficie ring-1 ring-stone-300 active:bg-stone-100"}`}
          >
            Otra
          </button>
        </div>
        {pct === "otra" ? (
          <input
            autoFocus
            inputMode="decimal"
            value={propinaTxt}
            onChange={(e) => setPropinaTxt(e.target.value)}
            placeholder="$0"
            aria-label="Propina en pesos"
            className={`${claseInput} mt-2`}
          />
        ) : (
          pct > 0 && <p className="mt-1 text-sm text-stone-600">Propina: {pesos(propina ?? 0)}</p>
        )}
      </fieldset>

      {metodo === "efectivo" && (
        <div>
          <Campo etiqueta="¿Con cuánto paga?">
            <input inputMode="decimal" value={recibidoTxt} onChange={(e) => setRecibidoTxt(e.target.value)} placeholder={`${pesos(aPagar)} (exacto)`} className={claseInput} />
          </Campo>
          <div className="mt-2 flex flex-wrap gap-2">
            {BILLETES.filter((b) => b > aPagar)
              .slice(0, 3)
              .map((b) => (
                <button key={b} type="button" onClick={() => setRecibidoTxt(aTextoPesos(b))} className="min-h-11 rounded-full px-4 text-sm font-semibold ring-1 ring-stone-300">
                  {pesos(b)}
                </button>
              ))}
          </div>
          {recibido != null && cambio >= 0 && (
            <p className="mt-3 flex items-baseline justify-between rounded-xl bg-stone-100 px-4 py-3">
              <span className="font-semibold">Cambio</span>
              <span className="text-3xl font-bold tabular-nums" aria-label="Cambio">
                {pesos(cambio)}
              </span>
            </p>
          )}
        </div>
      )}

      {(error || problema) && (
        <p role={error ? "alert" : "status"} className={`text-sm font-medium ${error ? "text-red-700" : "text-stone-500"}`}>
          {error ?? problema}
        </p>
      )}
    </Hoja>
  );
}
