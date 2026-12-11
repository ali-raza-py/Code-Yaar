import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, Check } from "lucide-react";

import { CodeParticleField } from "@/components/motion/code-particle-field";

const HIGHLIGHTS = [
  "Structured, practical courses",
  "Hands-on coding workspaces",
  "Certificates you can verify",
];

/**
 * Full-bleed authentication frame.
 *
 * Left: the Code Yaar brand panel (dark forest, ambient motion).
 * Right: the page form, centred with a comfortable reading width.
 *
 * The panel uses explicit deep-forest colours instead of the light-theme
 * "dark hero" tokens, which are near-white in light mode and made the copy
 * unreadable. On mobile the panel is hidden and the form owns the screen.
 */
export function AuthSplit({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background lg:flex-row">
      <aside className="relative hidden overflow-hidden bg-[#07301e] text-white lg:flex lg:w-[46%]">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="absolute -left-24 -top-24 h-[26rem] w-[26rem] rounded-full bg-emerald-500/20 blur-[110px]" />
          <div className="absolute -bottom-24 -right-16 h-[24rem] w-[24rem] rounded-full bg-emerald-400/15 blur-[120px]" />
          <div
            className="absolute inset-0 opacity-[0.14]"
            style={{
              backgroundImage:
                "radial-gradient(circle at 1px 1px, #ffffff 1px, transparent 0)",
              backgroundSize: "26px 26px",
            }}
          />
          <CodeParticleField density="sparse" />
        </div>

        <div className="relative z-10 flex h-full w-full flex-col p-12 xl:p-16">
          <Link
            href="/"
            className="flex w-fit items-center gap-2.5 rounded-md text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60"
          >
            <Image
              src="/brand/logo-mark.png"
              alt=""
              width={36}
              height={36}
              sizes="36px"
              className="rounded-lg ring-1 ring-white/15"
            />
            <span className="text-base font-semibold tracking-tight">Code Yaar</span>
          </Link>

          <div className="flex max-w-md flex-1 flex-col justify-center">
            <p className="text-[0.7rem] font-semibold uppercase tracking-[0.22em] text-emerald-200/80">
              Founding community
            </p>
            <h2 className="mt-4 text-4xl font-bold leading-[1.08] tracking-tight xl:text-[2.85rem]">
              Build your journey with us.
            </h2>
            <p className="mt-5 text-base leading-relaxed text-emerald-50/75">
              Learn, collaborate, create and grow alongside a community of
              aspiring developers.
            </p>

            <ul className="mt-9 space-y-3.5">
              {HIGHLIGHTS.map((item) => (
                <li key={item} className="flex items-center gap-3 text-sm text-emerald-50/90">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-emerald-400/15 text-emerald-200">
                    <Check className="size-3" strokeWidth={3} aria-hidden="true" />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div className="flex items-center gap-3 text-[0.7rem] font-medium uppercase tracking-[0.22em] text-emerald-100/50">
            <span className="h-px w-8 bg-emerald-100/30" aria-hidden="true" />
            Think. Build. Evolve.
          </div>
        </div>
      </aside>

      <div className="flex min-h-screen flex-1 flex-col lg:w-[54%]">
        <header className="flex items-center justify-between gap-4 px-6 py-5 lg:px-10">
          <Link
            href="/"
            className="flex items-center gap-2 rounded-md lg:hidden"
            aria-label="Code Yaar home"
          >
            <Image
              src="/brand/logo-mark.png"
              alt=""
              width={28}
              height={28}
              sizes="28px"
              className="rounded-md"
            />
            <span className="text-sm font-semibold tracking-tight text-foreground">
              Code Yaar
            </span>
          </Link>

          <Link
            href="/"
            className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Back to home
          </Link>
        </header>

        <main className="flex flex-1 items-center justify-center px-6 pb-12 pt-2 lg:px-10">
          <div className="w-full max-w-[26rem]">{children}</div>
        </main>

        <footer className="px-6 pb-6 text-center text-[0.7rem] text-muted-foreground/70 lg:px-10">
          Code Yaar &middot; Think. Build. Evolve.
        </footer>
      </div>
    </div>
  );
}
