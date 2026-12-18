import { metadataDe, viewportDe } from "@/lib/apps";

export const metadata = metadataDe("mesero");
export const viewport = viewportDe("mesero");

export default function Layout({ children }: LayoutProps<"/mesero">) {
  // Tema "Rústico neón" (app/globals.css): oscuro, con el patrón y la firma del letrero.
  return <div className="tema-neon flex min-h-full flex-1 flex-col">{children}</div>;
}
