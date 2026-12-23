import "@fontsource-variable/inter/index.css";
import "./globals.css";
import Workspace from "@/components/workspace";
export const metadata = {
  title: "RetailPulse · Retail analytics",
  description:
    "Explore a synthetic retail day from PySpark Gold and inspect the pipeline evidence.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(localStorage.getItem('theme')==='dark') document.documentElement.dataset.theme='dark'}catch{}",
          }}
        />
        <Workspace />
        {children}
      </body>
    </html>
  );
}
