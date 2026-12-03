import Link from "next/link";
import { APPS, type App } from "@/lib/apps";

const roles: App[] = ["mesero", "cocina", "caja", "admin"];

export default function Inicio() {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-10">
      <h1 className="text-3xl font-bold">Comandas</h1>
      <p className="mt-1 text-stone-500">¿Quién eres?</p>
      <ul className="mt-8 grid grid-cols-2 gap-3">
        {roles.map((r) => (
          <li key={r}>
            <Link
              href={`/${r}`}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-stone-900 py-4 text-xl font-semibold text-white active:bg-stone-700"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- ícono fijo ya en su tamaño */}
              <img src={`/iconos/${r}-192.png`} alt="" width={64} height={64} className="rounded-2xl" />
              {APPS[r].corto}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
