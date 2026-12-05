"use client";

import type { EstadoImpresora } from "@/lib/eventos-tipos";

/**
 * Para caja y admin: avisa si los tickets de cocina no están saliendo en papel. Si cocina
 * trabaja sólo con tickets (sin ver la pantalla), sin impresora no se entera de los pedidos.
 * `cual = "caja"`: la impresora de caja (cuentas y cortes), si hay una aparte.
 */
export function AvisoImpresora({
  impresora,
  detalle = false,
  cual = "cocina",
}: {
  impresora: EstadoImpresora | null | undefined;
  detalle?: boolean;
  cual?: "cocina" | "caja";
}) {
  if (!impresora) return null;
  if (cual === "caja") {
    if (impresora.ok) return null;
    return (
      <div role="alert" className="rounded-xl bg-amber-400 px-4 py-3 text-sm font-semibold text-amber-950">
        La impresora de caja no está imprimiendo. Las cuentas y los cortes esperan y saldrán solos al arreglarla.
        {impresora.error && <span className="block font-normal">({impresora.error})</span>}
      </div>
    );
  }
  if (!impresora.configurada) {
    return (
      <div role="alert" className="rounded-xl bg-amber-100 px-4 py-3 text-sm text-amber-950 ring-1 ring-amber-300">
        <strong className="block">No hay impresora conectada.</strong>
        Las comandas sólo aparecen en la pantalla de cocina. Si cocina no la está viendo, hay que avisarle de viva voz.
        {detalle && (
          <span className="mt-1 block text-xs">
            Para conectarla, en el servidor pon <code className="font-mono">PRINTER_URL=tcp://IP-de-la-impresora:9100</code> en{" "}
            <code className="font-mono">.env.production</code> y reinicia el servicio.
          </span>
        )}
      </div>
    );
  }
  if (!impresora.ok) {
    return (
      <div role="alert" className="rounded-xl bg-amber-400 px-4 py-3 text-sm font-semibold text-amber-950">
        La impresora de cocina no está imprimiendo. Los tickets esperan y saldrán solos al arreglarla; mientras, avisen en cocina.
        {impresora.error && <span className="block font-normal">({impresora.error})</span>}
      </div>
    );
  }
  return null;
}
