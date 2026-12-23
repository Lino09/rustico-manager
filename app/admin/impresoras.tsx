"use client";

import { useState } from "react";
import type { EstadoAdmin } from "@/lib/admin";
import { claseBotonPrincipal, claseBotonSecundario, claseInput, Interruptor, type Hacer } from "./ui";

type Cual = "cocina" | "caja";
type Prueba = { estado: "probando" | "ok" | "error"; texto: string };

/** La IP de cada impresora. Se cambia aquí sin tocar la computadora ni reiniciar. */
export function Impresoras({ estado, hacer, onSinSesion }: { estado: EstadoAdmin; hacer: Hacer; onSinSesion: () => void }) {
  const actual = estado.impresoras;
  const [cocina, setCocina] = useState(actual.cocina);
  const [aparte, setAparte] = useState(actual.caja !== null);
  const [caja, setCaja] = useState(actual.caja ?? "");
  const [guardando, setGuardando] = useState(false);

  const nuevaCaja = aparte ? caja.trim() : null;
  const cambio = cocina.trim() !== actual.cocina || nuevaCaja !== actual.caja;
  const completo = !!cocina.trim() && (!aparte || !!caja.trim());

  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setGuardando(true);
        await hacer({ accion: "impresoras.guardar", cocina: cocina.trim(), caja: nuevaCaja });
        setGuardando(false);
      }}
    >
      <p className="text-sm text-stone-600">
        La IP sale en la hoja de prueba de cada impresora (casi siempre: apagarla y prenderla con el botón FEED apretado). Imprime una prueba antes
        de guardar. Al guardar, lo que esté esperando sale en la impresora nueva.
      </p>

      <section className="rounded-2xl bg-superficie p-4 shadow-sm ring-1 ring-stone-200" aria-label="Impresora de cocina">
        <CampoIp cual="cocina" titulo="Cocina" detalle={aparte ? "Comandas y cambios de mesa." : "Comandas, cuentas y cortes: todo sale aquí."} valor={cocina} onCambiar={setCocina} onSinSesion={onSinSesion} />
      </section>

      <section className="rounded-2xl bg-superficie p-4 shadow-sm ring-1 ring-stone-200" aria-label="Impresora de caja">
        <div className="flex items-center gap-3">
          <span className="flex-1">
            <span className="block font-bold">¿Hay otra impresora en caja?</span>
            <span className="block text-sm text-stone-500">Ahí salen las cuentas, los cortes y las bebidas.</span>
          </span>
          <Interruptor encendido={aparte} si="Sí" no="No" neutral etiqueta="Otra impresora en caja" onClick={() => setAparte(!aparte)} />
        </div>
        {aparte && (
          <div className="mt-4">
            <CampoIp cual="caja" titulo="Caja" valor={caja} onCambiar={setCaja} onSinSesion={onSinSesion} />
          </div>
        )}
      </section>

      <button disabled={!cambio || !completo || guardando} className={`${claseBotonPrincipal} w-full`}>
        {guardando ? "Guardando…" : cambio ? "Guardar" : "Guardado"}
      </button>

      <p className="text-sm text-stone-500">
        Si una impresora cambia de IP sola, deja de imprimir hasta que la corrijas aquí. Para que no cambie, ponle una IP fija en la propia impresora
        (con el programa del fabricante) o resérvala en el módem.
      </p>
    </form>
  );
}

function CampoIp({
  cual,
  titulo,
  detalle,
  valor,
  onCambiar,
  onSinSesion,
}: {
  cual: Cual;
  titulo: string;
  detalle?: string;
  valor: string;
  onCambiar: (v: string) => void;
  onSinSesion: () => void;
}) {
  const [prueba, setPrueba] = useState<Prueba | null>(null);

  const probar = async () => {
    setPrueba({ estado: "probando", texto: "Mandando la prueba…" });
    try {
      const r = await fetch("/api/admin/impresora", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cual, direccion: valor }),
        signal: AbortSignal.timeout(15_000),
      });
      if (r.status === 401) return onSinSesion();
      const j = await r.json().catch(() => ({}));
      setPrueba(r.ok ? { estado: "ok", texto: `Enviada. Revisa que haya salido el papel en ${cual}.` } : { estado: "error", texto: j.error ?? `Error ${r.status}` });
    } catch {
      setPrueba({ estado: "error", texto: "No hubo respuesta; intenta otra vez" });
    }
  };

  return (
    <div>
      <label htmlFor={`ip-${cual}`} className="block font-bold">
        {titulo}
      </label>
      {detalle && <p className="text-sm text-stone-500">{detalle}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          id={`ip-${cual}`}
          value={valor}
          onChange={(e) => {
            onCambiar(e.target.value.replaceAll(",", ".")); // algunos teclados numéricos sólo tienen coma
            setPrueba(null);
          }}
          placeholder="192.168.1.60"
          inputMode="decimal"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className={`${claseInput} min-w-40 flex-1 font-mono`}
        />
        <button type="button" onClick={() => void probar()} disabled={!valor.trim() || prueba?.estado === "probando"} className={claseBotonSecundario}>
          Imprimir prueba
        </button>
      </div>
      {prueba && (
        <p
          role={prueba.estado === "error" ? "alert" : "status"}
          className={`mt-2 text-sm font-semibold ${prueba.estado === "ok" ? "text-green-800" : prueba.estado === "error" ? "text-red-700" : "text-stone-500"}`}
        >
          {prueba.texto}
        </p>
      )}
    </div>
  );
}
