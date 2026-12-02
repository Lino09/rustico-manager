import "server-only";

/**
 * Defensa contra peticiones de otras páginas (CSRF) para endpoints que escriben.
 * - Exige JSON: un formulario o un fetch "simple" de otro sitio no puede mandar
 *   application/json sin pasar por CORS, que este servidor no permite.
 * - Si el navegador manda Origin, debe ser este mismo host.
 * Devuelve una respuesta de error, o null si la petición es aceptable.
 */
export function rechazarPeticionAjena(request: Request): Response | null {
  const tipo = request.headers.get("content-type") ?? "";
  if (!tipo.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "Se esperaba JSON" }, { status: 415 });
  }
  const origen = request.headers.get("origin");
  if (origen) {
    let hostOrigen: string;
    try {
      hostOrigen = new URL(origen).host;
    } catch {
      return Response.json({ error: "Origen inválido" }, { status: 403 });
    }
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (hostOrigen !== host) return Response.json({ error: "Origen no permitido" }, { status: 403 });
  }
  return null;
}

/** ¿La petición llegó por HTTPS (directo o detrás de un proxy)? Para la cookie `secure`. */
export function esHttps(request: Request): boolean {
  const proto = request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "");
  return proto.split(",")[0].trim() === "https";
}
