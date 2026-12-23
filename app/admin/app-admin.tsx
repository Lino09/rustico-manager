"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Accion, EstadoAdmin } from "@/lib/admin";
import { AvisosPantalla } from "../avisos";
import { useEventos } from "@/lib/cliente/use-eventos";
import type { EstadoImpresora } from "@/lib/eventos-tipos";
import { AvisoImpresora } from "../aviso-impresora";
import type { Empleado } from "../mesero/almacen";
import { Entrada } from "../mesero/entrada";
import { Empleados } from "./empleados";
import { BotonIncluye, HojaIncluye } from "./incluye";
import { Impresoras } from "./impresoras";
import { Inventario } from "./inventario";
import { Opciones } from "./opciones";
import { Platillos } from "./platillos";
import { Historial } from "./historial";
import { Reportes } from "./reportes";
import { Ticket } from "./ticket";
import { claseBotonPrincipal, claseBotonSecundario, ListaOrdenable, type Hacer } from "./ui";

const PESTANAS = [
  { id: "reportes", nombre: "Reportes" },
  { id: "historial", nombre: "Historial" },
  { id: "platillos", nombre: "Platillos" },
  { id: "categorias", nombre: "Categorías" },
  { id: "opciones", nombre: "Opciones" },
  { id: "mesas", nombre: "Mesas" },
  { id: "empleados", nombre: "Empleados" },
  { id: "inventario", nombre: "Inventario" },
  { id: "ticket", nombre: "Ticket" },
  { id: "impresoras", nombre: "Impresoras" },
] as const;
type Pestana = (typeof PESTANAS)[number]["id"];

