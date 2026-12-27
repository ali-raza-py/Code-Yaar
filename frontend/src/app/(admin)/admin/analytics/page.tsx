"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { adminApi } from "@/lib/admin-api";
import type { AnalyticsOverview, AdminDashboardStats } from "@/lib/admin-api";
import { ANALYTICS_REPORTS, downloadAnalyticsCsv } from "@/lib/admin-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";

const COLORS = ["#10b981", "#3b82f6", "#f59e0b"];

function TimeSeriesChart({ data, title, color, reportId }: {
  data: Array<{ date: string; count: number }>;
  title: string;
  color: string;
  reportId: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          {title}
          <span className="text-xs font-normal text-muted-foreground">
            {data.length} {data.length === 1 ? "day" : "days"} with activity
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <p className="flex h-64 items-center justify-center text-sm text-muted-foreground">
            No activity in this period.
          </p>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} />
                <Tooltip formatter={(value: unknown) => [Number(value).toLocaleString(), "Count"]} />
                <Line type="monotone" dataKey="count" stroke={color} strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <div className="mt-2 flex justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={() => { void downloadAnalyticsCsv(reportId).catch(() => undefined); }}
          >
            <Download className="mr-2 h-4 w-4" />Export CSV
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Metric({ label, value }: { label: string; value: number | undefined }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-sm text-muted-foreground">{label}</div>
        <div className="text-2xl font-bold">{(value ?? 0).toLocaleString()}</div>
      </CardContent>
    </Card>
  );
}

export default function AnalyticsPage() {
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [overviewData, statsData] = await Promise.all([
        adminApi.getAnalyticsOverview({ days }),
        adminApi.getDashboardStats(),
      ]);
      setOverview(overviewData);
      setStats(statsData);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load analytics.");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  if (loading && !overview) {
    return (
      <div className="animate-pulse space-y-6">
        <div className="grid gap-4 md:grid-cols-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  if (error && !overview) {
    return (
      <div className="flex min-h-[400px] flex-col items-center justify-center space-y-4">
        <p className="text-center text-destructive">{error}</p>
        <Button onClick={() => { void load(); }}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button>
      </div>
    );
  }

  const summary = overview?.summary;
  const series = overview?.series;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Analytics Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">Platform-wide metrics and trends</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm font-medium">
            Period
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
              <option value={365}>Last 365 days</option>
            </select>
          </label>
          <Button onClick={() => { void load(); }} variant="outline" disabled={loading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />Reload
          </Button>
        </div>
      </div>

      {error && (
        <p className="text-sm text-destructive">{error}</p>
      )}

      {stats && (
        <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
          <Metric label="Total Students" value={stats.totalStudents} />
          <Metric label="Active Students" value={stats.activeStudents} />
          <Metric label="Total Courses" value={stats.totalCourses} />
          <Metric label="Published Courses" value={stats.publishedCourses} />
          <Metric label="Total Enrollments" value={stats.totalEnrollments} />
          <Metric label="Certificates Issued" value={stats.certificatesIssued} />
        </div>
      )}

      {summary && (
        <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-5">
          <Metric label="All Users" value={summary.total_users} />
          <Metric label="All Enrollments" value={summary.total_enrollments} />
          <Metric label="Course Completions" value={summary.total_completions} />
          <Metric label="Exercise Attempts" value={summary.total_attempts} />
          <Metric label="Active Certificates" value={summary.total_certificates} />
        </div>
      )}

      {series && (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          <TimeSeriesChart data={series.signups} title="Student Registrations" color={COLORS[0]} reportId="registrations" />
          <TimeSeriesChart data={series.enrollments} title="Course Enrollments" color={COLORS[1]} reportId="enrollments" />
          <TimeSeriesChart data={series.completions} title="Course Completions" color={COLORS[2]} reportId="completions" />
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Export Reports</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Download any report as CSV for offline analysis. Exports cover all time.
          </p>
          <div className="flex flex-wrap gap-2">
            {ANALYTICS_REPORTS.map((report) => (
              <Button
                key={report.id}
                variant="outline"
                size="sm"
                onClick={() => { void downloadAnalyticsCsv(report.id).catch(() => undefined); }}
              >
                <Download className="mr-2 h-4 w-4" />
                {report.label}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
