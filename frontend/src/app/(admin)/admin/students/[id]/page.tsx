"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Mail, GraduationCap, Flame, Star, BookOpen, CheckCircle2 } from "lucide-react";
import { adminApi } from "@/lib/admin-api";
import type { StudentAdmin } from "@/lib/admin-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { NetworkError } from "@/components/learning/workspace/error-states";

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString();
}

function Stat({ icon: Icon, label, value }: { icon: React.ElementType; label: string; value: string | number }) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-4">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-xl font-bold text-foreground">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export default function StudentDetailPage() {
  const params = useParams();
  const studentId = Number(params.id);
  const [student, setStudent] = useState<StudentAdmin | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      setStudent(await adminApi.getStudent(studentId));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  if (loading) {
    return (
      <div className="animate-pulse space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-40" />
      </div>
    );
  }

  if (error || !student) return <NetworkError onRetry={() => { void load(); }} />;

  const displayName = student.full_name || student.username || `Student #${student.id}`;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/students" className="mb-2 inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="mr-1 h-4 w-4" />Back to students
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold tracking-tight text-foreground">{displayName}</h1>
          <Badge variant="secondary">{student.role || "student"}</Badge>
        </div>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
          <Mail className="h-4 w-4" aria-hidden="true" />{student.email || "No email on file"}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Stat icon={Star} label="XP points" value={(student.xp_points ?? 0).toLocaleString()} />
        <Stat icon={GraduationCap} label="Level" value={student.level ?? 1} />
        <Stat icon={Flame} label="Streak (days)" value={student.streak_days ?? 0} />
        <Stat icon={BookOpen} label="Enrollments" value={student.enrollment_count ?? 0} />
        <Stat icon={CheckCircle2} label="Courses completed" value={student.completed_courses ?? 0} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Student details</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
            {[
              ["Username", student.username || "—"],
              ["Full name", student.full_name || "—"],
              ["Institution", student.institution || "—"],
              ["Education level", student.education_level || "—"],
              ["Joined", formatDate(student.date_joined)],
              ["Last active", formatDate(student.last_active_at)],
              ["Completed lessons", String(student.completed_lessons ?? 0)],
              ["Public profile", student.is_profile_public ? "Yes" : "No"],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 border-b border-[var(--color-section-border)] pb-2">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right font-medium text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
