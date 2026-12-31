'use client';

import Link from 'next/link';
import { useState } from 'react';
import { BookOpen, Check, ChevronDown, ChevronLeft, Code2, FileText, PlayCircle } from 'lucide-react';
import type { Chapter, LessonStatus, LessonContentType } from '@/types';

interface CourseSidebarProps {
  chapters: Chapter[];
  courseSlug: string;
  currentLessonId: number;
  isOpen: boolean;
  onToggle: () => void;
  courseProgress: number;
  courseTitle: string;
  courseDescription?: string;
}

function StatusIcon({ status }: { status: LessonStatus }) {
  if (status === 'completed' || status === 'mastered') {
    return <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check aria-hidden="true" className="h-3 w-3" strokeWidth={3} /></span>;
  }
  if (status === 'in_progress') {
    return <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 border-emerald-600"><span className="h-2 w-2 rounded-full bg-emerald-600" /></span>;
  }
  return <span className="h-5 w-5 shrink-0 rounded-full border border-border bg-background" />;
}

function LessonTypeIcon({ type }: { type: LessonContentType }) {
  const Icon = type === 'video' ? PlayCircle : type === 'interactive' || type === 'exercise' ? Code2 : FileText;
  return <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
}

export default function CourseSidebar({
  chapters,
  courseSlug,
  currentLessonId,
  isOpen,
  onToggle,
  courseProgress,
  courseTitle,
  courseDescription,
}: CourseSidebarProps) {
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  if (!isOpen) return null;

  const progress = Math.max(0, Math.min(100, Math.round(courseProgress)));

  return (
    <aside aria-label="Course outline" className="fixed inset-y-0 left-0 z-40 flex w-[min(86vw,21rem)] shrink-0 flex-col overflow-hidden border-r border-border bg-card shadow-xl lg:static lg:z-auto lg:w-[19rem] lg:shadow-none">
      <div className="shrink-0 border-b border-border px-4 pb-4 pt-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Course outline</p>
            <h2 className="mt-1 line-clamp-2 text-sm font-semibold leading-5 text-foreground">{courseTitle}</h2>
          </div>
          <button type="button" onClick={onToggle} aria-label="Close course outline" className="focus-ring flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
        {courseDescription && <p className="mt-2 line-clamp-2 text-xs leading-5 text-muted-foreground">{courseDescription}</p>}
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
            <span>Course progress</span>
            <span className="font-semibold tabular-nums text-foreground">{progress}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Course progress">
            <div className="h-full rounded-full bg-emerald-600 transition-[width]" style={{ width: `${progress}%` }} />
          </div>
        </div>
      </div>

      <nav aria-label={`${courseTitle} lessons`} className="min-h-0 flex-1 overflow-y-auto px-2 py-3 [scrollbar-width:thin]">
        <ul className="space-y-2">
          {chapters.map((chapter) => {
            const isExpanded = expanded[chapter.id] ?? true;
            const chapterProgress = Math.max(0, Math.min(100, Math.round(chapter.progress_percentage)));
            return (
              <li key={chapter.id} className="rounded-lg">
                <button type="button" aria-expanded={isExpanded} aria-controls={`chapter-${chapter.id}-lessons`} onClick={() => setExpanded((current) => ({ ...current, [chapter.id]: !isExpanded }))} className="group flex min-h-11 w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-muted text-[11px] font-semibold tabular-nums text-muted-foreground">{chapter.order}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-foreground">{chapter.title}</span>
                    <span className="mt-0.5 block text-[10px] text-muted-foreground">{chapter.lessons.length} lessons · {chapterProgress}% complete</span>
                  </span>
                  <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isExpanded ? '' : '-rotate-90'}`} />
                </button>
                {isExpanded && <ul id={`chapter-${chapter.id}-lessons`} className="mt-1 space-y-0.5 border-l border-border/80 pl-2">
                  {chapter.lessons.map((lesson) => {
                    const active = lesson.id === currentLessonId;
                    return <li key={lesson.id}>
                      <Link href={`/learn/${courseSlug}?lesson=${lesson.slug}`} aria-current={active ? 'page' : undefined} className={`focus-ring flex min-h-10 items-center gap-2 rounded-md px-2 text-sm transition-colors ${active ? 'bg-emerald-600/10 font-medium text-emerald-800 dark:text-emerald-300' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
                        <StatusIcon status={lesson.progress_status} />
                        <span className="min-w-0 flex-1 truncate">{lesson.title}</span>
                        <LessonTypeIcon type={lesson.content_type} />
                      </Link>
                    </li>;
                  })}
                </ul>}
              </li>
            );
          })}
        </ul>
        {chapters.length === 0 && <p className="px-3 py-6 text-sm text-muted-foreground">No modules have been published yet.</p>}
      </nav>

      <div className="shrink-0 border-t border-border px-4 py-3 text-xs text-muted-foreground">
        <BookOpen aria-hidden="true" className="mr-1.5 inline h-3.5 w-3.5" />{chapters.reduce((total, chapter) => total + chapter.lessons.length, 0)} lessons
      </div>
    </aside>
  );
}
