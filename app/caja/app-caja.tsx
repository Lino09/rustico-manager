"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AccionCajaEntrada, EstadoCaja } from "@/lib/caja";
import type { Cuenta, CuentaResumen } from "@/lib/cuentas";
import { ETIQUETA_TURNO, NOMBRE_METODO, tituloTurno } from "@/lib/caja-tipos";
import { useEventos } from "@/lib/cliente/use-eventos";
import type { EstadoImpresora } from "@/lib/eventos-tipos";
import { AvisoImpresora } from "../aviso-impresora";
import { Entrada } from "../mesero/entrada";
import { pesos, type Empleado } from "../mesero/almacen";
import { aCentavos, Campo, claseBotonPrincipal, claseBotonSecundario, claseInput, Hoja } from "../admin/ui";
import { DialogoDescuento, ListaDescuentos } from "../mesero/descuento";
import { BotonesTraspaso, DialogoJuntar, DialogoMesa, DialogoPasar, type EnviarTraspaso } from "../mesero/traspaso";
import { nombreCuenta } from "@/lib/formato";
import { Cobrar } from "./cobrar";
import { Corte, ResumenVista } from "./corte";
import { Efectivo } from "./efectivo";
import { AvisosPantalla } from "../avisos";
import { DialogoTurno } from "./turno";

/** Cobrar va en verde, el color de Caja. */
export const claseBotonCobrar = "rounded-xl bg-green-700 px-5 py-3 font-semibold text-white active:bg-green-800 disabled:bg-stone-300";

export const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });

/** Respuesta de una acción: el JSON completo si salió bien, o el error. */
export type Respuesta = { ok: true; j: Record<string, unknown> } | { ok: false; error: string; status: number; j: Record<string, unknown> };
export type HacerCaja = (a: AccionCajaEntrada) => Promise<Respuesta>;

/** Lo pedido en todas las rondas, junto por platillo y sin lo cancelado (igual que el ticket). */
export function lineasDeCuenta(cu: Cuenta) {
  const m = new Map<string, { cantidad: number; nombre: string; detalle: string; importe: number }>();
  for (const c of cu.comandas)
    for (const l of c.lineas) {
      const cantidad = l.cantidad - l.cancelada;
      if (cantidad <= 0) continue;
      const detalle = l.incluido ? "incluido" : l.opciones.map((o) => o.nombre).join(", ");
      const clave = `${l.nombre}|${detalle}|${l.precioUnitarioCentavos}`;
      const x = m.get(clave) ?? { cantidad: 0, nombre: l.nombre, detalle, importe: 0 };
      x.cantidad += cantidad;
      x.importe += cantidad * l.precioUnitarioCentavos;
      m.set(clave, x);
    }
  return [...m.values()];
}


