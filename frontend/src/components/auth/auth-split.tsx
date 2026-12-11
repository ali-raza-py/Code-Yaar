import type { ReactNode } from "react";

export function AuthSplit({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid w-full max-w-5xl items-center gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,28rem)]">
      {children}
    </div>
  );
}
