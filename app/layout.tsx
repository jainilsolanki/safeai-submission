import type { Metadata } from "next";
import "./styles.css";
export const metadata: Metadata = { title: "Service usage", description: "Daily service reliability and cost" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