export default function AppCaja() {
  const [estado, setEstado] = useState<EstadoCaja | null>(null);
  /** undefined = revisando; null = hay que entrar con PIN. */
  const [yo, setYo] = useState<Empleado | null | undefined>(undefined);
  const [noPuede, setNoPuede] = useState(false);
  const [errorCarga, setErrorCarga] = useState(false);
  const [pestana, setPestana] = useState<"cuentas" | "cobradas" | "efectivo" | "corte">("cuentas");
  const [detalle, setDetalle] = useState<number | null>(null);
  const [cambiarTurno, setCambiarTurno] = useState(false);
  /** Copia de la cuenta al empezar a cobrar: si se paga completa sale de la lista, pero la hoja sigue. */
  const [cobrando, setCobrando] = useState<Cuenta | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; error: boolean } | null>(null);
  const [impresora, setImpresora] = useState<EstadoImpresora | null>(null);
  const [impresoraCaja, setImpresoraCaja] = useState<EstadoImpresora | null>(null);
  const timerAviso = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Cambia cuando hay que volver a pedir los avisos de /backstage (llegó uno, reconexión). */
  const [recargaAvisos, setRecargaAvisos] = useState(0);

  const avisar = useCallback((texto: string, error = false) => {
    clearTimeout(timerAviso.current);
    setAviso({ texto, error });
    timerAviso.current = setTimeout(() => setAviso(null), error ? 6_000 : 2_500);
  }, []);

  const cargar = useCallback(() => {
    fetch("/api/caja", { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401) return setYo(null);
        if (r.status === 403) return setNoPuede(true);
        if (!r.ok) throw new Error();
        const j: { estado: EstadoCaja; yo: Empleado } = await r.json();
        setEstado(j.estado);
        setYo(j.yo);
        setNoPuede(false);
        setErrorCarga(false);
      })
      .catch(() => setErrorCarga(true));
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Varios cambios seguidos (una ronda con su impresión, un cobro) = una sola recarga.
  const timerRecarga = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timerRecarga.current), []);
  const conectado = useEventos((e) => {
    if (e.tipo === "hola" || e.tipo === "impresora") {
      setImpresora(e.impresora);
      setImpresoraCaja(e.impresoraCaja ?? null);
    }
    if (e.tipo === "hola" || e.tipo === "avisos") setRecargaAvisos((n) => n + 1);
    if (["hola", "turno", "cuenta.actualizada", "comanda.creada", "comanda.actualizada"].includes(e.tipo)) {
      clearTimeout(timerRecarga.current);
      timerRecarga.current = setTimeout(cargar, 250);
    }
  }, !!yo);

  // La lista de cobradas viaja resumida (sin rondas); al abrir una, se pide completa. Se vuelve a
  // pedir con cada cambio de estado mientras está abierta (un pago anulado, un descuento quitado).
  const [cobradaCompleta, setCobradaCompleta] = useState<Cuenta | null>(null);
  useEffect(() => {
    if (detalle == null || !estado || estado.cuentas.some((c) => c.id === detalle)) return;
    let vigente = true;
    fetch(`/api/caja?cuenta=${detalle}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { cuenta: Cuenta } | null) => {
        if (vigente && j) setCobradaCompleta(j.cuenta);
      })
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [detalle, estado]);

  const hacer: HacerCaja = async (accion) => {
    try {
      const r = await fetch("/api/caja", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accion),
        signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        setEstado(j.estado);
        return { ok: true, j };
      }
      if (r.status === 401) setYo(null);
      return { ok: false, error: j.error ?? `Error ${r.status}`, status: r.status, j };
    } catch {
      return { ok: false, error: "Sin conexión con el servidor; no se guardó", status: 0, j: {} };
    }
  };

  /** Para acciones sin pantalla propia: muestra el resultado como aviso. */
  const hacerYAvisar = async (accion: AccionCajaEntrada, exito: string) => {
    const r = await hacer(accion);
    if (r.ok) avisar(exito);
    else avisar(r.error, true);
    return r.ok;
  };

  const salir = async () => {
    await fetch("/api/sesion", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
    setNoPuede(false);
    setEstado(null);
    setYo(null);
  };

  if (errorCarga && !estado) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-stone-600">No se pudo conectar con el servidor.</p>
        <button onClick={() => cargar()} className={claseBotonPrincipal}>
          Reintentar
        </button>
      </main>
    );
  }
  if (noPuede) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-lg font-semibold">Sólo caja o un administrador pueden cobrar.</p>
        <button onClick={() => void salir()} className={claseBotonPrincipal}>
          Entrar con otro usuario
        </button>
      </main>
    );
  }
  if (yo === null) {
    return (
      <Entrada
        roles={["caja", "admin"]}
        sinNadie="No hay nadie de caja dado de alta. Un administrador puede agregarlo en Admin → Empleados."
        onEntrar={() => cargar()}
      />
    );
  }
  if (!estado || !yo) return <p className="p-6 text-stone-500">Cargando…</p>;

  // Al anular un pago, una cuenta cobrada se reabre y pasa a "abiertas": el detalle la sigue por id.
  const cuentaDetalle =
    detalle == null ? null : (estado.cuentas.find((c) => c.id === detalle) ?? (cobradaCompleta?.id === detalle ? cobradaCompleta : null));
  const cuentaCobrando = cobrando ? (estado.cuentas.find((c) => c.id === cobrando.id) ?? null) : null;

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 pb-10">
      <header className="sticky top-0 z-20 -mx-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-b-[3px] border-green-500 bg-stone-50 px-4 py-3 sm:px-6">
        <span className="flex items-center gap-2.5">
          <span className="firma-neon text-4xl leading-none" aria-hidden>
            Rústico
          </span>
          <h1 className="rounded-full bg-green-400 px-2 py-0.5 font-sans text-xs font-bold uppercase tracking-widest text-[#15110f]">Caja</h1>
        </span>
        <span className={`flex items-center gap-1.5 text-sm ${conectado ? "text-green-400" : "text-red-400"}`}>
          <span className={`h-2.5 w-2.5 rounded-full ${conectado ? "bg-green-500" : "animate-pulse bg-red-500"}`} />
          {conectado ? "En vivo" : "Reconectando…"}
        </span>
        {estado.turno && (
          <button
            onClick={() => setCambiarTurno(true)}
            className={`min-h-10 rounded-lg px-2 text-sm underline decoration-dotted underline-offset-4 active:bg-stone-200 ${estado.turno.nombre ? "text-stone-600" : "font-semibold text-amber-700"}`}
            aria-label={estado.turno.nombre ? `Cambiar turno (es el de la ${ETIQUETA_TURNO[estado.turno.nombre].toLowerCase()})` : "Asignar turno: mañana o tarde"}
          >
            {estado.turno.nombre ? `Turno ${ETIQUETA_TURNO[estado.turno.nombre].toLowerCase()}` : "¿Mañana o tarde?"}
            <span className="hidden sm:inline"> · desde {hora(estado.turno.abiertoEn)}</span>
          </button>
        )}
        <span className="ml-auto flex items-center gap-3">
          <span className="text-sm text-stone-800">{yo.nombre}</span>
          <button onClick={() => void salir()} className="min-h-11 rounded-xl px-4 text-sm font-semibold ring-1 ring-stone-300 active:bg-stone-200">
            Salir
          </button>
        </span>
      </header>
      {/* Fuera del encabezado: si algún día vuelve a llevar backdrop-blur, la hoja quedaría acomodada dentro de él. */}
      {cambiarTurno && estado.turno && (
        <DialogoTurno
          actual={estado.turno.nombre}
          titulo={estado.turno.nombre ? "Cambiar el turno" : "¿Qué turno es?"}
          ayuda={`Turno abierto por ${estado.turno.abiertoPor} a las ${hora(estado.turno.abiertoEn)}.`}
          confirmar
          onElegir={async (nombre) => {
            const r = await hacer({ accion: "turno.nombre", nombre });
            if (r.ok) avisar(`Ahora es el turno de la ${ETIQUETA_TURNO[nombre].toLowerCase()}`);
            else avisar(r.error, true);
            return r.ok;
          }}
          onCerrar={() => setCambiarTurno(false)}
        />
      )}

      <AvisosPantalla recarga={recargaAvisos} />

      {impresora && (!impresora.configurada || !impresora.ok) && (
        <div className="mt-3">
          <AvisoImpresora impresora={impresora} />
        </div>
      )}
      {impresoraCaja && !impresoraCaja.ok && (
        <div className="mt-3">
          <AvisoImpresora impresora={impresoraCaja} cual="caja" />
        </div>
      )}

      {aviso && (
        <p
          role={aviso.error ? "alert" : "status"}
          className={`fixed inset-x-4 bottom-6 z-50 mx-auto max-w-md rounded-xl px-4 py-3 text-center font-semibold shadow-lg ${
            aviso.error ? "bg-red-700 text-white" : "bg-stone-900 text-stone-50"
          }`}
        >
          {aviso.texto}
        </p>
      )}

      {!estado.turno ? (
        <SinTurno estado={estado} hacer={hacer} avisar={avisar} />
      ) : (
        <>
          <nav className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1" aria-label="Secciones">
            {(
              [
                ["cuentas", `Cuentas abiertas (${estado.cuentas.length})`],
                ["cobradas", `Cobradas (${estado.cobradas.length})`],
                ["efectivo", "Efectivo"],
                ["corte", "Corte"],
              ] as const
            ).map(([id, nombre]) => (
              <button
                key={id}
                onClick={() => setPestana(id)}
                aria-pressed={pestana === id}
                className={`shrink-0 rounded-full px-4 py-2 font-semibold ${pestana === id ? "bg-stone-900 text-stone-50" : "bg-superficie text-stone-700 ring-1 ring-stone-300"}`}
              >
                {nombre}
              </button>
            ))}
          </nav>

          {pestana === "cuentas" ? (
            estado.cuentas.length === 0 ? (
              <p className="mt-16 text-center text-lg text-stone-500">No hay cuentas abiertas</p>
            ) : (
              <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {estado.cuentas.map((cu) => {
                  const falta = cu.pendienteCentavos;
                  return (
                    <li key={cu.id}>
                      <button
                        onClick={() => setDetalle(cu.id)}
                        aria-label={`Cuenta ${nombreCuenta(cu)}`}
                        className="flex w-full flex-col rounded-2xl bg-superficie p-4 text-left shadow-sm ring-1 ring-stone-200 active:bg-stone-100"
                      >
                        <span className="flex w-full items-center gap-3">
                          <Insignia cuenta={cu} />
                          <span className="min-w-0 flex-1 text-lg font-bold">{nombreCuenta(cu)}</span>
                          <span className="text-xl font-bold tabular-nums">{pesos(falta)}</span>
                        </span>
                        <span className="mt-1 text-sm text-stone-500">
                          {cu.mesero ?? "—"} · desde {hora(cu.abiertaEn)} · {cu.comandas.length} ronda{cu.comandas.length === 1 ? "" : "s"}
                        </span>
                        {cu.pagadoCentavos > 0 && (
                          <span className="mt-1 text-sm font-semibold text-green-700">
                            Pagado {pesos(cu.pagadoCentavos)} de {pesos(cu.aPagarCentavos)}
                          </span>
                        )}
                        {cu.descuentoCentavos > 0 && <span className="mt-1 text-sm font-semibold text-amber-700">Descuento {pesos(cu.descuentoCentavos)}</span>}
                        {falta === 0 && <span className="mt-1 text-sm font-semibold text-amber-700">Nada que cobrar: ciérrala</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          ) : pestana === "cobradas" ? (
            <Cobradas cuentas={estado.cobradas} onAbrir={setDetalle} />
          ) : pestana === "efectivo" ? (
            estado.resumen && <Efectivo resumen={estado.resumen} hacer={hacer} avisar={avisar} />
          ) : (
            estado.resumen && <Corte resumen={estado.resumen} hacer={hacer} avisar={avisar} />
          )}
        </>
      )}

      {cuentaDetalle && !cobrando && (
        <DetalleCuenta
          cuenta={cuentaDetalle}
          todas={estado.cuentas}
          avisar={avisar}
          yo={yo}
          hayTurno={!!estado.turno}
          onCerrar={() => setDetalle(null)}
          onCobrar={() => setCobrando(cuentaDetalle)}
          hacer={hacer}
          hacerYAvisar={hacerYAvisar}
        />
      )}

      {cobrando && (
        <Cobrar
          inicial={cobrando}
          actual={cuentaCobrando}
          hacer={hacer}
          onImprimir={(cuentaId) => void hacerYAvisar({ accion: "cuenta.imprimir", cuentaId }, "Imprimiendo comprobante")}
          onCerrar={() => {
            setCobrando(null);
            if (!cuentaCobrando) setDetalle(null);
          }}
        />
      )}
    </main>
  );
}

// ---------- Sin turno: abrirlo (y ver el último corte) ----------

function SinTurno({ estado, hacer, avisar }: { estado: EstadoCaja; hacer: HacerCaja; avisar: (t: string, e?: boolean) => void }) {
  const [fondo, setFondo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [preguntar, setPreguntar] = useState(false);
  const fondoCentavos = fondo.trim() === "" ? 0 : aCentavos(fondo);
  const ultimo = estado.ultimoCorte;

  return (
    <div className="mt-6 space-y-6">
      <form
        className="mx-auto max-w-md rounded-2xl bg-superficie p-5 shadow-sm ring-1 ring-stone-200"
        onSubmit={async (e) => {
          e.preventDefault();
          if (fondoCentavos == null) return;
          setPreguntar(true);
        }}
      >
        <h2 className="text-xl font-bold">Abrir turno</h2>
        <p className="mt-1 text-sm text-stone-600">Para cobrar hay que abrir el turno. Cuenta el efectivo que hay en el cajón para dar cambio.</p>
        <div className="mt-4">
          <Campo etiqueta="Fondo de caja (efectivo inicial)">
            <input inputMode="decimal" value={fondo} onChange={(e) => setFondo(e.target.value)} placeholder="$0" className={claseInput} />
          </Campo>
          {fondoCentavos == null && <p className="mt-1 text-sm text-red-700">Escribe una cantidad válida, por ejemplo 500</p>}
        </div>
        <button disabled={enviando || fondoCentavos == null} className={`${claseBotonPrincipal} mt-4 w-full`}>
          Abrir turno con {pesos(fondoCentavos ?? 0)}
        </button>
      </form>
      {preguntar && fondoCentavos != null && (
        <DialogoTurno
          actual={null}
          titulo="¿Qué turno es?"
          ayuda={`Se abre con ${pesos(fondoCentavos)} de fondo. Así saldrá en el corte y en los reportes.`}
          confirmar={false}
          onElegir={async (nombre) => {
            setEnviando(true);
            const r = await hacer({ accion: "turno.abrir", fondoCentavos, nombre });
            setEnviando(false);
            if (r.ok) avisar(`Turno de la ${ETIQUETA_TURNO[nombre].toLowerCase()} abierto`);
            else avisar(r.error, true);
            return r.ok;
          }}
          onCerrar={() => setPreguntar(false)}
        />
      )}

      {estado.cuentas.length > 0 && (
        <p className="mx-auto max-w-md rounded-xl bg-amber-100 px-4 py-3 text-sm text-amber-900">
          Hay {estado.cuentas.length} cuenta{estado.cuentas.length === 1 ? "" : "s"} abierta{estado.cuentas.length === 1 ? "" : "s"} esperando cobro.
        </p>
      )}

      {ultimo && (
        <section className="scroll-mt-24 rounded-2xl bg-superficie p-5 shadow-sm ring-1 ring-stone-200" aria-label="Último corte">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="flex-1 text-lg font-bold">
              Último corte · {tituloTurno(ultimo.turno)}
              {ultimo.turno.cerradoEn && <span className="block text-sm font-normal text-stone-500">Cerró {ultimo.turno.cerradoPor} a las {hora(ultimo.turno.cerradoEn)}</span>}
            </h2>
            <button
              onClick={async () => {
                const r = await hacer({ accion: "corte.reimprimir", turnoId: ultimo.turno.id });
                if (r.ok) avisar("Reimprimiendo el corte");
                else avisar(r.error, true);
              }}
              className={claseBotonSecundario}
            >
              Reimprimir corte
            </button>
            <a href={`/api/caja/cierre?turno=${ultimo.turno.id}`} download className={claseBotonPrincipal}>
              Descargar reporte (PDF)
            </a>
          </div>
          <ResumenVista r={ultimo} />
        </section>
      )}
    </div>
  );
}

// ---------- Cuentas ya cobradas en este turno ----------

function Cobradas({ cuentas, onAbrir }: { cuentas: CuentaResumen[]; onAbrir: (id: number) => void }) {
  if (cuentas.length === 0) return <p className="mt-16 text-center text-lg text-stone-500">Todavía no se cobra ninguna cuenta en este turno</p>;
  return (
    <ul className="mt-4 divide-y divide-stone-100 rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
      {cuentas.map((cu) => {
        const propina = cu.pagos.reduce((s, p) => s + p.propinaCentavos, 0);
        const metodos = [...new Set(cu.pagos.map((p) => NOMBRE_METODO[p.metodo]))].join(" + ") || "Sin pago (cortesía)";
        return (
          <li key={cu.id}>
            <button onClick={() => onAbrir(cu.id)} aria-label={`Cuenta cobrada ${nombreCuenta(cu)}`} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-stone-50">
              <span className="w-12 shrink-0 text-sm tabular-nums text-stone-500">{cu.cerradaEn ? hora(cu.cerradaEn) : ""}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{nombreCuenta(cu)}</span>
                <span className="block text-sm text-stone-500">
                  {metodos}
                  {propina > 0 && ` · propina ${pesos(propina)}`}
                  {cu.descuentoCentavos > 0 && ` · descuento ${pesos(cu.descuentoCentavos)}`}
                </span>
              </span>
              <span className="font-bold tabular-nums">{pesos(cu.pagadoCentavos)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ---------- Detalle de una cuenta ----------

function DetalleCuenta({
  cuenta: cu,
  todas,
  avisar,
  yo,
  hayTurno,
  onCerrar,
  onCobrar,
  hacer,
  hacerYAvisar,
}: {
  cuenta: Cuenta;
  /** Cuentas abiertas: a dónde pasar platillos o cuál juntar. */
  todas: Cuenta[];
  avisar: (texto: string, error?: boolean) => void;
  yo: Empleado;
  hayTurno: boolean;
  onCerrar: () => void;
  onCobrar: () => void;
  hacer: HacerCaja;
  hacerYAvisar: (a: AccionCajaEntrada, exito: string) => Promise<boolean>;
}) {
  const [anulando, setAnulando] = useState<{ pagoId: number; motivo: string; error?: string } | null>(null);
  const [descontando, setDescontando] = useState(false);
  const [moviendo, setMoviendo] = useState<"pasar" | "mesa" | "juntar" | null>(null);
  const enviarTraspaso: EnviarTraspaso = async (cuerpo) => {
    const r = await hacer(cuerpo as AccionCajaEntrada);
    return r.ok ? null : { error: r.error };
  };
  const falta = cu.pendienteCentavos;
  const lineas = lineasDeCuenta(cu);
  const cobrada = cu.estado === "cerrada";

  if (moviendo) {
    const props = { cuenta: cu, todas, enviar: enviarTraspaso, onCerrar: () => setMoviendo(null), onHecho: (texto: string) => {
        setMoviendo(null);
        avisar(texto);
      },
    };
    if (moviendo === "pasar") return <DialogoPasar {...props} />;
    if (moviendo === "mesa") return <DialogoMesa {...props} />;
    return <DialogoJuntar {...props} />;
  }

  if (descontando) {
    return (
      <DialogoDescuento
        cuenta={cu}
        yo={yo}
        enviar={async (cuerpo) => {
          const r = await hacer(cuerpo as AccionCajaEntrada);
          return r.ok ? null : { error: r.error };
        }}
        onCerrar={() => setDescontando(false)}
        onHecho={() => setDescontando(false)}
      />
    );
  }

  return (
    <Hoja
      titulo={`Cuenta ${nombreCuenta(cu)}`}
      onCerrar={onCerrar}
      pie={
        <>
          <button
            onClick={() => void hacerYAvisar({ accion: "cuenta.imprimir", cuentaId: cu.id }, "Imprimiendo la cuenta")}
            disabled={cu.totalCentavos === 0}
            className={claseBotonSecundario}
          >
            {cobrada ? "Reimprimir comprobante" : "Imprimir cuenta"}
          </button>
          {cobrada ? null : falta > 0 ? (
            <button onClick={onCobrar} disabled={!hayTurno} className={`${claseBotonCobrar} flex-1`}>
              Cobrar {pesos(falta)}
            </button>
          ) : (
            <button
              onClick={async () => {
                if (await hacerYAvisar({ accion: "cuenta.cerrar", cuentaId: cu.id }, "Cuenta cerrada")) onCerrar();
              }}
              className={`${claseBotonPrincipal} flex-1`}
            >
              Cerrar cuenta
            </button>
          )}
        </>
      }
    >
      <p className="text-sm text-stone-500">
        {cu.mesero ?? "—"} · abierta {hora(cu.abiertaEn)} · cuenta #{cu.id}
      </p>
      <div className="flex items-center gap-2 text-sm">
        <span className="flex-1 text-stone-700">
          Personas: <strong className="text-base">{cu.personas ?? "—"}</strong>
        </span>
        <button
          onClick={() => cu.personas && void hacerYAvisar({ accion: "cuenta.personas", cuentaId: cu.id, personas: cu.personas > 1 ? cu.personas - 1 : null }, "Personas corregidas")}
          disabled={!cu.personas}
          className="h-10 w-10 rounded-lg bg-stone-100 text-xl disabled:opacity-40"
          aria-label="Una persona menos"
        >
          −
        </button>
        <button
          onClick={() => void hacerYAvisar({ accion: "cuenta.personas", cuentaId: cu.id, personas: Math.min(99, (cu.personas ?? 0) + 1) }, "Personas corregidas")}
          className="h-10 w-10 rounded-lg bg-stone-100 text-xl"
          aria-label="Una persona más"
        >
          +
        </button>
      </div>
      {cobrada && (
        <p className="rounded-xl bg-green-100 px-3 py-2 text-sm font-semibold text-green-900">
          Cobrada{cu.cerradaEn ? ` a las ${hora(cu.cerradaEn)}` : ""}. Si se cobró mal, anula el pago: la cuenta se reabre para cobrarla bien.
        </p>
      )}
      <ul className="divide-y divide-stone-100">
        {lineas.map((l) => (
          <li key={`${l.nombre}|${l.detalle}|${l.importe}`} className="flex items-start gap-3 py-2">
            <span className="w-8 shrink-0 text-right font-semibold">{l.cantidad}</span>
            <span className="flex-1">
              {l.nombre}
              {l.detalle && <span className="block text-sm text-stone-500">{l.detalle}</span>}
            </span>
            <span className="font-medium tabular-nums">{pesos(l.importe)}</span>
          </li>
        ))}
        {lineas.length === 0 && <li className="py-2 text-stone-500">Todo se canceló.</li>}
      </ul>
      {cu.descuentos.length > 0 && (
        <>
          <div className="flex items-baseline justify-between border-t border-stone-200 pt-3">
            <span>Subtotal</span>
            <span className="tabular-nums">{pesos(cu.totalCentavos)}</span>
          </div>
          <ListaDescuentos
            descuentos={cu.descuentos}
            onQuitar={cobrada ? undefined : (d) => void hacerYAvisar({ accion: "descuento.quitar", descuentoId: d.id }, `Se quitó: ${d.descripcion}`)}
          />
        </>
      )}
      <div className="flex items-baseline justify-between border-t border-stone-200 pt-3 text-xl font-bold">
        <span>Total</span>
        <span className="tabular-nums">{pesos(cu.aPagarCentavos)}</span>
      </div>
      {!cobrada && falta > 0 && (
        <button onClick={() => setDescontando(true)} className="w-full rounded-xl py-2 text-sm font-semibold text-stone-700 ring-1 ring-stone-200 active:bg-stone-100">
          Descuento o cortesía
        </button>
      )}
      {!cobrada && <BotonesTraspaso onPasar={() => setMoviendo("pasar")} onMesa={() => setMoviendo("mesa")} onJuntar={() => setMoviendo("juntar")} />}

      {cu.pagos.length > 0 && (
        <section aria-label="Pagos">
          <h3 className="mb-1 font-semibold text-stone-700">Pagos</h3>
          <ul className="space-y-2">
            {cu.pagos.map((p) => (
              <li key={p.id} className="rounded-xl bg-green-50 px-3 py-2">
                <div className="flex items-baseline gap-2">
                  <span className="flex-1 font-semibold text-green-900">
                    {NOMBRE_METODO[p.metodo]} {pesos(p.montoCentavos)}
                    {p.propinaCentavos > 0 && <span className="font-normal"> + propina {pesos(p.propinaCentavos)}</span>}
                  </span>
                  <span className="text-xs text-stone-500">
                    {hora(p.creadoEn)} · {p.empleado}
                  </span>
                </div>
                {anulando?.pagoId === p.id ? (
                  <form
                    className="mt-2 space-y-2"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const r = await hacer({ accion: "pago.anular", pagoId: p.id, motivo: anulando.motivo });
                      if (r.ok) setAnulando(null);
                      else setAnulando({ ...anulando, error: r.error });
                    }}
                  >
                    <input
                      autoFocus
                      value={anulando.motivo}
                      onChange={(e) => setAnulando({ ...anulando, motivo: e.target.value, error: undefined })}
                      placeholder="¿Por qué se anula? (se cobró mal, otro método…)"
                      aria-label="Motivo de la anulación"
                      className={claseInput}
                    />
                    {anulando.error && (
                      <p role="alert" className="text-sm font-medium text-red-700">
                        {anulando.error}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setAnulando(null)} className={claseBotonSecundario}>
                        No
                      </button>
                      <button disabled={anulando.motivo.trim().length < 3} className="rounded-xl bg-red-700 px-4 py-3 font-semibold text-white disabled:bg-stone-300">
                        Anular pago
                      </button>
                    </div>
                  </form>
                ) : (
                  <button onClick={() => setAnulando({ pagoId: p.id, motivo: "" })} className="mt-1 text-sm font-semibold text-red-700">
                    Anular…
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 flex justify-between text-lg font-bold">
            <span>Falta</span>
            <span className="tabular-nums">{pesos(falta)}</span>
          </p>
        </section>
      )}
      {!hayTurno && <p className="rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-900">Abre el turno para poder cobrar.</p>}
    </Hoja>
  );
}


// ---------- Insignia de la cuenta: número de mesa en turquesa, bolsa rosa para llevar ----------

function Insignia({ cuenta }: { cuenta: Cuenta }) {
  const llevar = cuenta.mesa.trim().toLowerCase() === "para llevar";
  if (llevar)
    return (
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#3d1a2e] text-pink-300" aria-hidden>
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
          <path d="M3 6h18" />
          <path d="M16 10a4 4 0 0 1-8 0" />
        </svg>
      </span>
    );
  // "Mesa 4" → "4"; "Barra" → "B".
  const numero = cuenta.mesa.match(/\d+/)?.[0] ?? cuenta.mesa.trim().charAt(0).toUpperCase();
  return (
    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#10221f] font-titulo text-lg font-extrabold text-teal-300" aria-hidden>
      {numero}
    </span>
  );
}
