"use client";

import { useState } from "react";
import type { EstadoAdmin } from "@/lib/admin";
import { FECHAS_ESPECIALES, FRASES_GENERALES, MAX_MENSAJE_TICKET, mensajeDelDia } from "@/lib/temporadas";
import { claseBotonPrincipal, Interruptor, type Hacer } from "./ui";

/** Pie de la cuenta impresa: el mensaje del día (fechas especiales) y el mensaje del dueño. */
export function Ticket({ estado, hacer }: { estado: EstadoAdmin; hacer: Hacer }) {
  const t = estado.ticket;
  const [mensaje, setMensaje] = useState(t.mensaje);
  const [fechas, setFechas] = useState(t.fechasEspeciales);
  const [guardando, setGuardando] = useState(false);
  /** Para la vista previa: cada cuenta lleva su frase; "Ver otra" cambia de cuenta de ejemplo. */
  const [ejemplo, setEjemplo] = useState(1);
  const cambio = mensaje.trim() !== t.mensaje || fechas !== t.fechasEspeciales;
  const delDia = mensajeDelDia(t.hoy, t.restaurante, fechas, ejemplo);
  const esEspecial = delDia !== mensajeDelDia(t.hoy, t.restaurante, false, ejemplo);

  return (
    <div className="space-y-5">
      <p className="text-sm text-stone-600">
        Lo que sale al final de la cuenta que se le lleva al cliente, después del total y la propina sugerida.
      </p>

      <section className="rounded-2xl bg-superficie p-4 shadow-sm ring-1 ring-stone-200" aria-label="Mensaje del dueño">
        <label htmlFor="mensaje-ticket" className="block font-bold">
          Tu mensaje
        </label>
        <p className="mb-2 text-sm text-stone-500">Opcional. Por ejemplo: tu Instagram, la clave del WiFi, el horario o una promoción.</p>
        <textarea
          id="mensaje-ticket"
          value={mensaje}
          maxLength={MAX_MENSAJE_TICKET}
          rows={3}
          onChange={(e) => setMensaje(e.target.value)}
          placeholder={"Síguenos en Instagram @rustico\nWiFi: Rustico-Clientes"}
          className="w-full rounded-xl border border-stone-300 bg-superficie px-3 py-3 text-base placeholder:text-stone-400 focus:border-orange-500 focus:outline-none"
        />
        <p className="text-right text-xs text-stone-500">
          {mensaje.length}/{MAX_MENSAJE_TICKET}
        </p>

        <div className="mt-3 flex items-center gap-3">
          <span className="flex-1">
            <span className="block font-bold">Mensajes de fechas especiales</span>
            <span className="block text-sm text-stone-500">Navidad, Día de las Madres, fiestas patrias… Los demás días, una frase al azar de la lista de abajo.</span>
          </span>
          <Interruptor encendido={fechas} si="Sí" no="No" etiqueta="Mensajes de fechas especiales" onClick={() => setFechas(!fechas)} />
        </div>

        <button
          disabled={!cambio || guardando}
          onClick={async () => {
            setGuardando(true);
            await hacer({ accion: "ticket.guardar", mensaje, fechasEspeciales: fechas });
            setGuardando(false);
          }}
          className={`${claseBotonPrincipal} mt-4 w-full`}
        >
          {cambio ? "Guardar" : "Guardado"}
        </button>
      </section>

      <section aria-label="Así se ve hoy">
        <div className="mb-2 flex items-center gap-3">
          <h3 className="flex-1 text-sm font-bold tracking-wide text-stone-500 uppercase">{esEspecial ? "Así sale hoy" : "Así puede salir hoy"}</h3>
          {!esEspecial && (
            <button onClick={() => setEjemplo((n) => n + 1)} className="min-h-10 rounded-lg px-3 text-sm font-semibold text-stone-700 ring-1 ring-stone-300 active:bg-stone-100">
              Ver otra frase
            </button>
          )}
        </div>
        {/* Papel de ticket: claro como el de verdad y de 48 letras de ancho, como la impresora de 80 mm. */}
        <div className="mx-auto w-full max-w-[calc(48ch+2.5rem)] rounded-md bg-[#fbfaf7] px-5 py-4 text-center font-mono text-sm text-[#1c1917] shadow-md">
          <p className="border-t border-dashed border-[#a8a29e] pt-3 font-bold">{delDia}</p>
          {mensaje.trim() && <p className="mt-3 whitespace-pre-line">{mensaje.trim()}</p>}
        </div>
      </section>

      <section className="rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200" aria-label="Frases de los días normales">
        <h3 className="px-4 pt-4 text-sm font-bold tracking-wide text-stone-500 uppercase">Frases de los días normales</h3>
        <p className="px-4 text-sm text-stone-500">Cada cuenta lleva una al azar (si se reimprime, sale la misma).</p>
        <ul className="divide-y divide-stone-100">
          {FRASES_GENERALES.map((g) => (
            <li key={g.tipo} className="px-4 py-3 text-sm">
              <span className="block font-bold">{g.tipo}</span>
              <span className="block text-xs text-stone-500">{g.porQue}</span>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {g.frases.map((f) => (
                  <li key={f}>{f.replaceAll("{r}", t.restaurante)}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200" aria-label="Fechas especiales">
        <h3 className="px-4 pt-4 text-sm font-bold tracking-wide text-stone-500 uppercase">Fechas especiales</h3>
        <ul className="divide-y divide-stone-100">
          {FECHAS_ESPECIALES.map((f) => (
            <li key={f.cuando} className={`flex flex-col gap-x-3 px-4 py-2 text-sm sm:flex-row ${fechas ? "" : "opacity-50"}`}>
              <span className="w-48 shrink-0 text-stone-500">{f.cuando}</span>
              <span>{f.mensaje}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
