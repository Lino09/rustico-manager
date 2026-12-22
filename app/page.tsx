import Link from "next/link";
import { APPS, metadataDe, viewportDe, type App } from "@/lib/apps";
import { Instalar } from "./instalar";

export const metadata = metadataDe("rustico");
export const viewport = viewportDe("rustico");

const roles: App[] = ["mesero", "cocina", "caja", "admin"];

/** La entrada: el letrero de Rústico y una puerta por sección. Se instala como app ("Rústico"). */
export default function Inicio() {
  return (
    <div className="tema-neon relative flex min-h-full flex-1 flex-col overflow-hidden">
      <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: "url(/fondo-entrada.webp)" }} />
      <div className="absolute inset-0 bg-gradient-to-b from-black/80 via-black/65 to-black/90" />

      <main className="relative mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-[calc(2.5rem+env(safe-area-inset-top,0px))]">
        <header className="text-center">
          <h1>
            {/* En un span: el tema pone su letra de títulos a los h1. */}
            <span className="firma-neon text-8xl leading-tight">Rústico</span>
          </h1>
          <p className="mt-1 text-xs font-bold uppercase tracking-[0.4em] text-[#5eead4] [text-shadow:0_0_10px_rgb(45_212_191/0.6)]">Grill House</p>
        </header>

        <p className="mt-10 text-center text-lg text-stone-700">¿Dónde trabajas hoy?</p>
        <ul className="mt-4 grid grid-cols-2 gap-3">
          {roles.map((r) => (
            <li key={r}>
              <Link
                href={`/${r}`}
                style={{ "--color-app": APPS[r].color } as React.CSSProperties}
                className="flex h-full flex-col items-center gap-2 rounded-3xl bg-[#211a17]/85 px-3 pb-4 pt-5 text-center ring-1 ring-white/10 backdrop-blur-sm transition active:scale-[0.97] active:ring-(--color-app)"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- ícono fijo ya en su tamaño */}
                <img
                  src={`/iconos/${r}-192.png`}
                  alt=""
                  width={72}
                  height={72}
                  className="rounded-[1.25rem] shadow-[0_0_22px_var(--color-app)] ring-1 ring-white/15"
                />
                <span className="text-xl font-bold text-stone-900">{APPS[r].corto}</span>
                <span className="text-xs leading-snug text-stone-500">{APPS[r].descripcion}</span>
              </Link>
            </li>
          ))}
        </ul>

        <div className="mt-auto pt-10">
          <Instalar />
        </div>
      </main>
    </div>
  );
}
