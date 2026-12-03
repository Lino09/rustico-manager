import { metadataDe, viewportDe } from "@/lib/apps";

export const metadata = metadataDe("caja");
export const viewport = viewportDe("caja");

export default function Layout({ children }: LayoutProps<"/caja">) {
  return children;
}
