"use client";

import { useState } from "react";
import type { EstadoAdmin } from "@/lib/admin";
import {
  DIAS_DEL_MES,
  describirFecha,
  IDEAS_PARA_FRASES,
  LISTAS_DE_FABRICA,
  MAX_DIAS,
  MAX_FRASE,
  MAX_MENSAJE_TICKET,
  MESES,
  mensajeDelDia,
  ORDINAL_DOMINGO,
  ponerNombre,
  type FechaTicket,
  type ListasTicket,
} from "@/lib/temporadas";
import { BotonConfirmar, Campo, claseBotonPrincipal, claseBotonSecundario, claseInput, Hoja, Interruptor, type Hacer } from "./ui";

/** Pie de la cuenta impresa: el mensaje del día (fechas o frase al azar) y el mensaje del dueño. */
export function Ticket({ estado, hacer }: { estado: EstadoAdmin; hacer: Hacer }) {
  const t = estado.ticket;
  const [mensaje, setMensaje] = useState(t.mensaje);
  const [fechas, setFechas] = useState(t.fechasEspeciales);
  const [guardando, setGuardando] = useState(false);
  /** Para la vista previa: cada cuenta lleva su frase; "Ver otra" cambia de cuenta de ejemplo. */
  const [ejemplo, setEjemplo] = useState(1);
  /** Qué se está editando: índice en su lista, o "nueva". */
  const [editandoFecha, setEditandoFecha] = useState<number | "nueva" | null>(null);
  const [editandoFrase, setEditandoFrase] = useState<number | "nueva" | null>(null);

  const cambio = mensaje.trim() !== t.mensaje || fechas !== t.fechasEspeciales;
  const delDia = mensajeDelDia(t.hoy, t.restaurante, t.listas, fechas, ejemplo);
  const esEspecial = delDia !== mensajeDelDia(t.hoy, t.restaurante, t.listas, false, ejemplo);
  const guardarListas = (l: ListasTicket) => hacer({ accion: "ticket.listas", fechas: l.fechas, frases: l.frases });

  return (
    <div className="space-y-5">
      <p className="text-sm text-stone-600">
        Lo que sale al final de la cuenta que se le lleva al cliente, después del total y la propina sugerida: primero el mensaje del día y luego
        el tuyo.
      </p>

      <section className="rounded-2xl bg-superficie p-4 shadow-sm ring-1 ring-stone-200" aria-label="Mensaje del dueño">
        <label htmlFor="mensaje-ticket" className="block font-bold">
          Tu mensaje
        </label>
        <p className="mb-2 text-sm text-stone-500">Opcional; sale en todas las cuentas. Por ejemplo: tu Instagram, la clave del WiFi, el horario o una promoción.</p>
        <textarea
          id="mensaje-ticket"
          value={mensaje}
          maxLength={MAX_MENSAJE_TICKET}
          rows={3}
          onChange={(e) => setMensaje(e.target.value)}
          placeholder={"Síguenos en Instagram @rustico\nWiFi: Rustico-Clientes"}
          className={claseInput}
        />
        <p className="text-right text-xs text-stone-500">
          {mensaje.length}/{MAX_MENSAJE_TICKET}
        </p>

        <div className="mt-3 flex items-center gap-3">
          <span className="flex-1">
            <span className="block font-bold">Mensajes de fechas</span>
            <span className="block text-sm text-stone-500">En las fechas de la lista sale su mensaje. Si lo apagas, todos los días sale una frase al azar.</span>
          </span>
          <Interruptor encendido={fechas} si="Sí" no="No" etiqueta="Mensajes de fechas" onClick={() => setFechas(!fechas)} />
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

      <section className="rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200" aria-label="Fechas">
        <div className="flex items-center gap-3 px-4 pt-4">
          <h3 className="flex-1 text-sm font-bold tracking-wide text-stone-500 uppercase">Fechas ({t.listas.fechas.length})</h3>
          <button onClick={() => setEditandoFecha("nueva")} className={claseBotonSecundario}>
            + Fecha
          </button>
        </div>
        <p className="px-4 text-sm text-stone-500">Toca una para editarla o borrarla.</p>
        <ul className={`mt-2 divide-y divide-stone-100 ${fechas ? "" : "opacity-50"}`}>
          {t.listas.fechas.map((f, i) => (
            <li key={`${f.mes}-${f.dia}-${i}`}>
              <button onClick={() => setEditandoFecha(i)} className="flex w-full flex-col gap-x-3 px-4 py-2.5 text-left text-sm active:bg-stone-100 sm:flex-row">
                <span className="w-56 shrink-0 text-stone-500 first-letter:uppercase">{describirFecha(f)}</span>
                <span>{ponerNombre(f.mensaje, t.restaurante)}</span>
              </button>
            </li>
          ))}
          {t.listas.fechas.length === 0 && <li className="px-4 py-3 text-sm text-stone-500">Sin fechas: todos los días sale una frase al azar.</li>}
        </ul>
      </section>

      <section className="rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200" aria-label="Frases al azar">
        <div className="flex items-center gap-3 px-4 pt-4">
          <h3 className="flex-1 text-sm font-bold tracking-wide text-stone-500 uppercase">Frases al azar ({t.listas.frases.length})</h3>
          <button onClick={() => setEditandoFrase("nueva")} className={claseBotonSecundario}>
            + Frase
          </button>
        </div>
        <p className="px-4 text-sm text-stone-500">Los demás días, cada cuenta lleva una de estas (si se reimprime, sale la misma).</p>
        <ul className="mt-2 divide-y divide-stone-100">
          {t.listas.frases.map((f, i) => (
            <li key={f}>
              <button onClick={() => setEditandoFrase(i)} className="w-full px-4 py-2.5 text-left text-sm active:bg-stone-100">
                {ponerNombre(f, t.restaurante)}
              </button>
            </li>
          ))}
          {t.listas.frases.length === 0 && <li className="px-4 py-3 text-sm text-stone-500">Sin frases: sale &ldquo;¡Gracias por elegir {t.restaurante}!&rdquo;.</li>}
        </ul>
      </section>

      <details className="rounded-2xl bg-superficie p-4 text-sm shadow-sm ring-1 ring-stone-200">
        <summary className="cursor-pointer font-bold">¿Qué frases funcionan?</summary>
        <ul className="mt-2 space-y-2">
          {IDEAS_PARA_FRASES.map((g) => (
            <li key={g.tipo}>
              <span className="font-semibold">{g.tipo}:</span> <span className="text-stone-600">{g.porQue}</span>
            </li>
          ))}
          <li className="text-stone-600">Evita las que presionan con la propina: se sienten como cobro y estropean el final de la visita.</li>
        </ul>
      </details>

      <div className="flex justify-end">
        <BotonConfirmar
          texto="Volver a las de fábrica"
          pregunta="Se borran tus fechas y frases y quedan las que traía el sistema. ¿Seguro?"
          onConfirmar={() => void guardarListas(LISTAS_DE_FABRICA)}
        />
      </div>

      {editandoFecha != null && (
        <EditarFecha
          fecha={editandoFecha === "nueva" ? null : t.listas.fechas[editandoFecha]}
          restaurante={t.restaurante}
          onCerrar={() => setEditandoFecha(null)}
          onGuardar={async (f) => {
            const lista = [...t.listas.fechas];
            if (editandoFecha === "nueva") lista.push(f);
            else lista[editandoFecha] = f;
            if (await guardarListas({ ...t.listas, fechas: lista })) setEditandoFecha(null);
          }}
          onBorrar={
            editandoFecha === "nueva"
              ? undefined
              : async () => {
                  if (await guardarListas({ ...t.listas, fechas: t.listas.fechas.filter((_, i) => i !== editandoFecha) })) setEditandoFecha(null);
                }
          }
        />
      )}
      {editandoFrase != null && (
        <EditarFrase
          frase={editandoFrase === "nueva" ? "" : t.listas.frases[editandoFrase]}
          restaurante={t.restaurante}
          onCerrar={() => setEditandoFrase(null)}
          onGuardar={async (f) => {
            const lista = [...t.listas.frases];
            if (editandoFrase === "nueva") lista.push(f);
            else lista[editandoFrase] = f;
            if (await guardarListas({ ...t.listas, frases: lista })) setEditandoFrase(null);
          }}
          onBorrar={
            editandoFrase === "nueva"
              ? undefined
              : async () => {
                  if (await guardarListas({ ...t.listas, frases: t.listas.frases.filter((_, i) => i !== editandoFrase) })) setEditandoFrase(null);
                }
          }
        />
      )}
    </div>
  );
}

