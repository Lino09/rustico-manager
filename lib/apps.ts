import type { Metadata, MetadataRoute, Viewport } from "next";

// Cada sección se instala en el teléfono o la pantalla como su propia app, con
// su ícono y color (originales en diseno/iconos/, tamaños en public/iconos/).
// La página principal también: "Rústico", desde la que se entra a cualquier sección.
export type App = "mesero" | "cocina" | "caja" | "admin";
type Instalable = App | "rustico";

type Descriptor = {
  corto: string;
  descripcion: string;
  color: string; // fondo del ícono: pantalla de arranque (y barra de estado si no hay `barra`)
  barra?: string; // barra de estado del teléfono, si el tema de la app es otro (el neón es oscuro)
  orientacion: MetadataRoute.Manifest["orientation"];
};

export const APPS: Record<App, Descriptor> = {
  mesero: { corto: "Mesero", descripcion: "Tomar pedidos en las mesas", color: "#df4a05", barra: "#15110f", orientacion: "portrait" },
  cocina: { corto: "Cocina", descripcion: "Comandas para preparar", color: "#a81012", orientacion: "any" },
  caja: { corto: "Caja", descripcion: "Cobrar y hacer el corte", color: "#026631", barra: "#15110f", orientacion: "any" },
  admin: { corto: "Admin", descripcion: "Menú, mesas, empleados e inventario", color: "#100c0c", barra: "#15110f", orientacion: "any" },
};

const INICIO: Descriptor = {
  corto: "Rústico",
  descripcion: "Mesero, cocina, caja y admin de Rústico",
  color: "#15110f",
  orientacion: "any",
};

const descriptor = (app: Instalable) => (app === "rustico" ? INICIO : APPS[app]);
const nombre = (app: Instalable) => (app === "rustico" ? "Rústico" : `${APPS[app].corto} · Rústico`);
const ruta = (app: Instalable) => (app === "rustico" ? "/" : `/${app}`);
const icono = (app: Instalable, tam: number | "adaptable-512") => `/iconos/${app}-${tam}.png`;
/** Dónde se sirve el manifiesto: el de la página principal no puede ir en /manifest.webmanifest (lo reclama Next). */
const urlManifiesto = (app: Instalable) => (app === "rustico" ? "/rustico.webmanifest" : `/${app}/manifest.webmanifest`);

export function manifiesto(app: Instalable): MetadataRoute.Manifest {
  const d = descriptor(app);
  return {
    // id = start_url: el mesero ya instalado con el manifiesto anterior (start_url
    // /mesero) se reconoce como la misma app y sólo se le actualiza el ícono.
    // La principal abarca todo ("/"): al tocar una sección se abre dentro de la misma app.
    id: ruta(app),
    name: nombre(app),
    short_name: d.corto,
    description: d.descripcion,
    start_url: ruta(app),
    scope: ruta(app),
    display: "standalone",
    orientation: d.orientacion,
    background_color: d.color,
    theme_color: d.color,
    lang: "es-MX",
    icons: [
      { src: icono(app, 192), sizes: "192x192", type: "image/png", purpose: "any" },
      { src: icono(app, 512), sizes: "512x512", type: "image/png", purpose: "any" },
      { src: icono(app, "adaptable-512"), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

export function respuestaManifiesto(app: Instalable) {
  return new Response(JSON.stringify(manifiesto(app)), {
    headers: { "content-type": "application/manifest+json; charset=utf-8" },
  });
}

export function metadataDe(app: Instalable): Metadata {
  return {
    title: nombre(app),
    description: descriptor(app).descripcion,
    manifest: urlManifiesto(app),
    icons: {
      icon: [
        { url: icono(app, 32), sizes: "32x32", type: "image/png" },
        { url: icono(app, 192), sizes: "192x192", type: "image/png" },
      ],
      apple: { url: icono(app, 180), sizes: "180x180" },
    },
    appleWebApp: { capable: true, title: descriptor(app).corto },
  };
}

export function viewportDe(app: Instalable): Viewport {
  const d = descriptor(app);
  return { themeColor: d.barra ?? d.color };
}
