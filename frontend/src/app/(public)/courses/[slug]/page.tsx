import { fetchCourseDetailServer } from '@/lib/server-api';
import { CourseDetailClient } from '@/components/learning/course-detail-client';
import { NotFoundError, ServerError } from '@/components/learning/workspace/error-states';
import type { Course } from '@/types';

export default async function CourseLandingPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  let course: Course | null = null;
  let serverError: Error | null = null;
  let notFound = false;

  try {
    course = await fetchCourseDetailServer(slug);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = err instanceof Error && 'status' in err ? err.status : undefined;
    if (status === 404 || message.startsWith('404')) {
      notFound = true;
    } else {
      serverError = err instanceof Error ? err : new Error('Failed to load course');
    }
  }

  if (serverError) {
    return <ServerError />;
  }

  if (notFound || !course) {
    return <NotFoundError resource="Course" />;
  }

  return <CourseDetailClient course={course} />;
}
