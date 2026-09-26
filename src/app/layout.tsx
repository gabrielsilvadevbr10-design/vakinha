import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Amora — Ajude a Vencer o Câncer | Doação via PIX",
  description: "Campanha solidária para o tratamento da Amora, uma gata laranja de 4 anos diagnosticada com câncer. Doe com segurança via PIX.",
  keywords: ["Amora", "doação", "PIX", "gato", "câncer", "campanha solidária", "ONG"],
  authors: [{ name: "ONG Parceira Amora" }],
  icons: {
    icon: "/favicon.ico",
  },
  openGraph: {
    title: "Ajude a Amora a Vencer o Câncer",
    description: "Amora tem câncer e precisa de tratamento. Cada ajuda conta.",
    url: "https://amora-campanha.org",
    siteName: "Campanha Amora",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Ajude a Amora a Vencer o Câncer",
    description: "Amora tem câncer e precisa de tratamento. Cada ajuda conta.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}
