import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Geist, Yellowtail } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});
// Títulos y la firma "Rústico" (como el letrero de neón) del tema de las apps.
const titulos = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"] });
const firma = Yellowtail({ variable: "--font-yellowtail", subsets: ["latin"], weight: "400" });

export const metadata: Metadata = {
  title: "Rústico",
  description: "Comandas de Rústico",
  icons: { icon: "/iconos/rustico-32.png" },
};

export const viewport: Viewport = {
  themeColor: "#15110f",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${geistSans.variable} ${titulos.variable} ${firma.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
