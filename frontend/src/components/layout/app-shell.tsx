"use client";

import { Suspense, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { GlobalNavbar } from "@/components/layout/global-navbar";
import { BadgeToastProvider } from "@/components/notifications/badge-toast";

const LEARN_SIDEBAR_ROUTES = new Set(["/learn", "/learn/practicals"]);

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const showLearnSidebar = LEARN_SIDEBAR_ROUTES.has(pathname);
  const focusedCourseWorkspace = /^\/learn\/[^/]+\/?$/.test(pathname);
  const [collapsed, setCollapsed] = useState(false);
  const toggle = () => setCollapsed((value) => !value);

  return (
    <BadgeToastProvider>
      <div className="flex min-h-dvh flex-col bg-background">
        {!focusedCourseWorkspace && <GlobalNavbar />}
        {showLearnSidebar && <Suspense fallback={null}><AppSidebar collapsed={collapsed} onToggle={toggle} /></Suspense>}
        <div className={`flex min-h-0 flex-1 flex-col ${showLearnSidebar ? "pt-14 md:pt-0" : ""} ${showLearnSidebar && !collapsed ? "md:pl-[272px]" : ""}`}>
          <main className="min-h-0 flex-1"><Suspense fallback={null}>{children}</Suspense></main>
        </div>
      </div>
    </BadgeToastProvider>
  );
}
