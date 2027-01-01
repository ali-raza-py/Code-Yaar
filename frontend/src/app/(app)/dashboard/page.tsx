"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Award,
  BookOpen,
  Clock3,
  Code2,
  Dumbbell,
  Flame,
  FolderGit2,
  GitBranch,
  Layers3,
  Megaphone,
  Trophy,
  Zap,
} from "lucide-react";
import { announcements as announcementsApi, courses as coursesApi, profileStats, tracks as tracksApi } from "@/lib/api";
import type { ProfileStatsData, PublicAnnouncement, TrackSummary } from "@/lib/api";
import type { Course } from "@/types";
import { useAuth } from "@/hooks/use-auth";
import { NetworkError } from "@/components/learning/workspace/error-states";
import { AchievementIcon } from "@/components/achievements/achievement-icon";

function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function ProgressBar({ value, label }: { value: number; label: string }) {
  const progress = Math.max(0, Math.min(100, value));

  return (
    <div
      aria-label={`${label}: ${progress}%`}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={progress}
      className="h-2 overflow-hidden rounded-full bg-muted"
      role="progressbar"
    >
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}

function SectionHeading({
  id,
  eyebrow,
  title,
  description,
  href,
  linkLabel,
}: {
  id?: string;
  eyebrow: string;
  title: string;
  description?: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">{eyebrow}</p>
        <h2 id={id} className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">{title}</h2>
        {description && <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>}
      </div>
      {href && linkLabel && (
        <Link
          href={href}
          className="focus-ring inline-flex min-h-10 shrink-0 items-center gap-1 self-start rounded text-sm font-semibold text-primary transition-colors hover:text-cta-hover sm:self-auto"
        >
          {linkLabel}
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-label="Loading your learning home" className="mx-auto w-full max-w-screen-2xl animate-pulse px-4 py-6 sm:px-6 lg:px-10">
      <div className="h-64 rounded-2xl bg-muted sm:h-56" />
      <div className="mt-9 h-8 w-64 rounded bg-muted" />
      <div className="mt-4 h-56 rounded-xl bg-muted" />
      <div className="mt-10 h-8 w-56 rounded bg-muted" />
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((item) => <div key={item} className="h-48 rounded-xl bg-muted" />)}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { user, loading: authLoading } = useAuth();
  const [stats, setStats] = useState<ProfileStatsData | null>(null);
  const [latestAnnouncements, setLatestAnnouncements] = useState<PublicAnnouncement[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [tracks, setTracks] = useState<TrackSummary[]>([]);
  const [resumeCourse, setResumeCourse] = useState<Course | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [coursesUnavailable, setCoursesUnavailable] = useState(false);
  const [tracksUnavailable, setTracksUnavailable] = useState(false);
  const [announcementsUnavailable, setAnnouncementsUnavailable] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(false);

    try {
      const [statsData, announcementsResult, coursesResult, tracksResult] = await Promise.all([
        profileStats.get(),
        announcementsApi.list({ page_size: 3 })
          .then((data) => ({ data, unavailable: false }))
          .catch(() => ({ data: [] as PublicAnnouncement[], unavailable: true })),
        coursesApi.list({ page_size: 6, singlePage: true })
          .then((data) => ({ data, unavailable: false }))
          .catch(() => ({ data: [] as Course[], unavailable: true })),
        tracksApi.list()
          .then((data) => ({ data, unavailable: false }))
          .catch(() => ({ data: [] as TrackSummary[], unavailable: true })),
      ]);

      setStats(statsData);
      setLatestAnnouncements(announcementsResult.data);
      setAnnouncementsUnavailable(announcementsResult.unavailable);
      setCourses(coursesResult.data);
      setCoursesUnavailable(coursesResult.unavailable);
      setTracks(tracksResult.data);
      setTracksUnavailable(tracksResult.unavailable);

      const enrollment = statsData.active_enrollments[0] ?? null;
      if (enrollment) {
        try {
          setResumeCourse(await coursesApi.detail(enrollment.course_slug));
        } catch {
          setResumeCourse(null);
        }
      } else {
        setResumeCourse(null);
      }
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
    return <DashboardSkeleton />;
  }

  if (error) {
    return <NetworkError onRetry={load} />;
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-20 text-center sm:px-6">
        <p className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-primary">Think. Build. Evolve.</p>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-foreground">Your learning home starts here.</h1>
        <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-muted-foreground">
          Sign in to continue your courses and see your real learning progress.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href="/sign-in" className="focus-ring inline-flex min-h-11 items-center rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-cta-hover">
            Sign in
          </Link>
          <Link href="/courses" className="focus-ring inline-flex min-h-11 items-center rounded-lg border border-border px-5 text-sm font-semibold text-foreground hover:bg-muted">
            Explore courses
          </Link>
        </div>
      </div>
    );
  }

  const displayName = stats?.user.first_name || stats?.user.username || user.username;
  const enrollment = stats?.active_enrollments[0] ?? null;
  const profile = stats?.profile;
  const activity = stats?.xp_history ?? [];
  const courseProgress = Math.max(0, Math.min(100, enrollment?.progress_percentage ?? 0));
  const earnedAchievements = stats?.achievements.filter((achievement) => achievement.earned).slice(0, 4) ?? [];
  const discoveryCourses = courses.filter((course) => course.slug !== enrollment?.course_slug).slice(0, 3);

  return (
    <div className="w-full">
      <div className="mx-auto w-full max-w-screen-2xl space-y-12 px-4 py-6 sm:space-y-14 sm:px-6 sm:py-8 lg:px-10 lg:py-10">
        <section className="overflow-hidden rounded-2xl border border-white/10 bg-hero-navy text-[var(--color-text-dark-hero)] shadow-[var(--shadow-2)]">
          <div className="grid gap-8 p-6 sm:p-9 lg:grid-cols-[minmax(0,1.2fr)_minmax(19rem,0.8fr)] lg:items-center lg:gap-12 lg:p-12">
            <div className="min-w-0">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-primary">Your learning home</p>
              <h1 className="mt-4 max-w-3xl break-words font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
                Welcome back, {displayName}.
              </h1>
              <p className="mt-4 max-w-xl text-base leading-7 text-[var(--color-text-dark-muted)] sm:text-lg">
                Your next breakthrough starts with what you build today.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link
                  href={enrollment ? `/learn/${encodeURIComponent(enrollment.course_slug)}` : "/courses"}
                  className="focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-cta-hover"
                >
                  {enrollment ? "Continue learning" : "Explore courses"}
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
                <Link
                  href="/tracks"
                  className="focus-ring inline-flex min-h-11 items-center justify-center rounded-lg border border-white/20 px-5 text-sm font-semibold text-[var(--color-text-dark-hero)] transition-colors hover:border-white/40 hover:bg-white/5"
                >
                  Explore learning tracks
                </Link>
              </div>
            </div>

            <aside aria-label="Your learning momentum" className="rounded-xl border border-white/10 bg-white/[0.04] p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--color-text-dark-muted)]">Your momentum</p>
                  <p className="mt-1 text-sm font-medium">Small steps add up.</p>
                </div>
                <span className="rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1 font-mono text-xs font-semibold text-primary">
                  Level {profile?.level ?? 1}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-4">
                <div className="rounded-lg bg-white/[0.05] p-3.5">
                  <p className="flex items-center gap-1.5 text-xs text-[var(--color-text-dark-muted)]"><Zap aria-hidden="true" className="h-3.5 w-3.5 text-primary" />Total XP</p>
                  <p className="mt-2 text-xl font-semibold tabular-nums">{(profile?.xp_points ?? 0).toLocaleString()}</p>
                </div>
                <div className="rounded-lg bg-white/[0.05] p-3.5">
                  <p className="flex items-center gap-1.5 text-xs text-[var(--color-text-dark-muted)]"><Flame aria-hidden="true" className="h-3.5 w-3.5 text-primary" />Learning streak</p>
                  <p className="mt-2 text-xl font-semibold tabular-nums">{profile?.streak_days ?? 0} <span className="text-sm font-normal">days</span></p>
                </div>
              </div>
              <Link href="/progress?tab=overview" className="focus-ring mt-4 inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-primary hover:text-cta-hover">
                View your progress <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </aside>
          </div>
        </section>

        <section aria-labelledby="continue-learning-title">
          <SectionHeading
            eyebrow="Pick up where you left off"
            title="Continue learning"
            description="Your next step is ready when you are."
          />

          {enrollment ? (
            <div className="grid overflow-hidden rounded-xl border border-border bg-card shadow-[var(--shadow-1)] md:grid-cols-[minmax(0,1.4fr)_minmax(16rem,0.6fr)]">
              <div className="min-w-0 p-5 sm:p-7 lg:p-8">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
                  <span className="rounded-md bg-primary/10 px-2.5 py-1 text-primary">{enrollment.track_title || "Your course"}</span>
                  <span>In progress</span>
                </div>
                <h3 id="continue-learning-title" className="mt-4 max-w-2xl text-2xl font-semibold leading-snug tracking-tight text-foreground sm:text-3xl">
                  {enrollment.course_title}
                </h3>
                {resumeCourse?.resume_lesson?.title && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    Next up: <span className="font-medium text-foreground">{resumeCourse.resume_lesson.title}</span>
                  </p>
                )}
                <div className="mt-6 max-w-xl">
                  <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                    <span className="text-muted-foreground">Course progress</span>
                    <span className="font-semibold tabular-nums text-foreground">{courseProgress}%</span>
                  </div>
                  <ProgressBar value={courseProgress} label="Course progress" />
                </div>
                <Link
                  href={`/learn/${encodeURIComponent(enrollment.course_slug)}`}
                  className="focus-ring mt-6 inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-cta-hover"
                >
                  Continue this course
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </div>
              <div className="flex flex-col justify-between border-t border-border bg-surface-recessed p-5 sm:p-7 md:border-l md:border-t-0">
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">Your next session</p>
                  <div className="mt-5 flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <BookOpen aria-hidden="true" className="h-5 w-5" />
                  </div>
                  <p className="mt-4 text-lg font-semibold leading-snug text-foreground">
                    {resumeCourse?.resume_lesson?.title ?? "Open your course"}
                  </p>
                  {resumeCourse?.resume_lesson && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {resumeCourse.resume_lesson.duration_minutes} min lesson
                    </p>
                  )}
                </div>
                <Link href={`/learn/${encodeURIComponent(enrollment.course_slug)}`} className="focus-ring mt-6 inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-primary hover:text-cta-hover">
                  Open learning workspace <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="grid gap-6 rounded-xl border border-border bg-card p-5 sm:p-7 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
              <div className="min-w-0">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.15em] text-primary">A good place to begin</p>
                <h3 className="mt-3 text-xl font-semibold text-foreground">
                  {courses[0]?.title ?? "Choose your first course"}
                </h3>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                  {courses[0]?.description || (coursesUnavailable
                    ? "The course catalog is temporarily unavailable. Try again in a moment or browse learning tracks."
                    : "Start with a focused course, practice as you go, and build confidence one concept at a time.")}
                </p>
                {courses[0] && (
                  <p className="mt-3 text-xs text-muted-foreground">
                    {courses[0].track_title} · {courses[0].lesson_count} lessons · {courses[0].difficulty}
                  </p>
                )}
              </div>
              <Link
                href={courses[0] ? `/courses/${encodeURIComponent(courses[0].slug)}` : "/courses"}
                className="focus-ring inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-cta-hover"
              >
                {courses[0] ? "View course" : "Browse courses"}
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
          )}
        </section>

        <section aria-labelledby="discover-courses-title">
          <SectionHeading
            id="discover-courses-title"
            eyebrow="Find your next skill"
            title="Discover courses"
            description="Explore published courses from the Code Yaar catalog."
            href="/courses"
            linkLabel="View all courses"
          />
          {coursesUnavailable ? (
            <p role="status" className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
              Courses could not be loaded right now. Please try the catalog again later.
            </p>
          ) : discoveryCourses.length === 0 ? (
            <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
              {courses.length === 0 ? "No published courses are available yet." : "You’re enrolled in the courses currently shown. Explore the full catalog for more."}
            </p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-3">
              {discoveryCourses.map((course, index) => {
                const featured = index === 0;
                const href = course.enrolled
                  ? `/learn/${encodeURIComponent(course.slug)}`
                  : `/courses/${encodeURIComponent(course.slug)}`;
                return (
                  <Link
                    key={course.id}
                    href={href}
                    className={`focus-ring group flex min-h-52 min-w-0 flex-col rounded-xl border p-5 transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 motion-reduce:transform-none motion-reduce:transition-none sm:p-6 ${
                      featured
                        ? "border-hero-navy bg-hero-navy text-[var(--color-text-dark-hero)] shadow-[var(--shadow-2)] lg:col-span-1"
                        : "border-border bg-card text-card-foreground hover:border-primary/30 hover:shadow-[var(--shadow-1)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className={`inline-flex min-w-0 items-center gap-1.5 truncate text-xs font-medium ${featured ? "text-[var(--color-text-dark-muted)]" : "text-muted-foreground"}`}>
                        <Code2 aria-hidden="true" className={`h-4 w-4 shrink-0 ${featured ? "text-primary" : "text-primary"}`} />
                        {course.track_title || course.language}
                      </span>
                      <span className={`shrink-0 rounded-md px-2 py-1 text-[10px] font-semibold capitalize ${featured ? "bg-white/10 text-[var(--color-text-dark-hero)]" : "bg-muted text-muted-foreground"}`}>
                        {course.difficulty}
                      </span>
                    </div>
                    <h3 className={`mt-4 text-lg font-semibold leading-snug transition-colors ${featured ? "group-hover:text-primary sm:text-xl" : "text-foreground group-hover:text-primary"}`}>
                      {course.title}
                    </h3>
                    <p className={`mt-2 line-clamp-2 text-sm leading-6 ${featured ? "text-[var(--color-text-dark-muted)]" : "text-muted-foreground"}`}>
                      {course.description}
                    </p>
                    {course.enrolled && course.progress_percentage !== undefined && (
                      <div className="mt-3">
                        <div className={`mb-1.5 flex justify-between text-[10px] ${featured ? "text-[var(--color-text-dark-muted)]" : "text-muted-foreground"}`}>
                          <span>Course progress</span>
                          <span className="font-semibold tabular-nums">{Math.max(0, Math.min(100, course.progress_percentage))}%</span>
                        </div>
                        <ProgressBar value={course.progress_percentage} label={`${course.title} progress`} />
                      </div>
                    )}
                    <div className={`mt-auto flex flex-wrap items-center justify-between gap-3 pt-5 text-xs ${featured ? "text-[var(--color-text-dark-muted)]" : "text-muted-foreground"}`}>
                      <span className="inline-flex items-center gap-1.5"><Clock3 aria-hidden="true" className="h-3.5 w-3.5" />{course.estimated_hours}h · {course.lesson_count} lessons</span>
                      <span className={`inline-flex items-center gap-1 font-semibold ${featured ? "text-primary" : "text-primary"}`}>
                        {course.enrolled ? "Continue" : "Explore"}
                        <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        <section aria-labelledby="learning-tracks-title">
          <SectionHeading
            id="learning-tracks-title"
            eyebrow="A path through the skills"
            title="Learning tracks"
            description="Follow a structured route across related courses, at your own pace."
            href="/tracks"
            linkLabel="Explore all tracks"
          />
          {tracksUnavailable ? (
            <p role="status" className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
              Learning tracks could not be loaded right now. Please try again later.
            </p>
          ) : tracks.length === 0 ? (
            <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
              No published learning tracks are available yet.
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {tracks.slice(0, 3).map((track) => (
                <Link
                  key={track.slug}
                  href={`/tracks/${encodeURIComponent(track.slug)}`}
                  className="focus-ring group flex min-w-0 flex-col rounded-xl border border-border bg-card p-5 transition-[border-color,box-shadow] duration-200 hover:border-primary/30 hover:shadow-[var(--shadow-1)] motion-reduce:transition-none sm:p-6"
                >
                  <div className="flex items-start justify-between gap-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <GitBranch aria-hidden="true" className="h-5 w-5" />
                    </span>
                    {track.enrolled && (
                      <span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-semibold tabular-nums text-primary">
                        {Math.max(0, Math.min(100, track.progress_percentage))}% complete
                      </span>
                    )}
                  </div>
                  <h3 className="mt-4 text-lg font-semibold leading-snug text-foreground transition-colors group-hover:text-primary">{track.title}</h3>
                  <p className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">{track.description}</p>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5 text-xs text-muted-foreground">
                    <span>{track.difficulty} · {track.course_count} {track.course_count === 1 ? "course" : "courses"}</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-primary">
                      {track.enrolled ? "Continue track" : "View track"}
                      <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>
                  {track.enrolled && <ProgressBar value={track.progress_percentage} label={`${track.title} progress`} />}
                </Link>
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="practice-title" className="grid gap-6 overflow-hidden rounded-xl border border-border bg-surface-recessed p-5 sm:p-7 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:items-center lg:gap-10 lg:p-9">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">Learn it. Use it. Build.</p>
            <h2 id="practice-title" className="mt-3 max-w-lg font-display text-3xl font-semibold leading-tight tracking-tight text-foreground sm:text-4xl">
              Understanding grows when you put it into practice.
            </h2>
            <p className="mt-3 max-w-lg text-sm leading-6 text-muted-foreground">
              Move from a clear explanation to a working solution through guided lessons, coding exercises, and challenges.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Link href="/learn" className="focus-ring group rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/30 motion-reduce:transition-none">
              <BookOpen aria-hidden="true" className="h-5 w-5 text-primary" />
              <h3 className="mt-4 text-sm font-semibold text-foreground group-hover:text-primary">Guided lessons</h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">Learn a concept, then try it yourself.</p>
            </Link>
            <Link href="/challenges" className="focus-ring group rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/30 motion-reduce:transition-none">
              <Dumbbell aria-hidden="true" className="h-5 w-5 text-primary" />
              <h3 className="mt-4 text-sm font-semibold text-foreground group-hover:text-primary">Challenges</h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">Practice problem-solving with real tasks.</p>
            </Link>
            <Link href="/projects" className="focus-ring group rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/30 motion-reduce:transition-none">
              <FolderGit2 aria-hidden="true" className="h-5 w-5 text-primary" />
              <h3 className="mt-4 text-sm font-semibold text-foreground group-hover:text-primary">Projects</h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">Apply what you know to a bigger build.</p>
            </Link>
          </div>
        </section>

        <section aria-labelledby="progress-title">
          <SectionHeading
            id="progress-title"
            eyebrow="Built from your activity"
            title="Progress you can see"
            description="A small snapshot of what you’ve completed so far."
            href="/progress?tab=overview"
            linkLabel="View full progress"
          />
          <div className="grid overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Lessons completed", value: stats?.stats.lessons_completed ?? 0, Icon: BookOpen },
              { label: "Courses completed", value: stats?.stats.completed_courses ?? 0, Icon: Layers3 },
              { label: "Exercises solved", value: stats?.stats.unique_exercises_solved ?? 0, Icon: Code2 },
              { label: "Achievements earned", value: stats?.stats.achievements_earned ?? 0, Icon: Award },
            ].map(({ label, value, Icon }, index) => (
              <div key={label} className={`p-5 sm:p-6 ${index > 0 ? "border-t border-border sm:border-l" : ""} ${index > 1 ? "lg:border-t-0" : ""}`}>
                <Icon aria-hidden="true" className="h-5 w-5 text-primary" />
                <p className="mt-4 text-2xl font-semibold tabular-nums text-foreground">{value.toLocaleString()}</p>
                <p className="mt-1 text-sm text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
          {earnedAchievements.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="mr-1 text-xs font-medium text-muted-foreground">Recent achievements</span>
              {earnedAchievements.map((achievement) => (
                <span key={achievement.id} title={achievement.title} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground">
                  <AchievementIcon name={achievement.icon} className="h-3.5 w-3.5 text-primary" />
                  {achievement.title}
                </span>
              ))}
            </div>
          )}
        </section>

        <section className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(18rem,0.9fr)]">
          <div className="rounded-xl border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.15em] text-primary">Keep your momentum</p>
                <h2 className="mt-2 text-xl font-semibold text-foreground">Recent activity</h2>
              </div>
              <Link href="/progress?tab=activity" className="focus-ring inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-primary hover:text-cta-hover">
                All activity <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
            {activity.length === 0 ? (
              <p className="mt-5 rounded-lg bg-surface-recessed p-4 text-sm leading-6 text-muted-foreground">
                Your activity will appear here as you complete lessons and exercises.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-border">
                {activity.slice(0, 4).map((item) => (
                  <li key={item.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                    <span className="min-w-0 text-sm text-foreground">{item.description || item.action.replace(/_/g, " ")}</span>
                    <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
                      <span className={`font-semibold tabular-nums ${item.amount >= 0 ? "text-primary" : "text-destructive"}`}>
                        {item.amount >= 0 ? `+${item.amount}` : item.amount} XP
                      </span>
                      <time dateTime={item.created_at}>{timeAgo(item.created_at)}</time>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-5">
            <section aria-labelledby="community-title" className="rounded-xl border border-border bg-card p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.15em] text-primary">Learning together</p>
                  <h2 id="community-title" className="mt-2 flex items-center gap-2 text-lg font-semibold text-foreground">
                    <Trophy aria-hidden="true" className="h-4 w-4 text-primary" /> Community leaderboard
                  </h2>
                </div>
                <Link href="/leaderboard" aria-label="View full leaderboard" className="focus-ring inline-flex h-10 w-10 items-center justify-center rounded-lg text-primary hover:bg-muted">
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </div>
              {(stats?.leaderboard_snapshot.entries.length ?? 0) === 0 ? (
                <p className="mt-4 text-sm leading-6 text-muted-foreground">Earn XP from lessons and exercises to appear on the leaderboard.</p>
              ) : (
                <>
                  <ol aria-label="Top learners" className="mt-3 divide-y divide-border">
                    {stats?.leaderboard_snapshot.entries.slice(0, 3).map((entry) => (
                      <li key={entry.rank} className={`grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-2 py-2.5 text-sm ${entry.user_id === stats.user.id ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
                        <span className="font-mono text-xs tabular-nums">{String(entry.rank).padStart(2, "0")}</span>
                        <span className="truncate">{entry.username}</span>
                        <span className="text-xs tabular-nums">{entry.xp_points.toLocaleString()} XP</span>
                      </li>
                    ))}
                  </ol>
                  {stats?.leaderboard_snapshot.rank != null && stats.leaderboard_snapshot.rank > 0 && (
                    <p className="mt-3 text-xs text-muted-foreground">Your current position: <span className="font-semibold text-foreground">#{stats.leaderboard_snapshot.rank}</span></p>
                  )}
                </>
              )}
            </section>

            <section aria-labelledby="announcements-title" className="rounded-xl border border-border bg-card p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 id="announcements-title" className="flex items-center gap-2 font-semibold text-foreground">
                  <Megaphone aria-hidden="true" className="h-4 w-4 text-primary" /> From Code Yaar
                </h2>
                <Link href="/announcements" className="focus-ring inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-primary hover:text-cta-hover">
                  All updates <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Link>
              </div>
              {announcementsUnavailable ? (
                <p role="status" className="mt-3 text-sm text-muted-foreground">Updates could not be loaded right now.</p>
              ) : latestAnnouncements.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">No recent announcements.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {latestAnnouncements.slice(0, 2).map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <Link href={item.slug ? `/announcements/${item.slug}` : "/announcements"} className="focus-ring group block rounded">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{item.category_label}</p>
                        <p className="mt-1 text-sm font-semibold leading-snug text-foreground group-hover:text-primary">{item.title}</p>
                        {item.short_description && <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">{item.short_description}</p>}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </section>

        <footer className="border-t border-border pt-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <Link href="/" className="focus-ring rounded text-sm font-semibold tracking-tight text-foreground">Code Yaar</Link>
              <p className="mt-1 text-xs text-muted-foreground">Think. Build. Evolve.</p>
            </div>
            <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
              <Link href="/about" className="focus-ring rounded hover:text-foreground">About</Link>
              <Link href="/courses" className="focus-ring rounded hover:text-foreground">Courses</Link>
              <Link href="/tracks" className="focus-ring rounded hover:text-foreground">Learning tracks</Link>
              <Link href="/leaderboard" className="focus-ring rounded hover:text-foreground">Community</Link>
              <Link href="/about#contact" className="focus-ring rounded hover:text-foreground">Contact</Link>
              <Link href="/about#privacy" className="focus-ring rounded hover:text-foreground">Privacy</Link>
              <Link href="/about#terms" className="focus-ring rounded hover:text-foreground">Terms</Link>
            </nav>
          </div>
          <p className="mt-5 border-t border-border pt-4 text-[11px] text-muted-foreground">
            &copy; {new Date().getFullYear()} Code Yaar. Build something you can explain.
          </p>
        </footer>
      </div>
    </div>
  );
}
