"use client";

import { useCallback, useEffect, useState } from "react";
import { adminApi } from "@/lib/admin-api";
import { useAuth } from "@/hooks/use-auth";
import { NetworkError } from "@/components/learning/workspace/error-states";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function AdminRolesPage() {
  const { user, loading: authLoading } = useAuth();
  const [roles, setRoles] = useState<Array<{
    id: number;
    name: string;
    description?: string;
    capabilities?: string[];
    member_count?: number;
    permissions?: string[];
  }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const data = await adminApi.listRoles();
      setRoles(data);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    (async () => { await load(); })();
  }, [load]);

  if (authLoading || (loading && user)) {
    return (
      <div className="animate-pulse space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error) return <NetworkError onRetry={load} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">Roles & Permissions</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage administrative roles and their permissions
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {roles.map((role) => (
          <Card key={role.id}>
            <CardContent className="p-6">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-semibold text-foreground">{role.name}</h3>
                {typeof role.member_count === "number" && (
                  <span className="text-xs text-muted-foreground">
                    {role.member_count} {role.member_count === 1 ? "member" : "members"}
                  </span>
                )}
              </div>
              {role.description && (
                <p className="mt-1 text-sm text-muted-foreground">{role.description}</p>
              )}
              <div className="mt-3 flex flex-wrap gap-1">
                {(role.capabilities ?? role.permissions ?? []).map((perm) => (
                  <span
                    key={perm}
                    className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary"
                  >
                    {perm}
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}