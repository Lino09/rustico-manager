import { metadataDe, viewportDe } from "@/lib/apps";

export const metadata = metadataDe("admin");
export const viewport = viewportDe("admin");

export default function Layout({ children }: LayoutProps<"/admin">) {
  return children;
}
