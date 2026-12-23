"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  almacen,
  nuevoUuid,
  pesos,
  type Catalogo,
  type DestinoCuenta,
  type Empleado,
  type EnvioPendiente,
  type LineaPedido,
  type Mesa,
  type Pedido,
  type Producto,
} from "./almacen";
import { Entrada } from "./entrada";
import { HojaOpciones } from "./hoja-opciones";
import { DialogoIncluye, type Incluido } from "./incluye";
import { esMesaParaLlevar, VistaMesa } from "./cuenta";
import type { Cuenta } from "@/lib/cuentas";
import { etiquetasDe, faltaPara, indexar, nombreCon, precioUnitario, productosParaMostrar } from "./menu";
import { useConexion } from "./conexion";
import { AvisosPantalla } from "../avisos";
import { useEventos } from "@/lib/cliente/use-eventos";
import { useEscape } from "@/lib/use-escape";
import type { EstadoImpresora, Impresion } from "@/lib/eventos-tipos";

type EstadoEnvio = "enviando" | "sin-confirmar";
type Confirmada = {
  comandaId: number;
  mesa: string;
  cuenta: string | null;
  ronda: number;
  totalCentavos: number;
  duplicada: boolean;
  impresion: Impresion | null;
};

const TIMEOUT_ENVIO_MS = 10_000;

