import { metadataDe, viewportDe } from "@/lib/apps";

export const metadata = metadataDe("mesero");
export const viewport = viewportDe("mesero");

export default function Layout({ children }: LayoutProps<"/mesero">) {
  return children;
}