export default function AppAdmin() {
  const [estado, setEstado] = useState<EstadoAdmin | null>(null);
  /** undefined = revisando; null = hay que entrar con PIN. */
  const [yo, setYo] = useState<Empleado | null | undefined>(undefined);
  const [noEsAdmin, setNoEsAdmin] = useState(false);
  const [errorCarga, setErrorCarga] = useState(false);
  const [pestana, setPestana] = useState<Pestana>("reportes");
  const [incluyeDe, setIncluyeDe] = useState<number | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; error: boolean } | null>(null);
  const timerAviso = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [impresora, setImpresora] = useState<EstadoImpresora | null>(null);
  const [impresoraCaja, setImpresoraCaja] = useState<EstadoImpresora | null>(null);
  // `cargar` se declara abajo; el evento llega mucho después del primer render.
  const recargar = useRef<() => void>(() => {});
  const [recargaAvisos, setRecargaAvisos] = useState(0);
  useEventos((e) => {
    if (e.tipo === "hola" || e.tipo === "avisos") setRecargaAvisos((n) => n + 1);
    if (e.tipo === "hola" || e.tipo === "impresora") {
      setImpresora(e.impresora);
      setImpresoraCaja(e.impresoraCaja ?? null);
    }
    if (e.tipo === "empleados") recargar.current();
  }, !!yo);

  const avisar = (texto: string, error = false) => {
    clearTimeout(timerAviso.current);
    setAviso({ texto, error });
    timerAviso.current = setTimeout(() => setAviso(null), error ? 6_000 : 2_000);
  };

  // Estable: el inventario la usa en su efecto de carga.
  const sinSesion = useCallback(() => setYo(null), []);

  const cargar = useCallback(() => {
    fetch("/api/admin", { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401) return setYo(null);
        if (r.status === 403) return setNoEsAdmin(true);
        if (!r.ok) throw new Error();
        const j: { estado: EstadoAdmin; yo: Empleado } = await r.json();
        setEstado(j.estado);
        setYo(j.yo);
        setNoEsAdmin(false);
        setErrorCarga(false);
      })
      .catch(() => setErrorCarga(true));
  }, []);

  useEffect(() => {
    recargar.current = cargar;
    cargar();
  }, [cargar]);

  const hacer: Hacer = async (accion: Accion) => {
    try {
      const r = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accion),
        signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        setEstado(j.estado);
        avisar("Guardado");
        return true;
      }
      if (r.status === 401) setYo(null);
      avisar(j.error ?? `Error ${r.status}`, true);
      return false;
    } catch {
      avisar("Sin conexión con el servidor; no se guardó", true);
      return false;
    }
  };

  const salir = async () => {
    await fetch("/api/sesion", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
    setNoEsAdmin(false);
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

  if (noEsAdmin) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-lg font-semibold">Sólo un administrador puede entrar aquí.</p>
        <button onClick={() => void salir()} className={claseBotonPrincipal}>
          Entrar con otro usuario
        </button>
      </main>
    );
  }

  if (yo === null) {
    return (
      <Entrada
        roles={["admin"]}
        sinNadie="No hay administradores. En la computadora del local: npm run empleados -- agregar admin 123456 Nombre"
        onEntrar={() => cargar()}
      />
    );
  }

  if (!estado || !yo) return <p className="p-6 text-stone-500">Cargando…</p>;

  const bloqueados = estado.empleados.filter((e) => e.activo && e.bloqueado);

  const contar = (categoriaId: number) => {
    const n = estado.productos.filter((p) => p.activo && p.categoriaId === categoriaId).length;
    return `${n} platillo${n === 1 ? "" : "s"}`;
  };

  return (
    <main className="flex flex-1 flex-col">
      <AvisosPantalla recarga={recargaAvisos} />
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-stone-50/85 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 pt-3">
          <span className="firma-neon text-4xl leading-none" aria-hidden>
            Rústico
          </span>
          <h1 className="flex-1">
            <span className="rounded-full bg-[#e7e1da] px-2 py-0.5 font-sans text-xs font-bold uppercase tracking-widest text-[#15110f]">Admin</span>
          </h1>
          <a href="/backstage" className="hidden text-sm text-stone-600 underline decoration-dotted underline-offset-4 sm:inline">
            Backstage
          </a>
          <span className="text-sm text-stone-800">{yo.nombre}</span>
          <button onClick={() => void salir()} className="min-h-11 rounded-xl px-4 text-sm font-semibold ring-1 ring-stone-300 active:bg-stone-200">
            Salir
          </button>
        </div>
        <nav className="mx-auto flex max-w-3xl gap-1 overflow-x-auto px-2 pt-3" role="tablist">
          {PESTANAS.map((p) => (
            <button
              key={p.id}
              role="tab"
              aria-selected={pestana === p.id}
              onClick={() => setPestana(p.id)}
              className={`shrink-0 rounded-t-xl px-4 py-2.5 font-semibold ${
                pestana === p.id ? "bg-superficie text-stone-950 shadow-[inset_0_3px_0_#f472b6]" : "text-stone-600 active:bg-stone-100"
              }`}
            >
              {p.nombre}
            </button>
          ))}
        </nav>
      </header>

      <div className="mx-auto w-full max-w-3xl flex-1 px-4 py-4 pb-12">
        {impresora && (!impresora.configurada || !impresora.ok) && (
          <div className="mb-4">
            <AvisoImpresora impresora={impresora} detalle />
          </div>
        )}
        {impresoraCaja && !impresoraCaja.ok && (
          <div className="mb-4">
            <AvisoImpresora impresora={impresoraCaja} cual="caja" />
          </div>
        )}
        {bloqueados.length > 0 && (
          <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-amber-100 px-4 py-3 text-amber-900 ring-1 ring-amber-300">
            <p className="min-w-0 flex-1">
              <strong>
                {bloqueados.map((e) => e.nombre).join(", ")} {bloqueados.length === 1 ? "está bloqueado" : "están bloqueados"}
              </strong>{" "}
              por equivocarse de PIN 5 veces seguidas. Si no fue {bloqueados.length === 1 ? "esa persona" : "una de ellas"}, alguien está intentando entrar.
            </p>
            {pestana !== "empleados" && (
              <button onClick={() => setPestana("empleados")} className={claseBotonSecundario}>
                Ver en Empleados
              </button>
            )}
          </div>
        )}
        {pestana === "reportes" && <Reportes avisar={avisar} onSinSesion={sinSesion} />}
        {pestana === "historial" && <Historial onSinSesion={sinSesion} />}
        {pestana === "platillos" && <Platillos estado={estado} hacer={hacer} />}
        {pestana === "ticket" && <Ticket estado={estado} hacer={hacer} />}
        {pestana === "impresoras" && <Impresoras estado={estado} hacer={hacer} onSinSesion={sinSesion} />}
        {pestana === "categorias" && (
          <>
            <p className="mb-3 text-sm text-stone-600">
              Así se agrupan los botones en el teléfono del mesero. Usa ▲▼ para ordenarlas. Marca &ldquo;Bebida&rdquo; en las que son bebidas: su
              ticket sale directo en la impresora de caja, no en la de cocina. En &ldquo;Incluye&rdquo; pon lo que va sin costo con cada platillo (fruta y
              café con el almuerzo).
            </p>
            <ListaOrdenable
              items={estado.categorias}
              nombreNuevo="Nueva categoría"
              placeholder="Nueva categoría (p. ej. Bebidas)"
              detalle={contar}
              onGuardar={(id, nombre) => hacer({ accion: "categoria.guardar", id, nombre })}
              onActiva={(id, activa) => void hacer({ accion: "categoria.activa", id, activa })}
              onMover={(id, hacia) => void hacer({ accion: "categoria.mover", id, hacia })}
              bebida={{
                es: (id) => estado.categorias.find((c) => c.id === id)?.esBebida ?? false,
                onCambiar: (id, esBebida) => void hacer({ accion: "categoria.bebida", id, esBebida }),
              }}
              onBorrar={(id) => hacer({ accion: "categoria.borrar", id })}
              extra={(id) => {
                const categoria = estado.categorias.find((c) => c.id === id);
                return categoria && <BotonIncluye categoria={categoria} estado={estado} onAbrir={() => setIncluyeDe(id)} />;
              }}
            />
            {incluyeDe != null && estado.categorias.some((c) => c.id === incluyeDe) && (
              <HojaIncluye
                categoria={estado.categorias.find((c) => c.id === incluyeDe)!}
                estado={estado}
                hacer={hacer}
                onCerrar={() => setIncluyeDe(null)}
              />
            )}
          </>
        )}
        {pestana === "opciones" && <Opciones estado={estado} hacer={hacer} />}
        {pestana === "mesas" && (
          <>
            <p className="mb-3 text-sm text-stone-600">Las mesas que el mesero ve al empezar una comanda, en este orden.</p>
            <ListaOrdenable
              items={estado.mesas}
              nombreNuevo="Nueva mesa"
              placeholder="Nueva mesa (p. ej. Terraza 1)"
              onGuardar={(id, nombre) => hacer({ accion: "mesa.guardar", id, nombre })}
              onActiva={(id, activa) => void hacer({ accion: "mesa.activa", id, activa })}
              onMover={(id, hacia) => void hacer({ accion: "mesa.mover", id, hacia })}
            />
          </>
        )}
        {pestana === "empleados" && <Empleados estado={estado} yo={yo} hacer={hacer} />}
        {pestana === "inventario" && <Inventario avisar={avisar} onSinSesion={sinSesion} />}
      </div>

      {aviso && (
        <div
          role={aviso.error ? "alert" : "status"}
          className={`fixed inset-x-4 bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] z-50 mx-auto max-w-md rounded-2xl px-4 py-3 text-center font-semibold shadow-lg ${
            aviso.error ? "bg-red-700 text-white" : "bg-stone-900 text-stone-50"
          }`}
        >
          {aviso.texto}
        </div>
      )}
    </main>
  );
}
