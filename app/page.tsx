import Link from "next/link";

const roles = [
  { href: "/mesero", nombre: "Mesero", listo: true },
  { href: "/cocina", nombre: "Cocina", listo: true },
  { href: "/caja", nombre: "Caja", listo: true },
  { href: "/admin", nombre: "Admin", listo: true },
];

export default function Inicio() {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-10">
      <h1 className="text-3xl font-bold">Comandas</h1>
      <p className="mt-1 text-stone-500">¿Quién eres?</p>
      <ul className="mt-8 grid grid-cols-2 gap-3">
        {roles.map((r) =>
          r.listo ? (
            <li key={r.nombre}>
              <Link
                href={r.href}
                className="flex h-24 items-center justify-center rounded-2xl bg-stone-900 text-xl font-semibold text-white active:bg-stone-700"
              >
                {r.nombre}
              </Link>
            </li>
          ) : (
            <li
              key={r.nombre}
              className="flex h-24 flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 text-stone-400"
            >
              <span className="text-xl font-semibold">{r.nombre}</span>
              <span className="text-xs">próximamente</span>
            </li>
          ),
        )}
      </ul>
    </main>
  );
}
