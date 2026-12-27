import { fetchCourseDetailServer } from '@/lib/server-api';
import { CourseDetailClient } from '@/components/learning/course-detail-client';
import { ServerError } from '@/components/learning/workspace/error-states';
import { notFound } from 'next/navigation';
import type { Course } from '@/types';

export default async function CourseLandingPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  let course: Course | null = null;
  let serverError: Error | null = null;
  let courseMissing = false;

  try {
    course = await fetchCourseDetailServer(slug);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = err instanceof Error && 'status' in err ? err.status : undefined;
    if (status === 404 || message.startsWith('404')) {
      courseMissing = true;
    } else {
      serverError = err instanceof Error ? err : new Error('Failed to load course');
    }
  }

  if (serverError) {
    return <ServerError />;
  }

  if (courseMissing || !course) {
    notFound();
  }

  return <CourseDetailClient course={course} />;
}