export default function AppMesero() {
  const conectado = useConexion();

  // ---------- Catálogo (mesas y menú), con copia local para cuando no hay red ----------
  const [catalogo, setCatalogo] = useState(() => almacen.catalogo());
  const [errorCatalogo, setErrorCatalogo] = useState(false);
  /** Antes de enviar: confirmar lo que incluyen los platillos (fruta y café con el almuerzo). */
  const [preguntarIncluye, setPreguntarIncluye] = useState<Incluido[] | null>(null);

  const cargarCatalogo = useCallback(() => {
    Promise.all([
      fetch("/api/mesas", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())),
      fetch("/api/menu", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())),
    ])
      .then(([m, menu]: [{ mesas: Mesa[] }, Omit<Catalogo, "mesas">]) => {
        const c: Catalogo = { mesas: m.mesas, ...menu };
        almacen.guardarCatalogo(c);
        setCatalogo(c);
        setErrorCatalogo(false);
      })
      .catch(() => setErrorCatalogo(true));
  }, []);

  useEffect(() => {
    if (conectado) cargarCatalogo();
  }, [conectado, cargarCatalogo]);

  const indice = useMemo(() => indexar(catalogo?.productos ?? [], catalogo?.grupos ?? []), [catalogo]);
  const productoPorId = indice.producto;
  const mesaPorId = useMemo(() => new Map((catalogo?.mesas ?? []).map((m) => [m.id, m])), [catalogo]);

  // ---------- Sesión: undefined = aún no se sabe; null = hay que entrar con PIN ----------
  const [empleado, setEmpleado] = useState<Empleado | null | undefined>(() => almacen.empleado() ?? undefined);
  const cambiarEmpleado = useCallback((e: Empleado | null) => {
    almacen.guardarEmpleado(e);
    setEmpleado(e);
  }, []);

  useEffect(() => {
    if (!conectado) return;
    fetch("/api/sesion", { cache: "no-store" })
      .then((r) => {
        if (r.status === 401) cambiarEmpleado(null);
        else if (r.ok) return r.json().then((j: { empleado: Empleado }) => cambiarEmpleado(j.empleado));
      })
      .catch(() => {}); // sin red: se queda con lo que sabía
  }, [conectado, cambiarEmpleado]);

  const salir = () => {
    fetch("/api/sesion", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
    cambiarEmpleado(null);
  };

  // ---------- Pedido en armado (se guarda en el teléfono a cada cambio) ----------
  const [pedido, setPedido] = useState<Pedido>(() => almacen.pedido());
  useEffect(() => almacen.guardarPedido(pedido), [pedido]);

  const elegirMesa = (mesaId: number | null, cuenta?: DestinoCuenta) => setPedido((p) => ({ ...p, mesaId, cuenta }));

  // Mismo platillo, mismas opciones y sin nota: se suma a la línea que ya existe.
  const agregar = ({ id: productoId, nombre }: Producto, opciones: number[] = []) =>
    setPedido((p) => {
      const misma = opciones.join(",");
      const i = p.lineas.findIndex(
        (l) => l.productoId === productoId && l.notas.trim() === "" && l.opciones.join(",") === misma,
      );
      if (i >= 0) {
        const lineas = [...p.lineas];
        lineas[i] = { ...lineas[i], cantidad: lineas[i].cantidad + 1 };
        return { ...p, lineas };
      }
      const etiquetas = etiquetasDe(opciones, indice);
      return {
        ...p,
        lineas: [...p.lineas, { clave: nuevoUuid(), productoId, nombre, cantidad: 1, notas: "", opciones, etiquetas }],
      };
    });

  // Hoja de opciones: para agregar un platillo nuevo o cambiar las de una línea.
  const [hoja, setHoja] = useState<{ producto: Producto; clave?: string; inicial?: number[] } | null>(null);
  // El pedido se revisa en una hoja aparte: con el menú completo quedaría muy abajo.
  const [verPedido, setVerPedido] = useState(false);
  useEscape(() => setVerPedido(false), verPedido && !hoja);
  const tocarProducto = (p: Producto) => {
    if (p.agotado) return;
    if (p.grupos.length) setHoja({ producto: p });
    else agregar(p);
  };

  // ---------- Buscador y categorías ----------
  const [busqueda, setBusqueda] = useState("");
  const [categoriaId, setCategoriaId] = useState<number | null>(null);
  const productosVisibles = useMemo(
    () => productosParaMostrar(catalogo?.productos ?? [], busqueda, categoriaId),
    [catalogo, busqueda, categoriaId],
  );

  const cambiarLinea = (clave: string, cambio: (l: LineaPedido) => LineaPedido | null) =>
    setPedido((p) => ({
      ...p,
      lineas: p.lineas.flatMap((l) => {
        if (l.clave !== clave) return [l];
        const nueva = cambio(l);
        return nueva && nueva.cantidad > 0 ? [nueva] : [];
      }),
    }));

  /** Saca una pieza a su propia línea, para ponerle una nota distinta ("una sin queso"). */
  const separar = (clave: string) =>
    setPedido((p) => {
      const i = p.lineas.findIndex((l) => l.clave === clave);
      if (i < 0 || p.lineas[i].cantidad < 2) return p;
      const lineas = [...p.lineas];
      lineas[i] = { ...lineas[i], cantidad: lineas[i].cantidad - 1 };
      lineas.splice(i + 1, 0, { ...lineas[i], clave: nuevoUuid(), cantidad: 1, notas: "" });
      return { ...p, lineas };
    });

  // Una línea cuyo platillo ya no está en el menú (desactivado o agotado) no se puede enviar.
  const yaNoHay = (l: LineaPedido) => !productoPorId.has(l.productoId) || !!productoPorId.get(l.productoId)?.agotado;
  // Ni una con opciones incompletas o que ya no existen.
  const faltaEn = (l: LineaPedido) => {
    const p = productoPorId.get(l.productoId);
    return p ? faltaPara(p, l.opciones, indice) : null;
  };
  const conProblema = (l: LineaPedido) => yaNoHay(l) || faltaEn(l) !== null;
  const nombreDe = (productoId: number, guardado?: string, opciones: number[] = []) => {
    const p = productoPorId.get(productoId);
    return p ? nombreCon(p, opciones, indice) : (guardado ?? `Producto #${productoId}`);
  };
  const hayNoDisponibles = pedido.lineas.some(yaNoHay);
  const hayProblemas = pedido.lineas.some(conProblema);

  const piezas = pedido.lineas.reduce((s, l) => s + l.cantidad, 0);
  const totalEstimado = pedido.lineas.reduce((s, l) => {
    const p = productoPorId.get(l.productoId);
    return s + (p ? precioUnitario(p, l.opciones, indice) : 0) * l.cantidad;
  }, 0);

  // ---------- Envío: no se da por enviada hasta que el servidor confirma ----------
  const [envio, setEnvio] = useState<EnvioPendiente | null>(() => almacen.envio());
  const [estadoEnvio, setEstadoEnvio] = useState<EstadoEnvio | null>(() => (almacen.envio() ? "sin-confirmar" : null));
  const [errorEnvio, setErrorEnvio] = useState<string | null>(null);
  const [confirmada, setConfirmada] = useState<Confirmada | null>(null);
  const [rechazo, setRechazo] = useState<string | null>(null);
  const [confirmarDescarte, setConfirmarDescarte] = useState(false);

  // Estado de impresión que llega en vivo por SSE, por id de comanda. Puede llegar
  // antes que la respuesta del POST, por eso se guarda aparte.
  const [impresiones, setImpresiones] = useState<Record<number, Impresion>>({});
  const [impresora, setImpresora] = useState<EstadoImpresora | null>(null);
  // ---------- Cuentas abiertas (mesas ocupadas) ----------
  const [cuentas, setCuentas] = useState<Cuenta[] | null>(null);
  const [verMesa, setVerMesa] = useState<number | null>(null);
  // Mesa que se tocó antes de saber si estaba ocupada: al llegar las cuentas, si está libre, directo al pedido.
  const esperandoMesa = useRef<number | null>(null);
  const cargarCuentas = useCallback(() => {
    fetch("/api/cuentas", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { cuentas: Cuenta[] }) => {
        setCuentas(j.cuentas);
        const m = esperandoMesa.current;
        esperandoMesa.current = null;
        if (m != null && !j.cuentas.some((c) => c.mesaId === m)) {
          setVerMesa(null);
          setPedido((p) => ({ ...p, mesaId: m, cuenta: { tipo: "mesa" } }));
        }
      })
      .catch(() => {}); // sin red o sin sesión: se queda con lo último que supo
  }, []);
  const hayEmpleado = !!empleado;
  useEffect(() => {
    if (conectado && hayEmpleado) cargarCuentas();
  }, [conectado, hayEmpleado, cargarCuentas]);
  const cuentasDe = (mesaId: number) => (cuentas ?? []).filter((c) => c.mesaId === mesaId);

  // Personas: sólo en la primera ronda de una cuenta. Sin tocar, son los platillos que no son bebida.
  const categoriasBebida = new Set((catalogo?.categorias ?? []).filter((c) => c.esBebida).map((c) => c.id));
  const personasAuto = pedido.lineas.reduce(
    (s, l) => s + (categoriasBebida.has(productoPorId.get(l.productoId)?.categoriaId ?? -1) ? 0 : l.cantidad),
    0,
  );
  const personas = Math.min(99, pedido.personas ?? personasAuto);
  // Lo que incluyen los platillos pedidos: uno por platillo de cada categoría que lo incluye.
  const incluidosSugeridos: Incluido[] = (() => {
    const cuantos = new Map<number, number>();
    const categorias = new Map((catalogo?.categorias ?? []).map((c) => [c.id, c.incluye ?? []]));
    for (const l of pedido.lineas) {
      for (const id of categorias.get(productoPorId.get(l.productoId)?.categoriaId ?? -1) ?? []) cuantos.set(id, (cuantos.get(id) ?? 0) + l.cantidad);
    }
    return [...cuantos]
      .map(([id, cantidad]) => ({ producto: productoPorId.get(id), cantidad }))
      .filter((x) => x.producto && !x.producto.agotado && x.producto.grupos.length === 0)
      .map((x) => ({ productoId: x.producto!.id, nombre: x.producto!.nombre, cantidad: x.cantidad }));
  })();
  const destino = pedido.cuenta?.tipo ?? "mesa";
  const esPrimeraRonda =
    destino === "nueva" || (destino === "mesa" && pedido.mesaId != null && cuentas !== null && cuentasDe(pedido.mesaId).length === 0);

  // Avisos de "lista para servir" de las rondas que tomó este mesero.
  const [listas, setListas] = useState<{ id: number; texto: string }[]>([]);
  /** Cambia cuando hay que volver a pedir los avisos de /backstage. */
  const [recargaAvisos, setRecargaAvisos] = useState(0);

  useEventos((ev) => {
    if (ev.tipo === "hola" || ev.tipo === "impresora") setImpresora(ev.impresora);
    // El admin cambió el menú o las mesas (o se reconectó y pudo perderse el aviso).
    if (ev.tipo === "catalogo" || ev.tipo === "hola") cargarCatalogo();
    if (ev.tipo === "avisos" || ev.tipo === "hola") setRecargaAvisos((n) => n + 1);
    if (["hola", "comanda.creada", "comanda.actualizada", "cuenta.actualizada", "cocina.servidas"].includes(ev.tipo)) cargarCuentas();
    if (ev.tipo === "impresion" && ev.comandaId != null) {
      const id = ev.comandaId;
      setImpresiones((m) => ({ ...m, [id]: ev.impresion }));
    }
    if (ev.tipo === "comanda.actualizada" && !ev.silenciosa && empleado && ev.comanda.meseroId === empleado.id) {
      const c = ev.comanda;
      if (c.listaEn && c.estado !== "cancelada") {
        const texto = `${c.mesa}${c.cuenta ? ` · ${c.cuenta}` : ""} · ronda ${c.ronda} lista para servir`;
        setListas((ls) => (ls.some((l) => l.id === c.id) ? ls : [...ls, { id: c.id, texto }]));
        navigator.vibrate?.([200, 100, 200]);
      } else {
        setListas((ls) => ls.filter((l) => l.id !== c.id)); // cocina deshizo el "listo"
      }
    }
  }, hayEmpleado);

  const enVuelo = useRef(false);
  const envioActual = useRef<EnvioPendiente | null>(envio);
  const intentos = useRef(0);
  const timerReintento = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reintentar = useRef<() => void>(() => {});

  const terminarEnvio = () => {
    clearTimeout(timerReintento.current);
    envioActual.current = null;
    intentos.current = 0;
    almacen.guardarEnvio(null);
    setEnvio(null);
    setEstadoEnvio(null);
    setErrorEnvio(null);
    setConfirmarDescarte(false);
  };

  const intentarEnvio = useCallback(async () => {
    const e = envioActual.current;
    if (!e || enVuelo.current) return;
    enVuelo.current = true;
    clearTimeout(timerReintento.current);
    setEstadoEnvio("enviando");
    try {
      const r = await fetch("/api/comandas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          envioId: e.envioId,
          mesaId: e.mesaId,
          cuenta: destinoParaServidor(e.cuenta),
          lineas: e.lineas,
          ...(e.personas != null ? { personas: e.personas } : {}),
        }),
        signal: AbortSignal.timeout(TIMEOUT_ENVIO_MS),
      });
      if (r.status === 200 || r.status === 201) {
        const { comanda, duplicada } = await r.json();
        terminarEnvio();
        setPedido({ mesaId: null, lineas: [] });
        setConfirmada({
          comandaId: comanda.id,
          mesa: comanda.mesa,
          cuenta: comanda.cuenta ?? null,
          ronda: comanda.ronda ?? 1,
          totalCentavos: comanda.totalCentavos,
          duplicada,
          impresion: comanda.impresion ?? null,
        });
        return;
      }
      if (r.status === 401) {
        // No se creó. El envío se conserva; al volver a entrar se reintenta.
        setEstadoEnvio("sin-confirmar");
        setErrorEnvio("tu sesión venció");
        cambiarEmpleado(null);
        return;
      }
      if (r.status === 400 || r.status === 403 || r.status === 422) {
        // El servidor la revisó y no la creó: se puede corregir y volver a enviar.
        const cuerpo = await r.json().catch(() => ({}));
        terminarEnvio();
        setRechazo(cuerpo.error ?? "El servidor rechazó la comanda");
        // Para marcar en rojo lo que ya no hay o las opciones que cambiaron.
        if (cuerpo.productosNoDisponibles || cuerpo.opcionesNoDisponibles) cargarCatalogo();
        if (cuerpo.cuentaInvalida) cargarCuentas(); // la cuenta se cerró o hay que elegir una
        return;
      }
      throw new Error(`el servidor respondió ${r.status}`);
    } catch (err) {
      // Sin respuesta clara: pudo haber llegado o no. Se reintenta con el MISMO
      // envioId; el servidor no la duplica.
      intentos.current++;
      setEstadoEnvio("sin-confirmar");
      const motivo =
        err instanceof Error && err.name === "TimeoutError"
          ? "el servidor tardó demasiado"
          : err instanceof Error && err.message.startsWith("el servidor")
            ? err.message
            : "sin conexión"; // fetch falla con mensajes en inglés ("Failed to fetch")
      setErrorEnvio(`${motivo} · intento ${intentos.current}`);
      const espera = Math.min(2_000 * 2 ** (intentos.current - 1), 15_000);
      timerReintento.current = setTimeout(() => reintentar.current(), espera);
    } finally {
      enVuelo.current = false;
    }
  }, [cambiarEmpleado, cargarCatalogo, cargarCuentas]);

  useEffect(() => {
    reintentar.current = () => void intentarEnvio();
  }, [intentarEnvio]);

  // Si la app se cerró con un envío sin confirmar, retomarlo al abrir.
  useEffect(() => {
    timerReintento.current = setTimeout(() => void intentarEnvio(), 0);
    return () => clearTimeout(timerReintento.current);
  }, [intentarEnvio]);

  // Al volver la conexión, reintentar de inmediato.
  useEffect(() => {
    if (conectado && envioActual.current && !enVuelo.current) {
      timerReintento.current = setTimeout(() => void intentarEnvio(), 0);
    }
  }, [conectado, intentarEnvio]);

  /** Si los platillos incluyen algo (fruta con el almuerzo), primero se pregunta cuántos. */
  const pedirEnvio = () => {
    if (envioActual.current || pedido.mesaId == null || pedido.lineas.length === 0 || hayProblemas) return;
    if (incluidosSugeridos.length) setPreguntarIncluye(incluidosSugeridos);
    else enviar();
  };

  const enviar = (incluidos: Incluido[] = []) => {
    if (envioActual.current || pedido.mesaId == null || pedido.lineas.length === 0 || hayProblemas) return;
    const e: EnvioPendiente = {
      envioId: nuevoUuid(),
      mesaId: pedido.mesaId,
      cuenta: pedido.cuenta ?? { tipo: "mesa" },
      lineas: pedido.lineas.map((l) => ({
        productoId: l.productoId,
        cantidad: l.cantidad,
        ...(l.notas.trim() ? { notas: l.notas.trim() } : {}),
        ...(l.opciones.length ? { opciones: l.opciones, etiquetas: etiquetasDe(l.opciones, indice, l.etiquetas) } : {}),
      })).concat(incluidos.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad, incluido: true }))),
      ...(esPrimeraRonda ? { personas } : {}),
      creadoEn: Date.now(),
    };
    almacen.guardarEnvio(e); // primero al teléfono, luego a la red
    envioActual.current = e;
    intentos.current = 0;
    setEnvio(e);
    setRechazo(null);
    void intentarEnvio();
  };

  // ---------- Vistas ----------

  const puntoConexion = (
    <span className={`flex items-center gap-1.5 text-sm ${conectado ? "text-green-700" : "text-red-700"}`}>
      <span className={`h-2.5 w-2.5 rounded-full ${conectado ? "bg-green-500" : "animate-pulse bg-red-500"}`} />
      {conectado ? "En vivo" : "Reconectando…"}
    </span>
  );

  const barraConexion = (
    <>
      {hayEmpleado && <AvisosPantalla recarga={recargaAvisos} />}
      {conectado === false && (
        <div className="sticky top-0 z-30 bg-red-700 px-4 py-2 text-center text-sm font-semibold text-white">Sin conexión con el servidor</div>
      )}
      {listas.map((l) => (
        <div key={l.id} role="status" className="flex items-center gap-2 bg-green-700 px-4 py-3 font-semibold text-white">
          <span className="flex-1">🔔 {l.texto}</span>
          <button onClick={() => setListas((ls) => ls.filter((x) => x.id !== l.id))} className="min-h-11 rounded-lg bg-black/20 px-4" aria-label="Enterado">
            OK
          </button>
        </div>
      ))}
    </>
  );

  if (!catalogo) {
    return (
      <main className="flex flex-1 flex-col">
        {barraConexion}
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          {errorCatalogo ? (
            <>
              <p className="text-stone-600">No se pudo cargar el menú.</p>
              <button onClick={cargarCatalogo} className="rounded-xl bg-stone-900 px-6 py-3 font-semibold text-stone-50">
                Reintentar
              </button>
            </>
          ) : (
            <p className="text-stone-500">Cargando menú…</p>
          )}
        </div>
      </main>
    );
  }

  if (confirmada) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-3 bg-green-700 p-6 text-center text-white">
        <p className="text-6xl">✓</p>
        <h1 className="text-3xl font-bold">Enviada a cocina</h1>
        <p className="text-xl">
          {confirmada.mesa}
          {confirmada.cuenta ? ` · ${confirmada.cuenta}` : ""} · Comanda #{confirmada.comandaId}
        </p>
        {confirmada.ronda > 1 && <p className="text-lg font-semibold">Ronda {confirmada.ronda}</p>}
        <p>Total {pesos(confirmada.totalCentavos)}</p>
        <EstadoTicket impresion={impresiones[confirmada.comandaId] ?? confirmada.impresion} impresora={impresora} />
        <button
          onClick={() => setConfirmada(null)}
          className="mt-6 w-full max-w-xs rounded-2xl bg-superficie py-4 text-lg font-semibold text-green-700 active:bg-green-50"
        >
          Nueva comanda
        </button>
      </main>
    );
  }

  if (empleado === null) {
    return (
      <>
        {barraConexion}
        <Entrada
          aviso={envio ? "Tienes una comanda sin enviar. Entra con tu PIN y se envía sola." : undefined}
          onEntrar={(e) => {
            cambiarEmpleado(e);
            if (envioActual.current) reintentar.current();
          }}
        />
      </>
    );
  }

  if (empleado === undefined) {
    return (
      <main className="flex flex-1 flex-col">
        {barraConexion}
        <p className="p-6 text-stone-500">Revisando tu sesión…</p>
      </main>
    );
  }

  if (envio) {
    const mesa = mesaPorId.get(envio.mesaId)?.nombre ?? `Mesa ${envio.mesaId}`;
    const sinConfirmar = estadoEnvio === "sin-confirmar";
    return (
      <main className="flex flex-1 flex-col">
        {barraConexion}
        <div className={`flex flex-1 flex-col gap-4 p-6 ${sinConfirmar ? "bg-amber-50" : ""}`}>
          <div className="text-center">
            {sinConfirmar ? (
              <>
                <h1 className="text-2xl font-bold text-amber-800">Sin confirmar</h1>
                <p className="mt-1 text-amber-900">
                  Todavía no sabemos si cocina la recibió. <strong>No la des por pedida.</strong> Se reintenta sola.
                </p>
                {errorEnvio && <p className="mt-1 text-sm text-amber-700">({errorEnvio})</p>}
              </>
            ) : (
              <>
                <h1 className="text-2xl font-bold">Enviando a cocina…</h1>
                <p className="mt-1 text-stone-500">Espera la confirmación</p>
              </>
            )}
          </div>

          <section className="rounded-2xl bg-superficie p-4 shadow-sm">
            <h2 className="font-semibold">
              {mesa}
              {envio.cuenta && envio.cuenta.tipo !== "mesa" && (
                <span className="font-normal text-stone-500"> · {textoDestino(envio.cuenta, null)}</span>
              )}
            </h2>
            <ul className="mt-2 space-y-1">
              {envio.lineas.map((l, i) => (
                <li key={i}>
                  <span className="font-medium">
                    {l.cantidad} × {nombreDe(l.productoId, undefined, l.opciones)}
                  </span>
                  {l.opciones?.length ? (
                    <span className="block pl-5 text-sm font-semibold">{etiquetasDe(l.opciones, indice, l.etiquetas).join(" · ")}</span>
                  ) : null}
                  {l.notas && <span className="block pl-5 text-sm text-orange-700">» {l.notas}</span>}
                </li>
              ))}
            </ul>
          </section>

          {sinConfirmar && (
            <div className="mt-auto flex flex-col gap-3">
              <button
                onClick={() => void intentarEnvio()}
                className="rounded-2xl bg-stone-900 py-4 text-lg font-semibold text-stone-50 active:bg-stone-700"
              >
                Reintentar ahora
              </button>
              {confirmarDescarte ? (
                <div className="rounded-2xl border border-red-300 bg-superficie p-4">
                  <p className="text-sm text-red-800">
                    Puede que cocina <strong>sí</strong> la haya recibido. Pregunta en cocina antes de volver a pedirla.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button onClick={() => setConfirmarDescarte(false)} className="flex-1 rounded-xl border border-stone-300 py-3 font-semibold">
                      Seguir esperando
                    </button>
                    <button
                      onClick={terminarEnvio}
                      className="flex-1 rounded-xl bg-red-700 py-3 font-semibold text-white"
                    >
                      Dejar de intentar
                    </button>
                  </div>
                </div>
              ) : (
                <button onClick={() => setConfirmarDescarte(true)} className="py-2 text-sm text-stone-500 underline">
                  Dejar de intentar…
                </button>
              )}
            </div>
          )}
        </div>
      </main>
    );
  }

  if (pedido.mesaId == null && verMesa != null && mesaPorId.has(verMesa)) {
    const id = verMesa;
    return (
      <VistaMesa
        mesa={mesaPorId.get(id)!}
        cuentas={cuentasDe(id)}
        todas={cuentas ?? []}
        mesas={catalogo?.mesas ?? []}
        cargando={cuentas === null}
        yo={empleado}
        barra={barraConexion}
        onVolver={() => {
          esperandoMesa.current = null;
          setVerMesa(null);
        }}
        onCambio={cargarCuentas}
        onAgregar={(cu) => {
          setVerMesa(null);
          elegirMesa(id, cu ? { tipo: "existente", id: cu.id, nombre: cu.nombre, ronda: cu.comandas.length + 1 } : { tipo: "mesa" });
        }}
        onCuentaAparte={(nombre) => {
          setVerMesa(null);
          elegirMesa(id, { tipo: "nueva", nombre });
        }}
      />
    );
  }

  if (pedido.mesaId == null || !mesaPorId.has(pedido.mesaId)) {
    return (
      <main className="flex flex-1 flex-col">
        {barraConexion}
        <header className="border-b-[3px] border-orange-600 bg-stone-50/85 px-4 pb-3 pt-4 backdrop-blur">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2.5">
              <span className="firma-neon text-4xl leading-none">Rústico</span>
              <span className="rounded-full bg-orange-400 px-2 py-0.5 text-xs font-bold uppercase tracking-widest text-[#15110f]">Mesero</span>
            </span>
            <button onClick={salir} className="min-h-11 rounded-xl px-4 text-sm font-semibold ring-1 ring-stone-300 active:bg-stone-200">
              Salir
            </button>
          </div>
          <p className="mt-2 flex items-center gap-2 text-sm text-stone-600">
            {puntoConexion}
            <span>
              Hola, <strong className="text-stone-900">{empleado.nombre}</strong>
            </span>
          </p>
        </header>
        <div className="p-4">
          <h1 className="text-3xl font-extrabold">Elige la mesa</h1>
          {pedido.lineas.length > 0 && (
            <p className="mt-1 text-sm text-stone-500">Tienes {piezas} platillo(s) sin enviar; se quedan en el pedido.</p>
          )}
          <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {catalogo.mesas.map((m) => {
              const abiertas = cuentasDe(m.id);
              const total = abiertas.reduce((s, c) => s + c.aPagarCentavos, 0);
              const llevar = esMesaParaLlevar(m);
              const nombres = abiertas.map((c) => c.nombre).filter(Boolean).join(", ");
              const abrir = () => {
                // Para llevar abre siempre su vista: ahí se pide a nombre de quién va, desde el primer pedido.
                if (abiertas.length || llevar) return setVerMesa(m.id);
                // Si aún no se sabe si está ocupada (y hay red), se abre la mesa y espera.
                if (cuentas === null && conectado) {
                  esperandoMesa.current = m.id;
                  return setVerMesa(m.id);
                }
                elegirMesa(m.id, { tipo: "mesa" });
              };
              if (llevar) {
                // Ancho completo, en rosa como el letrero: con la bolsa y a nombre de quién van los pedidos.
                return (
                  <li key={m.id} className="col-span-2 sm:col-span-3">
                    <button
                      onClick={abrir}
                      className="flex w-full items-center gap-3.5 rounded-3xl bg-[#2a1420] px-4 py-3.5 text-left ring-2 ring-pink-400 shadow-[0_0_18px_rgba(244,114,182,0.35)] active:bg-[#3d1a2e]"
                    >
                      <span className="grid h-13 w-13 shrink-0 place-items-center rounded-2xl bg-[#3d1a2e] text-pink-300">
                        <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
                          <path d="M3 6h18" />
                          <path d="M16 10a4 4 0 0 1-8 0" />
                        </svg>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-lg font-bold">{m.nombre}</span>
                        <span className="block truncate text-sm text-pink-200">
                          {abiertas.length
                            ? `${abiertas.length} ${abiertas.length === 1 ? "pedido" : "pedidos"}${nombres ? ` · ${nombres}` : ""}`
                            : "Toca para tomar un pedido"}
                        </span>
                      </span>
                      {abiertas.length > 0 && <span className="text-lg font-bold text-pink-300">{pesos(total)}</span>}
                    </button>
                  </li>
                );
              }
              return (
                <li key={m.id}>
                  <button
                    onClick={abrir}
                    className={`flex h-22 w-full flex-col items-center justify-center rounded-3xl text-lg font-semibold ${
                      abiertas.length
                        ? "bg-[#10221f] ring-2 ring-teal-400 shadow-[0_0_16px_rgba(45,212,191,0.35)] active:bg-[#163430]"
                        : "bg-superficie ring-1 ring-stone-300 active:bg-stone-100"
                    }`}
                  >
                    <span className="font-bold">{m.nombre}</span>
                    {abiertas.length > 0 && (
                      <span className="text-sm font-bold text-teal-300">
                        {pesos(total)}
                        {abiertas.length > 1 ? ` · ${abiertas.length} cuentas` : ""}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </main>
    );
  }

  const mesa = mesaPorId.get(pedido.mesaId)!;
  const enPedido = new Map<number, number>();
  for (const l of pedido.lineas) enPedido.set(l.productoId, (enPedido.get(l.productoId) ?? 0) + l.cantidad);
  const enviarDesdeHoja = () => {
    setVerPedido(false);
    pedirEnvio();
  };
  return (
    <main className="flex flex-1 flex-col">
      {barraConexion}
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-stone-200 bg-stone-50/95 px-4 py-3 backdrop-blur">
        <button
          onClick={() => {
            elegirMesa(null);
            if (cuentasDe(mesa.id).length) setVerMesa(mesa.id); // de vuelta a la cuenta de la mesa
          }}
          className="-ml-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-2xl text-stone-600 active:bg-stone-200"
          aria-label="Cambiar mesa"
        >
          ←
        </button>
        <div>
          <h1 className="text-xl font-bold leading-tight">{mesa.nombre}</h1>
          <p className="text-sm text-stone-500">{textoDestino(pedido.cuenta, cuentas ? cuentasDe(mesa.id).length : null)}</p>
        </div>
        <span className="ml-auto">{puntoConexion}</span>
      </header>

      {rechazo && (
        <div className="m-4 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
          <strong>No se envió:</strong> {rechazo}
        </div>
      )}

      <section className="p-4">
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar platillo…"
          aria-label="Buscar platillo"
          className="w-full rounded-xl border border-stone-200 bg-superficie px-4 py-3 text-base placeholder:text-stone-400 focus:border-orange-400 focus:outline-none"
        />
        {!busqueda.trim() && catalogo.categorias.length > 0 && (
          <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Categorías">
            {[{ id: null as number | null, nombre: "Todo" }, ...catalogo.categorias].map((c) => (
              <button
                key={c.id ?? "todo"}
                role="tab"
                aria-selected={categoriaId === c.id}
                onClick={() => setCategoriaId(c.id)}
                className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ${
                  categoriaId === c.id ? "bg-stone-900 text-stone-50" : "bg-superficie text-stone-700 ring-1 ring-stone-200 active:bg-stone-100"
                }`}
              >
                {c.nombre}
              </button>
            ))}
          </div>
        )}
        <ul className="mt-3 grid grid-cols-1 gap-2">
          {productosVisibles.map((p) => (
            <li key={p.id}>
              <button
                onClick={() => tocarProducto(p)}
                disabled={p.agotado}
                className="flex w-full items-center justify-between gap-3 rounded-xl bg-superficie px-4 py-4 text-left shadow-sm ring-1 ring-stone-200 active:bg-orange-50 disabled:bg-stone-100 disabled:text-stone-400 disabled:shadow-none"
              >
                <span className="min-w-0">
                  <span className="block font-medium">{p.nombre}</span>
                  {p.agotado ? (
                    <span className="block text-xs font-semibold uppercase text-red-700">Agotado</span>
                  ) : p.grupos.length > 0 && (
                    <span className="block text-xs text-stone-500">
                      Elegir {p.grupos.map((g) => indice.grupo.get(g)?.nombre.toLowerCase()).filter(Boolean).join(", ")}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-stone-500">
                  <span>
                    {p.grupos.some((g) => indice.grupo.get(g)?.opciones.some((o) => o.precioExtraCentavos > 0)) && "desde "}
                    {pesos(p.precioCentavos)}
                  </span>
                  {enPedido.has(p.id) && (
                    <span className="min-w-8 rounded-full bg-orange-700 px-2 py-0.5 text-center text-sm font-bold text-white">
                      <span className="sr-only">en el pedido: </span>
                      {enPedido.get(p.id)}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
          {productosVisibles.length === 0 && <li className="py-4 text-center text-stone-500">Nada con “{busqueda}”.</li>}
        </ul>
      </section>

      <div className="pb-28" />

      <footer className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-stone-200 bg-superficie p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
        <button
          onClick={() => setVerPedido(true)}
          disabled={pedido.lineas.length === 0}
          className="flex shrink-0 flex-col items-center justify-center rounded-2xl px-4 font-semibold text-stone-800 ring-1 ring-stone-300 active:bg-stone-100 disabled:text-stone-400"
        >
          <span className="text-xs font-normal text-stone-600">Ver</span>
          Pedido
        </button>
        <button
          onClick={hayProblemas ? () => setVerPedido(true) : pedirEnvio}
          disabled={pedido.lineas.length === 0}
          className={`flex flex-1 items-center justify-between gap-2 rounded-2xl px-5 py-4 text-lg font-semibold text-white disabled:bg-stone-300 ${
            hayProblemas ? "bg-red-700 active:bg-red-800" : "bg-orange-700 active:bg-orange-800"
          }`}
        >
          <span className="text-left leading-tight">
            {hayNoDisponibles
              ? "Quita lo que ya no hay"
              : hayProblemas
                ? "Corrige lo marcado en rojo"
                : `Enviar a cocina${piezas ? ` (${piezas})` : ""}`}
          </span>
          <span className="shrink-0 text-base font-normal">{pesos(totalEstimado)}</span>
        </button>
      </footer>

      {verPedido && (
        <div className="fixed inset-0 z-30 flex flex-col justify-end bg-black/40" onClick={() => setVerPedido(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pedido"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92dvh] flex-col rounded-t-3xl bg-stone-50"
          >
            <div className="flex items-center gap-3 border-b border-stone-200 px-5 py-3">
              <div className="flex-1">
                <h2 className="text-xl font-bold">Pedido · {mesa.nombre}</h2>
                <p className="text-sm text-stone-600">{textoDestino(pedido.cuenta, cuentas ? cuentasDe(mesa.id).length : null) || "Revisa cantidades y notas antes de enviar"}</p>
              </div>
              <button
                onClick={() => setVerPedido(false)}
                className="grid h-11 w-11 place-items-center rounded-lg text-2xl text-stone-500 active:bg-stone-200"
                aria-label="Cerrar pedido"
              >
                ×
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
        {esPrimeraRonda && pedido.lineas.length > 0 && (
          <div className="mb-3 flex items-center gap-2 rounded-xl bg-superficie p-3 shadow-sm ring-1 ring-stone-200">
            <span className="flex-1">
              <span className="font-medium">Personas</span>
              <span className="block text-xs text-stone-500">
                {pedido.personas == null ? "Opcional · según los platillos, sin bebidas" : "Opcional"}
              </span>
            </span>
            <button
              onClick={() => setPedido((p) => ({ ...p, personas: Math.max(0, personas - 1) }))}
              disabled={personas === 0}
              className="h-11 w-11 rounded-lg bg-stone-100 text-xl active:bg-stone-200 disabled:opacity-40"
              aria-label="Una persona menos"
            >
              −
            </button>
            <span className="w-8 text-center text-lg font-semibold" aria-label="Personas">
              {personas || "—"}
            </span>
            <button
              onClick={() => setPedido((p) => ({ ...p, personas: Math.min(99, personas + 1) }))}
              className="h-11 w-11 rounded-lg bg-stone-100 text-xl active:bg-stone-200"
              aria-label="Una persona más"
            >
              +
            </button>
          </div>
        )}
        {pedido.lineas.length === 0 ? (
          <p className="py-6 text-center text-stone-500">El pedido está vacío. Toca un platillo del menú para agregarlo.</p>
        ) : (
          <ul className="space-y-2">
            {pedido.lineas.map((l) => (
              <li
                key={l.clave}
                className={`rounded-xl bg-superficie p-3 shadow-sm ring-1 ${conProblema(l) ? "ring-2 ring-red-500" : "ring-stone-200"}`}
              >
                {yaNoHay(l) ? (
                  <p className="mb-1 text-sm font-semibold text-red-700">Ya no hay. Quítalo para poder enviar.</p>
                ) : (
                  faltaEn(l) && <p className="mb-1 text-sm font-semibold text-red-700">{faltaEn(l)}. Toca las opciones para corregir.</p>
                )}
                <div className="flex items-center gap-2">
                  <span className={`flex-1 font-medium ${yaNoHay(l) ? "text-red-700 line-through" : ""}`}>
                    {nombreDe(l.productoId, l.nombre, l.opciones)}
                  </span>
                  <button
                    onClick={() => cambiarLinea(l.clave, (x) => ({ ...x, cantidad: x.cantidad - 1 }))}
                    className="h-11 w-11 rounded-lg bg-stone-100 text-xl active:bg-stone-200"
                    aria-label="Quitar uno"
                  >
                    −
                  </button>
                  <span className="w-6 text-center text-lg font-semibold">{l.cantidad}</span>
                  <button
                    onClick={() => cambiarLinea(l.clave, (x) => ({ ...x, cantidad: x.cantidad + 1 }))}
                    className="h-11 w-11 rounded-lg bg-stone-100 text-xl active:bg-stone-200"
                    aria-label="Agregar uno"
                  >
                    +
                  </button>
                </div>
                {productoPorId.get(l.productoId)?.grupos.length ? (
                  <button
                    onClick={() => setHoja({ producto: productoPorId.get(l.productoId)!, clave: l.clave, inicial: l.opciones })}
                    className="mt-1 flex min-h-10 w-full flex-wrap items-center gap-1 text-left"
                    aria-label={`Cambiar opciones: ${etiquetasDe(l.opciones, indice, l.etiquetas).join(", ") || "sin elegir"}`}
                  >
                    {etiquetasDe(l.opciones, indice, l.etiquetas).map((t) => (
                      <span key={t} className="rounded-md bg-orange-100 px-2 py-0.5 text-sm font-semibold text-orange-900">
                        {t}
                      </span>
                    ))}
                    <span className="px-1 py-0.5 text-sm text-stone-500 underline">cambiar</span>
                  </button>
                ) : (
                  l.etiquetas?.length && yaNoHay(l) ? <p className="text-sm text-stone-500">{l.etiquetas.join(" · ")}</p> : null
                )}
                <input
                  aria-label={`Nota para cocina: ${nombreDe(l.productoId, l.nombre, l.opciones)}`}
                  value={l.notas}
                  onChange={(ev) => {
                    const notas = ev.target.value.slice(0, 200);
                    cambiarLinea(l.clave, (x) => ({ ...x, notas }));
                  }}
                  placeholder="Nota para cocina (sin cebolla, término…)"
                  className="mt-2 w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2.5 text-base placeholder:text-stone-500 focus:border-orange-500 focus:outline-none"
                />
                <div className="mt-1 flex flex-wrap items-center gap-x-4">
                  {!conEsperar(l.notas) && (
                    <button
                      onClick={() => cambiarLinea(l.clave, (x) => ({ ...x, notas: agregarEsperar(x.notas) }))}
                      className="min-h-10 text-sm font-semibold text-orange-700 underline"
                      aria-label={`Que cocina espere: ${nombreDe(l.productoId, l.nombre, l.opciones)}`}
                    >
                      + Esperar
                    </button>
                  )}
                  {l.cantidad > 1 && (
                    <button onClick={() => separar(l.clave)} className="min-h-10 text-sm text-stone-600 underline">
                      Separar uno (para otra nota)
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
            </div>
            <div className="flex gap-2 border-t border-stone-200 bg-superficie p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
              <button
                onClick={() => setVerPedido(false)}
                className="shrink-0 rounded-2xl px-4 py-4 font-semibold text-stone-800 ring-1 ring-stone-300 active:bg-stone-100"
              >
                Seguir pidiendo
              </button>
              <button
                onClick={enviarDesdeHoja}
                disabled={pedido.lineas.length === 0 || hayProblemas}
                className="flex flex-1 items-center justify-between gap-2 rounded-2xl bg-orange-700 px-4 py-4 text-lg font-semibold text-white active:bg-orange-800 disabled:bg-stone-300"
              >
                <span className="text-left leading-tight">
                  {hayNoDisponibles
              ? "Quita lo que ya no hay"
              : hayProblemas
                ? "Corrige lo marcado en rojo"
                : `Enviar a cocina${piezas ? ` (${piezas})` : ""}`}
                </span>
                <span className="shrink-0 text-base font-normal">{pesos(totalEstimado)}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {preguntarIncluye && (
        <DialogoIncluye
          sugeridos={preguntarIncluye}
          onCerrar={() => setPreguntarIncluye(null)}
          onEnviar={(incluidos) => {
            setPreguntarIncluye(null);
            enviar(incluidos);
          }}
        />
      )}

      {hoja && (
        <HojaOpciones
          key={hoja.clave ?? hoja.producto.id}
          producto={hoja.producto}
          indice={indice}
          inicial={hoja.inicial}
          textoBoton={hoja.clave ? "Listo" : "Agregar"}
          onCerrar={() => setHoja(null)}
          onListo={(opciones) => {
            const clave = hoja.clave;
            if (clave) {
              cambiarLinea(clave, (x) => ({ ...x, opciones, etiquetas: etiquetasDe(opciones, indice) }));
            } else {
              agregar(hoja.producto, opciones);
            }
            setHoja(null);
          }}
        />
      )}
    </main>
  );
}

/** "Esperar" al final de la nota: cocina lo prepara cuando el mesero avise. */
const conEsperar = (notas: string) => /esperar\s*$/i.test(notas.trim());
const agregarEsperar = (notas: string) => (notas.trim() ? `${notas.trim()} - esperar` : "esperar").slice(0, 200);

/** Sólo lo que el servidor necesita saber del destino. */
function destinoParaServidor(d: DestinoCuenta | undefined) {
  if (d?.tipo === "existente") return { tipo: "existente", id: d.id };
  if (d?.tipo === "nueva") return { tipo: "nueva", nombre: d.nombre };
  return { tipo: "mesa" };
}

function textoDestino(d: DestinoCuenta | undefined, cuentasEnMesa: number | null): string {
  if (d?.tipo === "existente") return `Ronda ${d.ronda ?? "nueva"}${d.nombre ? ` · cuenta de ${d.nombre}` : ""}`;
  if (d?.tipo === "nueva") return d.nombre ? `Cuenta aparte: ${d.nombre}` : "Cuenta aparte nueva (con la hora)";
  return cuentasEnMesa === 0 ? "Cuenta nueva" : "";
}

function EstadoTicket({ impresion, impresora }: { impresion: Impresion | null; impresora: EstadoImpresora | null }) {
  if (!impresion) return null;
  // Un ticket en cola detrás de otros no ha fallado él mismo, pero si la
  // impresora está caída tampoco va a salir: se avisa igual.
  if (impresion.estado === "en-cola" && impresora && !impresora.ok) {
    impresion = { estado: "reintentando", error: impresora.error };
  }
  // Sin impresora el "ticket" sólo sale en la consola del servidor: cocina lo ve en su pantalla o no se entera.
  if (impresora && !impresora.configurada) {
    return (
      <p role="status" className="mt-2 max-w-xs rounded-xl bg-amber-300 px-4 py-2 text-sm font-semibold text-amber-950">
        No hay impresora: el pedido sólo aparece en la pantalla de cocina. Avísales.
      </p>
    );
  }
  const textos: Record<Impresion["estado"], string> = {
    "en-cola": "Imprimiendo en cocina…",
    impreso: "✓ Ticket impreso en cocina",
    reintentando: "La impresora de cocina no responde. Se reintenta sola; avisa en cocina.",
    fallido: "No se pudo imprimir el ticket. Avisa en cocina.",
  };
  const problema = impresion.estado === "reintentando" || impresion.estado === "fallido";
  return (
    <p
      role="status"
      className={`mt-2 max-w-xs rounded-xl px-4 py-2 text-sm font-semibold ${
        problema ? "bg-amber-300 text-amber-950" : "bg-black/20"
      }`}
    >
      {textos[impresion.estado]}
      {problema && impresion.error && <span className="block font-normal opacity-80">({impresion.error})</span>}
    </p>
  );
}
