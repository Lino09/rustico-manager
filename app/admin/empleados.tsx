"use client";

import { useState } from "react";
import type { AdminEmpleado, EstadoAdmin } from "@/lib/admin";
import type { Empleado } from "../mesero/almacen";
import { BotonConfirmar, Campo, claseBotonPrincipal, claseBotonSecundario, claseInput, Hoja, type Hacer } from "./ui";

type Rol = AdminEmpleado["rol"];
const ROLES: { rol: Rol; nombre: string; ayuda: string }[] = [
  { rol: "mesero", nombre: "Mesero", ayuda: "Toma pedidos en su teléfono" },
  { rol: "cocina", nombre: "Cocina", ayuda: "Pantalla de cocina" },
  { rol: "caja", nombre: "Caja", ayuda: "Cobra y toma pedidos" },
  { rol: "admin", nombre: "Admin", ayuda: "Todo, incluida esta pantalla" },
];
const nombreRol = (r: Rol) => ROLES.find((x) => x.rol === r)?.nombre ?? r;

export function Empleados({ estado, yo, hacer }: { estado: EstadoAdmin; yo: Empleado; hacer: Hacer }) {
  const [editando, setEditando] = useState<AdminEmpleado | "nuevo" | null>(null);

  return (
    <section>
      <div className="flex items-start gap-3">
        <p className="flex-1 text-sm text-stone-600">Cada quien entra con su nombre y su PIN. Nadie más ve los PIN, ni tú.</p>
        <button onClick={() => setEditando("nuevo")} className={`${claseBotonPrincipal} shrink-0`}>
          + Empleado
        </button>
      </div>
      <ul className="mt-4 divide-y divide-stone-100 rounded-2xl bg-superficie shadow-sm ring-1 ring-stone-200">
        {estado.empleados.map((e) => (
          <li key={e.id}>
            <button onClick={() => setEditando(e)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-stone-50" aria-label={`Editar ${e.nombre}`}>
              <span className={`flex-1 font-semibold ${e.activo ? "" : "text-stone-400 line-through"}`}>
                {e.nombre}
                {e.id === yo.id && <span className="ml-2 text-xs font-normal text-stone-500">(tú)</span>}
              </span>
              {e.bloqueado && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Bloqueado</span>}
              <span className="rounded-full bg-stone-100 px-3 py-1 text-sm text-stone-700">{nombreRol(e.rol)}</span>
            </button>
          </li>
        ))}
      </ul>
      {editando && (
        <FormEmpleado
          key={editando === "nuevo" ? "nuevo" : editando.id}
          empleado={editando === "nuevo" ? null : editando}
          esYo={editando !== "nuevo" && editando.id === yo.id}
          hacer={hacer}
          onCerrar={() => setEditando(null)}
        />
      )}
    </section>
  );
}

function FormEmpleado({
  empleado,
  esYo,
  hacer,
  onCerrar,
}: {
  empleado: AdminEmpleado | null;
  esYo: boolean;
  hacer: Hacer;
  onCerrar: () => void;
}) {
  const [nombre, setNombre] = useState(empleado?.nombre ?? "");
  const [rol, setRol] = useState<Rol>(empleado?.rol ?? "mesero");
  const [pin, setPin] = useState("");
  const pinValido = /^\d{6}$/.test(pin);
  const valido = nombre.trim() !== "" && (empleado ? pin === "" || pinValido : pinValido);

  async function guardar() {
    if (valido && (await hacer({ accion: "empleado.guardar", id: empleado?.id, nombre, rol, pin: pin || undefined }))) onCerrar();
  }

  return (
    <Hoja
      titulo={empleado ? empleado.nombre : "Nuevo empleado"}
      onCerrar={onCerrar}
      pie={
        <>
          {empleado && !esYo && empleado.activo && (
            <BotonConfirmar
              texto="Dar de baja"
              pregunta={`${empleado.nombre} ya no podrá entrar. Sus comandas se conservan.`}
              onConfirmar={async () => {
                if (await hacer({ accion: "empleado.activo", id: empleado.id, activo: false })) onCerrar();
              }}
            />
          )}
          {empleado && !empleado.activo && (
            <button
              onClick={async () => {
                if (await hacer({ accion: "empleado.activo", id: empleado.id, activo: true })) onCerrar();
              }}
              className={claseBotonSecundario}
            >
              Reactivar
            </button>
          )}
          <span className="flex-1" />
          <button onClick={onCerrar} className={claseBotonSecundario}>
            Cancelar
          </button>
          <button onClick={() => void guardar()} disabled={!valido} className={claseBotonPrincipal}>
            Guardar
          </button>
        </>
      }
    >
      {empleado?.bloqueado && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <p>
            <strong>Bloqueado:</strong> se equivocaron de PIN 5 veces seguidas con su nombre. Si fue {empleado.nombre}, desbloquéalo. Si no, alguien
            está intentando entrar: mejor ponle un PIN nuevo abajo (eso también lo desbloquea).
          </p>
          <button
            onClick={async () => {
              if (await hacer({ accion: "empleado.desbloquear", id: empleado.id })) onCerrar();
            }}
            className={`${claseBotonSecundario} mt-2`}
          >
            Desbloquear
          </button>
        </div>
      )}
      <Campo etiqueta="Nombre" ayuda="Como aparece en la pantalla de entrada y en las comandas.">
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} className={claseInput} autoFocus={!empleado} />
      </Campo>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-stone-700">Puesto</legend>
        <div className="grid grid-cols-2 gap-2">
          {ROLES.map((r) => (
            <button
              key={r.rol}
              role="radio"
              aria-checked={rol === r.rol}
              onClick={() => setRol(r.rol)}
              className={`rounded-xl px-3 py-2 text-left ring-1 ${rol === r.rol ? "bg-stone-900 text-stone-50 ring-stone-900" : "ring-stone-300 active:bg-stone-100"}`}
            >
              <span className="block font-semibold">{r.nombre}</span>
              <span className={`block text-xs ${rol === r.rol ? "text-stone-50/75" : "text-stone-500"}`}>{r.ayuda}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <Campo
        etiqueta={empleado ? "PIN nuevo" : "PIN"}
        ayuda={empleado ? "Déjalo vacío para no cambiarlo. Si lo cambias, se le cierra la sesión en su teléfono." : "6 números. Díselo en persona."}
      >
        <input
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="off"
          placeholder={empleado ? "Sin cambio" : "123456"}
          className={`${claseInput} tracking-widest ${pin && !pinValido ? "border-red-500" : ""}`}
        />
      </Campo>
    </Hoja>
  );
}
