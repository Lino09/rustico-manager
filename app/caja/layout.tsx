import { metadataDe, viewportDe } from "@/lib/apps";

export const metadata = metadataDe("caja");
export const viewport = viewportDe("caja");

export default function Layout({ children }: LayoutProps<"/caja">) {
  // Tema "Rústico neón" (app/globals.css), como Mesero.
  return <div className="tema-neon flex min-h-full flex-1 flex-col">{children}</div>;
}
