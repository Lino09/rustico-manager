import { metadataDe, viewportDe } from "@/lib/apps";

export const metadata = metadataDe("admin");
export const viewport = viewportDe("admin");

export default function Layout({ children }: LayoutProps<"/admin">) {
  // Tema "Rústico neón" (app/globals.css), como Mesero y Caja.
  return <div className="tema-neon flex min-h-full flex-1 flex-col">{children}</div>;
}
