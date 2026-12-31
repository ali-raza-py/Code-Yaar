"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bell, BookOpen, ChevronDown, Home, Search, Award, LogOut, UserRound } from "lucide-react";
import { notifications as notificationsApi, type AppNotification } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

const links = [
  { href: "/dashboard", label: "Home", Icon: Home },
  { href: "/learn", label: "Learn", Icon: BookOpen },
  { href: "/certificates", label: "Certifications", Icon: Award },
];

export function GlobalNavbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, profile, signOut } = useAuth();
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<"profile" | "notifications" | null>(null);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [noticeError, setNoticeError] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const name = user?.first_name || user?.username || "Your account";

  useEffect(() => {
    if (!user) return;
    let active = true;
    notificationsApi.list({ page_size: 5 }).then((result) => {
      if (!active) return;
      setItems(result.results);
      setUnread(result.unread_count);
    }).catch(() => {
      if (active) setNoticeError(true);
    });
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = query.trim();
    router.push(value ? `/learn?view=courses&q=${encodeURIComponent(value)}` : "/learn");
    setQuery("");
  };

  const openNotification = async (item: AppNotification) => {
    if (item.unread) {
      try {
        await notificationsApi.markRead(item.id);
        setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, unread: false } : entry));
        setUnread((current) => Math.max(0, current - 1));
      } catch { /* The destination remains usable when read status cannot save. */ }
    }
    setMenu(null);
    if (item.link) router.push(item.link);
  };

  return (
    <header ref={rootRef} className="sticky top-0 z-50 border-b border-border bg-background/95 shadow-[0_1px_2px_rgba(15,23,42,0.04)] backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-2 px-3 sm:px-5 lg:px-7">
        <Link href="/dashboard" aria-label="Code Yaar home" className="flex shrink-0 items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="relative h-8 w-8"><Image src="/brand/logo-mark.png" alt="" fill sizes="32px" className="object-contain" priority /></span>
          <span className="hidden text-base font-bold tracking-tight text-foreground sm:inline">Code Yaar</span>
        </Link>

        <nav aria-label="Main navigation" className="ml-2 flex min-w-0 items-center gap-0.5 rounded-full bg-muted/70 p-1 sm:ml-5 sm:gap-1">
          {links.map(({ href, label, Icon }) => {
            const active = href === "/learn" ? pathname.startsWith("/learn") : pathname === href;
            return <Link key={href} href={href} aria-current={active ? "page" : undefined} className={cn("flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors sm:px-4 sm:text-sm", active ? "bg-foreground text-background shadow-sm" : "text-muted-foreground hover:bg-background hover:text-foreground")}><Icon aria-hidden="true" className="h-4 w-4 sm:hidden" /><span>{label}</span></Link>;
          })}
        </nav>

        <form onSubmit={submitSearch} role="search" className="ml-auto hidden w-full max-w-[250px] items-center gap-2 rounded-full border border-border bg-background px-3 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 md:flex">
          <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input aria-label="Search courses" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search courses" className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
          <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Enter</kbd>
        </form>

        <div className="relative ml-1 flex shrink-0 items-center gap-1 sm:gap-2">
          <button type="button" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} aria-expanded={menu === "notifications"} onClick={() => setMenu(menu === "notifications" ? null : "notifications")} className="relative flex h-10 w-10 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Bell aria-hidden="true" className="h-5 w-5" />{unread > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-600 ring-2 ring-background" />}
          </button>
          <button type="button" aria-label="Account menu" aria-expanded={menu === "profile"} onClick={() => setMenu(menu === "profile" ? null : "profile")} className="flex h-10 items-center gap-1 rounded-full pl-1 pr-1.5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Avatar src={profile?.avatar} name={name} username={user?.username} size={32} />
            <ChevronDown aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
          </button>

          {menu === "profile" && <div className="absolute right-0 top-12 z-50 w-56 rounded-xl border border-border bg-background p-2 shadow-xl">
            <div className="border-b border-border px-3 py-2"><p className="truncate text-sm font-semibold">{name}</p><p className="truncate text-xs text-muted-foreground">@{user?.username}</p></div>
            <Link onClick={() => setMenu(null)} href="/profile" className="mt-1 flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-muted"><UserRound className="h-4 w-4" />My profile</Link>
            <button onClick={async () => { await signOut(); router.push("/"); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-destructive hover:bg-destructive/10"><LogOut className="h-4 w-4" />Sign out</button>
          </div>}

          {menu === "notifications" && <section aria-label="Recent notifications" className="absolute right-0 top-12 z-50 w-[min(22rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-border bg-background shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">Notifications</h2>{unread > 0 && <span className="text-xs text-muted-foreground">{unread} unread</span>}</div>
            {noticeError ? <p className="px-4 py-5 text-sm text-muted-foreground">Notifications are unavailable right now.</p> : items.length ? <ul className="max-h-80 overflow-y-auto">{items.map((item) => <li key={item.id}><button onClick={() => void openNotification(item)} className="flex w-full gap-3 border-b border-border/70 px-4 py-3 text-left last:border-0 hover:bg-muted/60"><span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", item.unread ? "bg-primary" : "bg-transparent")} /><span className="min-w-0"><span className="block text-sm font-medium">{item.title}</span><span className="mt-0.5 block line-clamp-2 text-xs text-muted-foreground">{item.body}</span></span></button></li>)}</ul> : <p className="px-4 py-5 text-sm text-muted-foreground">You’re all caught up.</p>}
          </section>}
        </div>
      </div>
    </header>
  );
}
