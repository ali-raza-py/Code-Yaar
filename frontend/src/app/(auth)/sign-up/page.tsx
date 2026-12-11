"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ArrowRight, Check, MailCheck, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { FormError, FormField } from "@/components/auth/form-field";
import { RedirectIfAuthenticated } from "@/components/auth/require-auth";
import { AuthSplit } from "@/components/auth/auth-split";
import { useTheme } from "@/hooks/use-theme";
import { sendResend } from "@/lib/api";

interface FormState {
  full_name: string;
  username: string;
  email: string;
  password: string;
  confirm_password: string;
  terms: boolean;
}

const EMPTY: FormState = {
  full_name: "",
  username: "",
  email: "",
  password: "",
  confirm_password: "",
  terms: false,
};

const PASSWORD_REQUIREMENTS = [
  { label: "At least 8 characters", test: (p: string) => p.length >= 8 },
  { label: "One uppercase letter", test: (p: string) => /[A-Z]/.test(p) },
  { label: "One lowercase letter", test: (p: string) => /[a-z]/.test(p) },
  { label: "One number", test: (p: string) => /[0-9]/.test(p) },
];

const STRENGTH_LABELS = ["Too weak", "Weak", "Fair", "Good", "Strong"];

export default function SignUpPage() {
  const { setTheme } = useTheme();
  const { signUp } = useAuth();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string[]> | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<{ email: string; verificationSent: boolean } | null>(null);
  const [resend, setResend] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  // Match the OS theme on mount (no flash).
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    if (media.matches) setTheme("dark");
  }, [setTheme]);

  const update = useCallback(
    (field: keyof FormState) => (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value;
      setForm((current) => ({ ...current, [field]: value }));
      if (errors?.[field]) {
        setErrors((current) => ({ ...current, [field]: [] }));
      }
    },
    [errors],
  );

  const strength = PASSWORD_REQUIREMENTS.filter((req) => req.test(form.password)).length;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    setError(null);
    setErrors(undefined);

    if (form.password !== form.confirm_password) {
      setErrors({ confirm_password: ["Passwords do not match."] });
      return;
    }
    if (!form.full_name.trim()) {
      setErrors({ full_name: ["Enter your full name."] });
      return;
    }
    if (!form.terms) {
      setErrors({ terms: ["Please agree to the Terms and Privacy Policy."] });
      return;
    }

    setSubmitting(true);
    const result = await signUp({
      full_name: form.full_name.trim(),
      username: form.username.trim(),
      email: form.email.trim(),
      password: form.password,
      confirm_password: form.confirm_password,
    });
    setSubmitting(false);

    if (result.error) {
      setError(result.error);
      setErrors(result.fieldErrors);
      return;
    }

    setCreated({
      email: form.email.trim(),
      verificationSent: result.verificationEmailSent,
    });
  };

  if (created) {
    return (
      <AuthSplit>
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
            <MailCheck className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="mt-6 text-3xl font-bold tracking-tight">
            {created.verificationSent ? "Check your email" : "Account created"}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {created.verificationSent ? (
              <>
                We sent a confirmation link to <strong className="text-foreground">{created.email}</strong>.
                It expires in 24 hours.
              </>
            ) : (
              <>
                Your account is ready. We couldn&apos;t send the confirmation email to{" "}
                <strong className="text-foreground">{created.email}</strong> right now &mdash; you can
                request it again from your settings.
              </>
            )}
          </p>

          <div className="mt-9 space-y-3">
            <Link
              href="/sign-in"
              className={buttonVariants({ className: "h-11 w-full text-sm font-semibold" })}
            >
              Go to sign in
              <ArrowRight className="h-4 w-4" />
            </Link>
            {resend === "sent" ? (
              <p className="text-xs text-muted-foreground">A new verification link is on its way.</p>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  setResend("sending");
                  const outcome = await sendResend(created.email);
                  setResend(outcome.sent ? "sent" : "failed");
                }}
                disabled={resend === "sending"}
                className="text-xs font-medium text-primary transition-colors hover:text-primary/80 disabled:opacity-60"
              >
                {resend === "sending" ? "Sending verification link..." : "Didn't get it? Resend the email"}
              </button>
            )}
            {resend === "failed" && (
              <p className="text-xs text-destructive">
                We couldn&apos;t send another link. Please try again shortly.
              </p>
            )}
          </div>
        </div>
      </AuthSplit>
    );
  }

  return (
    <RedirectIfAuthenticated>
      <AuthSplit>
        <div className="space-y-6">
          <div className="space-y-2">
            <p className="text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-primary">
              Get started
            </p>
            <h1 className="text-3xl font-bold tracking-tight text-foreground">
              Create your account
            </h1>
            <p className="text-sm text-muted-foreground">
              Your next chapter in technology starts here.
            </p>
          </div>

          <FormError message={error} />

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <FormField
              label="Full name"
              name="full_name"
              type="text"
              value={form.full_name}
              onChange={update("full_name")}
              placeholder="Ada Lovelace"
              autoComplete="name"
              required
              errors={errors?.full_name}
            />

            <FormField
              label="Username"
              name="username"
              type="text"
              value={form.username}
              onChange={update("username")}
              placeholder="ada"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              errors={errors?.username}
            />

            <FormField
              label="Email address"
              name="email"
              type="email"
              value={form.email}
              onChange={update("email")}
              placeholder="you@example.com"
              autoComplete="email"
              inputMode="email"
              required
              errors={errors?.email}
            />

            <div className="space-y-2">
              <FormField
                label="Password"
                name="password"
                type="password"
                value={form.password}
                onChange={update("password")}
                placeholder="Choose a strong password"
                autoComplete="new-password"
                required
                errors={errors?.password}
              />

              <div className="space-y-2 rounded-lg border border-border/60 bg-muted/30 p-3">
                <div className="flex items-center gap-2">
                  <div className="flex flex-1 gap-1" aria-hidden="true">
                    {[0, 1, 2, 3].map((index) => (
                      <span
                        key={index}
                        className={cn(
                          "h-1 flex-1 rounded-full transition-colors",
                          index < strength
                            ? strength <= 1
                              ? "bg-destructive"
                              : strength <= 2
                                ? "bg-[var(--state-warning)]"
                                : "bg-primary"
                            : "bg-border",
                        )}
                      />
                    ))}
                  </div>
                  <span className="w-16 text-right text-[0.7rem] font-medium text-muted-foreground">
                    {form.password ? STRENGTH_LABELS[strength] : ""}
                  </span>
                </div>

                <div className="grid gap-1.5 sm:grid-cols-2">
                  {PASSWORD_REQUIREMENTS.map((req) => {
                    const met = req.test(form.password);
                    return (
                      <div key={req.label} className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            "grid size-3.5 shrink-0 place-items-center rounded-full",
                            met
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground",
                          )}
                          aria-hidden="true"
                        >
                          {met ? (
                            <Check className="size-2.5" strokeWidth={3.5} />
                          ) : (
                            <Minus className="size-2.5" strokeWidth={3} />
                          )}
                        </span>
                        <span
                          className={cn(
                            "text-[0.72rem] leading-tight",
                            met ? "text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {req.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <FormField
              label="Confirm password"
              name="confirm_password"
              type="password"
              value={form.confirm_password}
              onChange={update("confirm_password")}
              placeholder="Repeat your password"
              autoComplete="new-password"
              required
              errors={errors?.confirm_password}
            />

            <div className="space-y-1">
              <div className="flex items-start gap-2.5">
                <input
                  id="terms"
                  type="checkbox"
                  checked={form.terms}
                  onChange={() => setForm((current) => ({ ...current, terms: !current.terms }))}
                  required
                  className="mt-0.5 size-4 shrink-0 rounded border-input bg-card text-primary focus:ring-2 focus:ring-ring"
                />
                <label htmlFor="terms" className="text-sm leading-relaxed text-muted-foreground">
                  I agree to the{" "}
                  <Link href="/terms" className="font-medium text-primary underline-offset-4 hover:underline">
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link href="/privacy" className="font-medium text-primary underline-offset-4 hover:underline">
                    Privacy Policy
                  </Link>
                  .
                </label>
              </div>
              {errors?.terms && (
                <p className="pl-6 text-xs text-destructive">{errors.terms[0]}</p>
              )}
            </div>

            <Button type="submit" size="lg" className="h-11 w-full text-sm font-semibold" disabled={submitting}>
              {submitting ? (
                <span className="inline-flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  Creating account...
                </span>
              ) : (
                <>
                  Create Account
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </form>

          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link
              href="/sign-in"
              className="font-semibold text-primary underline-offset-4 transition-colors hover:underline"
            >
              Sign in
            </Link>
          </p>
        </div>
      </AuthSplit>
    </RedirectIfAuthenticated>
  );
}
