# Code Yaar learning experience audit

Audit date: 2027-01-01

## Existing learner routes

- `/learn` is the authenticated course catalogue.
- `/learn/[slug]` is the authenticated interactive course workspace. The selected lesson is carried in the `lesson` query parameter; course detail and lesson detail are loaded from the Hono API.
- `/learn/[slug]/dashboard` is a separate course summary and resume page.
- `/courses/[slug]` is the public course overview.
- `/courses/[slug]/lesson/[lessonSlug]` is a public read-only lesson preview. It shares the lesson body renderer, but does not include the interactive workspace.

## Existing data and services

- PostgreSQL already models courses, chapters, lessons, exercises, hints, lesson progress, video URL, video duration, and per-user watched seconds.
- Hono exposes learner course and lesson details, completion, exercise submission, hints, and `/api/execute/` backed by an external HTTPS sandbox runner.
- Course progress and exercise completion are derived from backend records. Lesson completion awards XP through the existing API.
- The course studio edits course, chapter, lesson, and exercise data. Its block editor shares the learner lesson-body renderer.

## Gaps confirmed in source

- The lesson renderer now mounts `VideoLesson` when a video URL exists, exposes native media controls, and shows a clear no-asset state for video lessons without a URL. The Studio can edit the URL and duration. There are still no caption-track fields or caption assets.
- The course outline now supports expanding/collapsing modules, shows lesson types and backend progress, and is available from the compact workspace header.
- The explanation/workspace desktop divider is now draggable. Mobile has Lesson and Workspace tabs while preserving the code/output switch inside the workspace.
- The focused workspace header now has the Code Yaar mark, course breadcrumb, previous/next lesson controls, and XP.
- Exercise Run now calls the configured sandbox runner; code Submit grades visible and hidden test cases, and hides hidden expected/actual values. Unsupported languages are reported as unsupported instead of being sent to Python. The runner remains unavailable when no valid runner URL is configured.
- Authenticated lesson details now include saved video position, and the player saves playback position to the existing lesson progress field. Lesson detail responses are no longer cached across users.
- Lesson completion and exercise submission are serialized per user/lesson or user/exercise pair so concurrent duplicate requests do not double-award XP.

## Content and deployment limits

- The configured public API hostname did not resolve from the audit environment. A read-only local SQLite snapshot dated 2026-11-18 contains 81 active, published courses, 1,428 active lessons, and 4,242 active exercises. All 1,428 lessons have written content and learning objectives; 0 have a video URL. This describes the local snapshot, not the current production database.
- No video URLs or caption assets will be invented. Existing URLs can be connected, and an unavailable state can be shown when a lesson is marked as video but has no usable asset.
- Producing the 1,428 absent videos requires lesson scripts, recording, editing, captions, review, and media hosting. Code changes can add the player and authoring support, but cannot truthfully claim the videos have been produced.
- A browser automation runtime is not exposed in this workspace: the Computer Use instructions require `node_repl`, which is not an available tool, and the frontend has no Playwright test dependency. Type, lint, build, and Hono tests remain available; visual browser verification will be reported as unavailable unless that runtime is provided.
- Production deployment is excluded from this work unless separately approved.

## Implementation approach

Preserve the existing routes, Hono contracts, editor, sandbox boundary, and progress records. Improve the workspace in place, wire the existing video and sandbox capabilities, and keep the public preview route read-only.

## Verification status

- API worker TypeScript check: passed.
- API worker tests: passed (34 tests, including new sandbox behavior checks).
- Frontend TypeScript check: passed.
- Frontend lint on touched files: passed with six pre-existing unused-variable warnings in unrelated admin page declarations and `api.ts`.
- Frontend production build: passed (Next.js generated all 68 static pages).
- Browser screenshots / live visual check: unavailable because this environment does not expose the required browser automation runtime.
- Production deployment: not performed.
- Performance comparison: no trustworthy pre-change bundle or browser timing baseline was captured, so no before/after performance claim is made.

## Course rollout status

All published courses use the same `/learn/[slug]` workspace and Hono course API. The shared outline, lesson renderer, exercise workspace, and player behavior therefore apply across the 81-course local snapshot without a per-course code migration. All 1,428 lesson records in that snapshot have written content/objectives, but none have video URLs; the editor now supports adding a real URL and duration. Live production data was not available for an authoritative course-by-course inventory.
