import { connection } from "next/server";
import { listarEmpleados } from "@/lib/auth";

// Para la pantalla de entrada: nombres y roles, nunca el PIN.
export async function GET() {
  await connection();
  return Response.json({ empleados: listarEmpleados() });
}
