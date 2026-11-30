# Backend Feature Inventory — Official Code Yaar (Django → TypeScript/Hono)

## Core domain models (50+)
UserProfile, CareerTrack, CourseCategory, Course, Chapter, Lesson, Exercise, Hint, Resource, Enrollment, LessonProgress, ExerciseAttempt, SnippetRun, XPTransaction, Achievement, UserAchievement, UserNotification, Announcement, PlatformUpdate, EmailCampaign/Template/Recipient/Theme/AutomationRule, PlatformSetting, MaintenanceSettings, NotificationEmailLog, Project/ProjectMilestone/Portfolio/Follow/StudentProject/ProjectImage, Challenge/ChallengeSubmission, PracticalClass/Subject/Practical/Progress/Bookmark, LearningActivity, Competition/Registration/FormField/Team/TeamMember/Submission/Result, Progress, Certification/UserCertification, Skill/UserSkill, EmailVerificationToken, PasswordResetToken, AuthenticationAuditLog, AdminActionLog.

## Feature modules
1. **Auth**: registration, login (email or username), logout, JWT access + HttpOnly refresh cookie, email verification, password reset, password change, account deletion request, auth audit log.
2. **Users/Profiles**: public profile, avatar upload, privacy flags, notification preferences, follow/unfollow, followers/following.
3. **Courses**: catalog, categories, tracks, detail, chapters, lessons, exercises, hints, resources, enrollment, sequential learning, prerequisites, publish scheduling.
4. **Progress**: lesson/exercise/course/track progress, XP transactions, streaks, learning activity.
5. **Assessments**: exercises, test cases, hidden tests, hints, snippets, submissions, code evaluation (sandbox).
6. **Badges/Achievements**: 20+ badges, eligibility, XP bonus, public badge verification/download.
7. **Certificates**: issuance, verification, download (PDF/PNG/SVG).
8. **Leaderboard**: ranked by XP, pagination, courses completed, challenges solved.
9. **Notifications**: in-app + email, dedup, read/unread, preferences.
10. **Announcements & Platform Updates**: public feed, audience targeting, scheduling, expiry.
11. **Projects/Portfolio**: student projects, images, public portfolio, follow.
12. **Challenges**: coding challenges, submissions, evaluation.
13. **Competitions**: hackathons, registration, teams, submissions, results, leaderboards.
14. **Practicals**: school practicals, classes, subjects, progress, bookmarks.
15. **Admin**: dashboard, analytics, settings, user/role management, content CRUD, email campaigns/composer/templates/themes/automations, maintenance mode.
16. **Email**: Resend (noreply@codeyaar.tech), verification, password reset, campaigns, notifications.

## Middleware
MaintenanceModeMiddleware, PublicCacheControlMiddleware, ResponseCacheMiddleware.

## Permissions
IsStudent, IsInstructor, IsAdministrator, IsSuperAdmin, IsEmailVerified, IsOwnerOrAdministrator, HasAdminCapability, ScopedCourseAccess.

## Signals
Competition registration status, submission reviewed, team invitation, result published; course/chapter/lesson/exercise cache invalidation.

## Management commands
verify_pg_migration, send_reminders, send_digest, seed_sindh_board, seed_projects, seed_course_ecosystem, seed_courses, seed_challenges, seed_badges, seed_academy (+ subcommands), publish_scheduled_courses, migrate_sqlite_to_postgres, mail_check.
