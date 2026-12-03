/** Error que se le explica al usuario tal cual (con su código HTTP y datos extra para la pantalla). */
export class ErrorDeNegocio extends Error {
  constructor(
    message: string,
    public status = 422,
    /** Datos extra para el cliente (se incluyen en la respuesta JSON). */
    public detalle: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
