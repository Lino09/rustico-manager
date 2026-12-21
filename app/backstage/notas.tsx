"use client";

import { useState } from "react";
import { MAX_NOTA, type EstadoBackstage, type NotaCaja } from "@/lib/backstage-tipos";
import { hora } from "@/lib/formato";
import { claseBotonPrincipal, claseInput } from "../admin/ui";

export type EnviarNota = (n: { texto: string; paraEmpleadoId: number | null; imprimir: boolean }) => Promise<string | null>;

function Estado({ n, zona }: { n: NotaCaja; zona: string }) {
  if (n.leidaEn)
    return (
      <span className="text-emerald-700">
        Enterado: {n.leidaPor ?? "—"} a las {hora(n.leidaEn, zona)}
      </span>
    );
  return <span className="font-semibold text-amber-700">En pantalla de caja, sin leer</span>;
}

export function Notas({ estado, enviar }: { estado: EstadoBackstage; enviar: EnviarNota }) {
  const [texto, setTexto] = useState("");
  const [para, setPara] = useState("");
  const [imprimir, setImprimir] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<{ texto: string; error: boolean } | null>(null);

  const mandar = async () => {
    setEnviando(true);
    setMensaje(null);
    const error = await enviar({ texto: texto.trim(), paraEmpleadoId: para ? Number(para) : null, imprimir });
    setEnviando(false);
    if (error) return setMensaje({ texto: error, error: true });
    setTexto("");
    setMensaje({ texto: imprimir ? "Enviada: ya está en la pantalla de caja y se está imprimiendo." : "Enviada: ya está en la pantalla de caja.", error: false });
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void mandar();
        }}
        className="space-y-3 rounded-2xl bg-superficie p-4 ring-1 ring-stone-200"
      >
        <p className="text-sm text-stone-600">
          Sale arriba en la pantalla de Caja, en amarillo, hasta que alguien toque &quot;Enterado&quot;. Aquí ves quién la leyó y cuándo.
        </p>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold">Nota</span>
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            maxLength={MAX_NOTA}
            rows={3}
            placeholder="Ej.: Se acabó el cambio de $500, cobren con tarjeta si se puede"
            className={claseInput}
          />
          <span className="block text-right text-xs text-stone-500">
            {texto.length}/{MAX_NOTA}
          </span>
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[12rem] flex-1">
            <span className="mb-1 block text-sm font-semibold">Para</span>
            <select value={para} onChange={(e) => setPara(e.target.value)} className={claseInput}>
              <option value="">Todas las cajas</option>
              {estado.cajeros.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nombre}
                  {e.rol === "admin" ? " (admin)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-h-12 items-center gap-2 text-sm">
            <input type="checkbox" checked={imprimir} onChange={(e) => setImprimir(e.target.checked)} className="h-5 w-5" />
            Imprimir también en caja
          </label>
          <button type="submit" disabled={enviando || !texto.trim()} className={claseBotonPrincipal}>
            {enviando ? "Enviando…" : "Enviar"}
          </button>
        </div>
        {mensaje && (
          <p role={mensaje.error ? "alert" : "status"} className={`text-sm font-semibold ${mensaje.error ? "text-red-700" : "text-emerald-700"}`}>
            {mensaje.texto}
          </p>
        )}
      </form>

      <section aria-label="Notas enviadas" className="space-y-2">
        <h2 className="font-bold">Últimas notas</h2>
        {estado.notas.length === 0 ? (
          <p className="text-stone-500">Todavía no se ha mandado ninguna.</p>
        ) : (
          <ul className="divide-y divide-stone-100 rounded-2xl bg-superficie ring-1 ring-stone-200">
            {estado.notas.map((n) => (
              <li key={n.id} className="space-y-0.5 px-4 py-3">
                <p className="whitespace-pre-wrap font-medium">{n.texto}</p>
                <p className="text-xs text-stone-500">
                  {hora(n.creadaEn, estado.zona)} · {n.de} → {n.para?.nombre ?? "todas las cajas"}
                  {n.imprimir ? " · impresa" : ""} · <Estado n={n} zona={estado.zona} />
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
