import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Holly Jolly Quiz Night",
  description: "みんなで楽しむクリスマスクイズ大会"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ja"><body>{children}</body></html>;
}
