export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { iniciarColaImpresion } = await import("./lib/impresion/cola");
    iniciarColaImpresion();
    const { iniciarBarridoCocina } = await import("./lib/cocina");
    iniciarBarridoCocina();
  }
}
