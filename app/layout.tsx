import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import type * as React from "react";
import { cn } from "../lib/cn";
import "./globals.css";

export const metadata: Metadata = {
    description: "Real-time rocket with procedural fire shader",
    title: {
        default: "Raptor — Rocket Experiment",
        template: "%s | Raptor",
    },
};

export const viewport: Viewport = {
    colorScheme: "dark",
    themeColor: "#0a0a0a",
};

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export default function RootLayout({ children }: React.PropsWithChildren) {
    return (
        <html lang="en" suppressHydrationWarning>
            <body
                className={cn(
                    "min-h-screen bg-background antialiased",
                    inter.className
                )}
            >
                {children}
            </body>
        </html>
    );
}