const ayudaNombre = (restaurante: string) => `Escribe {r} y sale el nombre: ${restaurante}. Hasta ${MAX_FRASE} letras (dos renglones del ticket).`;

function EditarFecha({
  fecha,
  restaurante,
  onCerrar,
  onGuardar,
  onBorrar,
}: {
  fecha: FechaTicket | null;
  restaurante: string;
  onCerrar: () => void;
  onGuardar: (f: FechaTicket) => Promise<void>;
  onBorrar?: () => Promise<void>;
}) {
  const [mes, setMes] = useState(fecha?.mes ?? 1);
  const [dia, setDia] = useState(fecha?.dia ?? 1);
  const [dias, setDias] = useState(fecha?.dias ?? 1);
  const [mensaje, setMensaje] = useState(fecha?.mensaje ?? "");
  const [enviando, setEnviando] = useState(false);
  // Al cambiar a un mes más corto, el 31 pasa al último día que sí tiene.
  const diaValido = dia > DIAS_DEL_MES[mes - 1] ? DIAS_DEL_MES[mes - 1] : dia;
  const listo = mensaje.trim().length > 0;

  return (
    <Hoja
      titulo={fecha ? "Editar fecha" : "Nueva fecha"}
      onCerrar={onCerrar}
      pie={
        <>
          {onBorrar && <BotonConfirmar texto="Borrar" pregunta="¿Borrar esta fecha?" onConfirmar={() => void onBorrar()} />}
          <button
            disabled={!listo || enviando}
            onClick={async () => {
              setEnviando(true);
              await onGuardar({ mes, dia: diaValido, dias, mensaje: mensaje.trim() });
              setEnviando(false);
            }}
            className={`${claseBotonPrincipal} flex-1`}
          >
            Guardar
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Campo etiqueta="Mes">
          <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className={claseInput}>
            {MESES.map((m, i) => (
              <option key={m} value={i + 1}>
                {m[0].toUpperCase() + m.slice(1)}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Día">
          <select value={diaValido} onChange={(e) => setDia(Number(e.target.value))} className={claseInput}>
            {Array.from({ length: DIAS_DEL_MES[mes - 1] }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {i + 1}
              </option>
            ))}
            {ORDINAL_DOMINGO.map((o, i) => (
              <option key={o} value={-(i + 1)}>
                {o[0].toUpperCase() + o.slice(1)} domingo
              </option>
            ))}
          </select>
        </Campo>
      </div>
      <Campo etiqueta="¿Cuántos días dura?" ayuda="Por ejemplo, Día de Muertos: del 31 de octubre, 3 días.">
        <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className={claseInput}>
          {Array.from({ length: MAX_DIAS }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              {i === 0 ? "Sólo ese día" : `${i + 1} días`}
            </option>
          ))}
        </select>
      </Campo>
      <Campo etiqueta="Mensaje" ayuda={ayudaNombre(restaurante)}>
        <input value={mensaje} maxLength={MAX_FRASE} onChange={(e) => setMensaje(e.target.value)} placeholder="¡Feliz Día del Padre!" className={claseInput} />
      </Campo>
      <p className="text-sm text-stone-500">
        Sale: <strong>{describirFecha({ mes, dia: diaValido, dias })}</strong>
      </p>
    </Hoja>
  );
}

function EditarFrase({
  frase,
  restaurante,
  onCerrar,
  onGuardar,
  onBorrar,
}: {
  frase: string;
  restaurante: string;
  onCerrar: () => void;
  onGuardar: (f: string) => Promise<void>;
  onBorrar?: () => Promise<void>;
}) {
  const [texto, setTexto] = useState(frase);
  const [enviando, setEnviando] = useState(false);
  return (
    <Hoja
      titulo={frase ? "Editar frase" : "Nueva frase"}
      onCerrar={onCerrar}
      pie={
        <>
          {onBorrar && <BotonConfirmar texto="Borrar" pregunta="¿Borrar esta frase?" onConfirmar={() => void onBorrar()} />}
          <button
            disabled={!texto.trim() || enviando}
            onClick={async () => {
              setEnviando(true);
              await onGuardar(texto.trim());
              setEnviando(false);
            }}
            className={`${claseBotonPrincipal} flex-1`}
          >
            Guardar
          </button>
        </>
      }
    >
      <Campo etiqueta="Frase" ayuda={ayudaNombre(restaurante)}>
        <input autoFocus value={texto} maxLength={MAX_FRASE} onChange={(e) => setTexto(e.target.value)} placeholder="Aquí siempre tienes mesa." className={claseInput} />
      </Campo>
    </Hoja>
  );
}
