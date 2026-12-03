import { metadataDe, viewportDe } from "@/lib/apps";

export const metadata = metadataDe("cocina");
export const viewport = viewportDe("cocina");

export default function Layout({ children }: LayoutProps<"/cocina">) {
  return children;
}
