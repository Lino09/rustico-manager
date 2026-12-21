import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Backstage · Rústico",
  description: "Consultas a la base y notas para caja",
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <div className="tema-neon flex min-h-full flex-1 flex-col">{children}</div>;
}
