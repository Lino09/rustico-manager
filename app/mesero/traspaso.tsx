"use client";

import { useEffect, useState } from "react";
import type { Cuenta } from "@/lib/cuentas";
import { nuevoUuid, pesos, type Mesa } from "./almacen";
import { useEscape } from "@/lib/use-escape";

/** Manda la acción (cada pantalla a su API). null si salió bien. */
export type EnviarTraspaso = (cuerpo: Record<string, unknown>) => Promise<{ error: string } | null>;

export const nombreCuenta = (cu: Cuenta) => (cu.nombre ? `${cu.mesa} · ${cu.nombre}` : cu.mesa);

function Dialogo({ titulo, subtitulo, onCerrar, children }: { titulo: string; subtitulo: string; onCerrar: () => void; children: React.ReactNode }) {
  useEscape(onCerrar);
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 sm:items-center sm:justify-center" onClick={onCerrar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full space-y-4 overflow-y-auto rounded-t-3xl bg-superficie p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:max-w-lg sm:rounded-3xl"
      >
        <div>
          <h2 className="text-xl font-bold">{titulo}</h2>
          <p className="text-sm text-stone-500">{subtitulo}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

function Pie({ onCerrar, texto, listo, enviando, onEnviar, error }: { onCerrar: () => void; texto: string; listo: boolean; enviando: boolean; onEnviar: () => void; error: string | null }) {
  return (
    <>
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={onCerrar} className="flex-1 rounded-xl py-4 font-semibold ring-1 ring-stone-300">
          Cancelar
        </button>
        <button type="button" onClick={onEnviar} disabled={!listo || enviando} className="flex-1 rounded-xl bg-stone-900 py-4 font-semibold text-stone-50 disabled:bg-stone-300">
          {enviando ? "Un momento…" : texto}
        </button>
      </div>
    </>
  );
}

const claseOpcion = (activo: boolean) =>
  `flex w-full items-baseline gap-2 rounded-xl px-3 py-2.5 text-left ring-1 ${activo ? "bg-stone-900 text-stone-50 ring-stone-900" : "bg-superficie ring-stone-200 active:bg-stone-50"}`;

/** Un envío: mismo id en cada reintento (el servidor no lo hace dos veces). */
function useEnvio(enviar: EnviarTraspaso, onHecho: (texto: string) => void) {
  const [envioId] = useState(nuevoUuid);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mandar = async (cuerpo: Record<string, unknown>, texto: string) => {
    if (enviando) return;
    setEnviando(true);
    setError(null);
    const e = await enviar({ envioId, ...cuerpo });
    setEnviando(false);
    if (e) setError(e.error);
    else onHecho(texto);
  };
  return { enviando, error, mandar };
}

// ---------- Pasar platillos ----------

export function DialogoPasar({
  cuenta: cu,
  todas,
  enviar,
  onCerrar,
  onHecho,
}: {
  cuenta: Cuenta;
  /** Todas las cuentas abiertas (destinos posibles). */
  todas: Cuenta[];
  enviar: EnviarTraspaso;
  onCerrar: () => void;
  onHecho: (texto: string) => void;
}) {
  const [piezas, setPiezas] = useState<Record<number, number>>({});
  const [destino, setDestino] = useState<number | "nueva" | null>(null);
  const [nombre, setNombre] = useState("");
  const { enviando, error, mandar } = useEnvio(enviar, onHecho);

  const conCortesia = new Set(cu.descuentos.filter((d) => d.tipo === "cortesia").map((d) => d.lineaId));
  const lineas = cu.comandas
    .filter((c) => c.estado !== "cancelada")
    .flatMap((c) => c.lineas.map((l) => ({ ...l, ronda: c.ronda, quedan: l.cantidad - l.cancelada })))
    .filter((l) => l.quedan > 0);
  // Primero las de la misma mesa, luego las demás.
  const otras = todas.filter((c) => c.id !== cu.id).sort((a, b) => Number(b.mesaId === cu.mesaId) - Number(a.mesaId === cu.mesaId));

  const elegidas = lineas.filter((l) => (piezas[l.id] ?? 0) > 0);
  const cuantas = elegidas.reduce((s, l) => s + piezas[l.id], 0);
  const importe = elegidas.reduce((s, l) => s + piezas[l.id] * l.precioUnitarioCentavos, 0);
  const destinoTexto = destino === "nueva" ? (nombre.trim() ? `${cu.mesa} · ${nombre.trim()}` : "una cuenta aparte nueva") : (otras.find((c) => c.id === destino) && nombreCuenta(otras.find((c) => c.id === destino)!));
  const listo = cuantas > 0 && (destino === "nueva" ? nombre.trim().length > 0 : destino != null);
  const poner = (id: number, n: number) => setPiezas((p) => ({ ...p, [id]: n }));

  return (
    <Dialogo titulo="Pasar platillos" subtitulo={`De ${nombreCuenta(cu)} a otra cuenta`} onCerrar={onCerrar}>
      <div>
        <p className="mb-1 font-semibold">¿Qué se pasa?</p>
        <ul className="space-y-1" aria-label="Platillos">
          {lineas.map((l) => {
            const k = piezas[l.id] ?? 0;
            const bloqueada = conCortesia.has(l.id);
            return (
              <li key={l.id} className={`flex items-center gap-2 rounded-xl px-3 py-2 ring-1 ${k ? "bg-orange-50 ring-orange-300" : "ring-stone-200"}`}>
                <button type="button" disabled={bloqueada} onClick={() => poner(l.id, k ? 0 : l.quedan)} className="min-w-0 flex-1 text-left disabled:opacity-50">
                  <span className="font-medium">
                    {l.quedan} × {l.nombre}
                  </span>
                  {l.opciones.length > 0 && <span className="block text-sm text-stone-600">{l.opciones.map((o) => o.nombre).join(" · ")}</span>}
                  <span className="block text-xs text-stone-500">
                    Ronda {l.ronda} · {pesos(l.precioUnitarioCentavos)} c/u{bloqueada ? " · tiene cortesía (se quita en caja)" : ""}
                  </span>
                </button>
                {!bloqueada && (
                  <span className="flex shrink-0 items-center gap-1">
                    <button type="button" onClick={() => poner(l.id, Math.max(0, k - 1))} className="h-10 w-10 rounded-lg bg-stone-100 text-xl" aria-label={`Menos ${l.nombre}`}>
                      −
                    </button>
                    <span className="w-8 text-center text-lg font-bold" aria-label={`A pasar de ${l.nombre}`}>
                      {k}
                    </span>
                    <button type="button" onClick={() => poner(l.id, Math.min(l.quedan, k + 1))} className="h-10 w-10 rounded-lg bg-stone-100 text-xl" aria-label={`Más ${l.nombre}`}>
                      +
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div>
        <p className="mb-1 font-semibold">¿A qué cuenta?</p>
        <ul className="space-y-1" aria-label="Cuenta destino">
          <li>
            <button type="button" onClick={() => setDestino("nueva")} aria-pressed={destino === "nueva"} className={claseOpcion(destino === "nueva")}>
              <span className="flex-1 font-semibold">+ Cuenta aparte nueva en {cu.mesa}</span>
            </button>
          </li>
          {otras.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setDestino(c.id)} aria-pressed={destino === c.id} className={claseOpcion(destino === c.id)}>
                <span className="flex-1">{nombreCuenta(c)}</span>
                <span className="text-sm tabular-nums opacity-75">{pesos(c.aPagarCentavos)}</span>
              </button>
            </li>
          ))}
        </ul>
        {destino === "nueva" && (
          <input
            autoFocus
            value={nombre}
            maxLength={40}
            onChange={(e) => setNombre(e.target.value)}
            placeholder="¿A nombre de quién? (Juan, señora de rojo…)"
            aria-label="Nombre de la cuenta nueva"
            className="mt-2 w-full rounded-xl border border-stone-300 px-3 py-3 text-base focus:border-orange-500 focus:outline-none"
          />
        )}
      </div>

      {cuantas > 0 && destinoTexto && (
        <p role="status" className="rounded-xl bg-orange-50 px-4 py-3">
          Pasas <strong>{cuantas}</strong> platillo{cuantas === 1 ? "" : "s"} ({pesos(importe)}) a <strong>{destinoTexto}</strong>.
        </p>
      )}

      <Pie
        onCerrar={onCerrar}
        texto="Pasar"
        listo={listo}
        enviando={enviando}
        error={error}
        onEnviar={() =>
          void mandar(
            {
              accion: "traspaso.platillos",
              cuentaId: cu.id,
              destino: destino === "nueva" ? { tipo: "nueva", nombre: nombre.trim() } : { tipo: "existente", id: destino },
              items: elegidas.map((l) => ({ lineaId: l.id, cantidad: piezas[l.id] })),
            },
            `Se pasaron ${cuantas} platillo${cuantas === 1 ? "" : "s"} a ${destinoTexto}`,
          )
        }
      />
    </Dialogo>
  );
}

// ---------- Cambiar de mesa ----------

export function DialogoMesa({
  cuenta: cu,
  todas,
  mesas: mesasDadas,
  enviar,
  onCerrar,
  onHecho,
}: {
  cuenta: Cuenta;
  todas: Cuenta[];
  /** Si no se dan, se piden al servidor. */
  mesas?: Mesa[];
  enviar: EnviarTraspaso;
  onCerrar: () => void;
  onHecho: (texto: string) => void;
}) {
  const [cargadas, setCargadas] = useState<Mesa[] | null>(null);
  const [mesaId, setMesaId] = useState<number | null>(null);
  const { enviando, error, mandar } = useEnvio(enviar, onHecho);

  useEffect(() => {
    if (mesasDadas) return;
    let vivo = true;
    fetch("/api/mesas", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { mesas: Mesa[] }) => vivo && setCargadas(j.mesas))
      .catch(() => vivo && setCargadas([]));
    return () => {
      vivo = false;
    };
  }, [mesasDadas]);

  const mesas = (mesasDadas ?? cargadas ?? []).filter((m) => m.id !== cu.mesaId);
  const ahi = todas.filter((c) => c.mesaId === mesaId && c.id !== cu.id);
  const mesa = mesas.find((m) => m.id === mesaId);

  return (
    <Dialogo titulo="Cambiar de mesa" subtitulo={`${nombreCuenta(cu)} se va completa a otra mesa`} onCerrar={onCerrar}>
      {!mesasDadas && cargadas === null ? (
        <p className="text-stone-500">Cargando mesas…</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Mesa nueva">
          {mesas.map((m) => {
            const ocupada = todas.some((c) => c.mesaId === m.id);
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => setMesaId(m.id)}
                  aria-pressed={mesaId === m.id}
                  className={`w-full rounded-xl px-3 py-3 text-left ring-1 ${mesaId === m.id ? "bg-stone-900 text-stone-50 ring-stone-900" : ocupada ? "bg-orange-50 ring-orange-200" : "bg-superficie ring-stone-200"}`}
                >
                  <span className="block font-semibold">{m.nombre}</span>
                  <span className="block text-xs opacity-75">{ocupada ? "ocupada" : "libre"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {mesa && ahi.length > 0 && (
        <div className="space-y-2 rounded-xl bg-orange-50 p-3 text-sm">
          <p>
            {mesa.nombre} ya tiene cuenta. Esta llega aparte{cu.nombre ? "" : ` como «${cu.mesa}»`}, o júntala con la que ya está:
          </p>
          {ahi.map((c) => (
            <button
              key={c.id}
              type="button"
              disabled={enviando}
              onClick={() => void mandar({ accion: "traspaso.juntar", cuentaId: c.id, otraId: cu.id }, `${nombreCuenta(cu)} se juntó con ${nombreCuenta(c)}`)}
              className="w-full rounded-xl bg-superficie px-3 py-2 text-left font-semibold ring-1 ring-orange-300 active:bg-orange-100"
            >
              Juntar con {nombreCuenta(c)} ({pesos(c.aPagarCentavos)})
            </button>
          ))}
        </div>
      )}

      <Pie
        onCerrar={onCerrar}
        texto={mesa ? (ahi.length ? `Llevar aparte a ${mesa.nombre}` : `Pasar a ${mesa.nombre}`) : "Elige la mesa"}
        listo={!!mesa}
        enviando={enviando}
        error={error}
        onEnviar={() => mesa && void mandar({ accion: "traspaso.mesa", cuentaId: cu.id, mesaId: mesa.id }, `${nombreCuenta(cu)} ahora está en ${mesa.nombre}`)}
      />
    </Dialogo>
  );
}

// ---------- Juntar cuentas ----------

export function DialogoJuntar({
  cuenta: cu,
  todas,
  enviar,
  onCerrar,
  onHecho,
}: {
  cuenta: Cuenta;
  todas: Cuenta[];
  enviar: EnviarTraspaso;
  onCerrar: () => void;
  onHecho: (texto: string) => void;
}) {
  const [otraId, setOtraId] = useState<number | null>(null);
  const { enviando, error, mandar } = useEnvio(enviar, onHecho);
  const otras = todas.filter((c) => c.id !== cu.id).sort((a, b) => Number(b.mesaId === cu.mesaId) - Number(a.mesaId === cu.mesaId));
  const otra = otras.find((c) => c.id === otraId);
  const libera = otra && !todas.some((c) => c.id !== otra.id && c.mesaId === otra.mesaId) && otra.mesaId !== cu.mesaId;

  return (
    <Dialogo titulo="Juntar cuentas" subtitulo={`Traer otra cuenta a ${nombreCuenta(cu)}`} onCerrar={onCerrar}>
      {otras.length === 0 ? (
        <p className="text-stone-500">No hay otras cuentas abiertas.</p>
      ) : (
        <ul className="space-y-1" aria-label="Cuenta a juntar">
          {otras.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setOtraId(c.id)} aria-pressed={otraId === c.id} className={claseOpcion(otraId === c.id)}>
                <span className="flex-1">
                  {nombreCuenta(c)}
                  <span className="block text-xs opacity-75">
                    {c.mesero ?? "—"} · {c.comandas.length} ronda{c.comandas.length === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="text-sm tabular-nums opacity-75">{pesos(c.aPagarCentavos)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {otra && (
        <p role="status" className="rounded-xl bg-orange-50 px-4 py-3">
          Todo lo de <strong>{nombreCuenta(otra)}</strong> (rondas, pagos y descuentos) pasa a esta cuenta.{libera ? ` ${otra.mesa} queda libre.` : ""}
        </p>
      )}
      <Pie
        onCerrar={onCerrar}
        texto="Juntar"
        listo={!!otra}
        enviando={enviando}
        error={error}
        onEnviar={() => otra && void mandar({ accion: "traspaso.juntar", cuentaId: cu.id, otraId: otra.id }, `${nombreCuenta(otra)} se juntó a esta cuenta`)}
      />
    </Dialogo>
  );
}

/** Los tres botones de mover, debajo de una cuenta. */
export function BotonesTraspaso({ onPasar, onMesa, onJuntar }: { onPasar: () => void; onMesa: () => void; onJuntar: () => void }) {
  const clase = "min-h-11 flex-1 rounded-xl px-2 py-2 text-sm font-semibold text-stone-700 ring-1 ring-stone-300 active:bg-stone-100";
  return (
    <div className="mt-2 flex gap-2">
      <button type="button" onClick={onPasar} className={clase}>
        Pasar platillos
      </button>
      <button type="button" onClick={onMesa} className={clase}>
        Cambiar de mesa
      </button>
      <button type="button" onClick={onJuntar} className={clase}>
        Juntar cuentas
      </button>
    </div>
  );
}
