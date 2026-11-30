# Database Schema Reference — Official Code Yaar

Generated from the live Django model registry (67 tables). The PostgreSQL schema is the authority.

## django_admin_log

| Column | Type |
|---|---|
| id (id) | AutoField |
| action_time (action_time) | DateTimeField |
| user_id (user) | ForeignKey |
| content_type_id (content_type) | ForeignKey |
| object_id (object_id) | TextField |
| object_repr (object_repr) | CharField |
| action_flag (action_flag) | PositiveSmallIntegerField |
| change_message (change_message) | TextField |

## auth_permission

| Column | Type |
|---|---|
| id (id) | AutoField |
| name (name) | CharField |
| content_type_id (content_type) | ForeignKey |
| codename (codename) | CharField |

## auth_group

| Column | Type |
|---|---|
| id (id) | AutoField |
| name (name) | CharField |

## auth_user

| Column | Type |
|---|---|
| id (id) | AutoField |
| password (password) | CharField |
| last_login (last_login) | DateTimeField |
| is_superuser (is_superuser) | BooleanField |
| username (username) | CharField |
| first_name (first_name) | CharField |
| last_name (last_name) | CharField |
| email (email) | CharField |
| is_staff (is_staff) | BooleanField |
| is_active (is_active) | BooleanField |
| date_joined (date_joined) | DateTimeField |

## django_content_type

| Column | Type |
|---|---|
| id (id) | AutoField |
| app_label (app_label) | CharField |
| model (model) | CharField |

## django_session

| Column | Type |
|---|---|
| session_key (session_key) | CharField |
| session_data (session_data) | TextField |
| expire_date (expire_date) | DateTimeField |

## token_blacklist_outstandingtoken

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| jti (jti) | CharField |
| token (token) | TextField |
| created_at (created_at) | DateTimeField |
| expires_at (expires_at) | DateTimeField |

## token_blacklist_blacklistedtoken

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| token_id (token) | OneToOneField |
| blacklisted_at (blacklisted_at) | DateTimeField |

## learning_userprofile

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | OneToOneField |
| avatar (avatar) | FileField |
| bio (bio) | TextField |
| location (location) | CharField |
| role (role) | CharField |
| institution (institution) | CharField |
| education_level (education_level) | CharField |
| github_url (github_url) | CharField |
| linkedin_url (linkedin_url) | CharField |
| website_url (website_url) | CharField |
| email_verified (email_verified) | BooleanField |
| email_verified_at (email_verified_at) | DateTimeField |
| xp_points (xp_points) | PositiveIntegerField |
| streak_days (streak_days) | PositiveIntegerField |
| longest_streak (longest_streak) | PositiveIntegerField |
| level (level) | PositiveIntegerField |
| is_profile_public (is_profile_public) | BooleanField |
| show_badges (show_badges) | BooleanField |
| show_activity (show_activity) | BooleanField |
| show_courses (show_courses) | BooleanField |
| notification_preferences (notification_preferences) | JSONField |
| deletion_requested_at (deletion_requested_at) | DateTimeField |
| last_active_at (last_active_at) | DateTimeField |
| first_login_at (first_login_at) | DateTimeField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_careertrack

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| slug (slug) | SlugField |
| title (title) | CharField |
| description (description) | TextField |
| icon (icon) | CharField |
| category (category) | CharField |
| cover_image (cover_image) | FileField |
| learning_objectives (learning_objectives) | JSONField |
| difficulty (difficulty) | CharField |
| estimated_hours (estimated_hours) | PositiveIntegerField |
| is_active (is_active) | BooleanField |
| is_published (is_published) | BooleanField |
| order (order) | PositiveIntegerField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_coursecategory

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| slug (slug) | SlugField |
| title (title) | CharField |
| order (order) | PositiveIntegerField |
| is_active (is_active) | BooleanField |

## learning_course

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| slug (slug) | SlugField |
| title (title) | CharField |
| subtitle (subtitle) | CharField |
| description (description) | TextField |
| thumbnail (thumbnail) | CharField |
| track_id (track) | ForeignKey |
| academic_class (academic_class) | CharField |
| difficulty (difficulty) | CharField |
| language (language) | CharField |
| instructor (instructor) | CharField |
| prerequisites (prerequisites) | TextField |
| learning_objectives (learning_objectives) | JSONField |
| is_free (is_free) | BooleanField |
| order (order) | PositiveIntegerField |
| is_active (is_active) | BooleanField |
| is_published (is_published) | BooleanField |
| certification_enabled (certification_enabled) | BooleanField |
| certification_passing_score (certification_passing_score) | PositiveIntegerField |
| require_all_lessons (require_all_lessons) | BooleanField |
| require_final_assessment (require_final_assessment) | BooleanField |
| category_id (category) | ForeignKey |
| cover_image (cover_image) | FileField |
| tags (tags) | JSONField |
| instructor_user_id (instructor_user) | ForeignKey |
| created_by_id (created_by) | ForeignKey |
| sequential_learning (sequential_learning) | BooleanField |
| xp_completion_reward (xp_completion_reward) | PositiveIntegerField |
| manual_estimated_hours (manual_estimated_hours) | PositiveIntegerField |
| publish_at (publish_at) | DateTimeField |
| published_at (published_at) | DateTimeField |
| archived_at (archived_at) | DateTimeField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_chapter

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| source_type (source_type) | CharField |
| verification_status (verification_status) | CharField |
| textbook_board (textbook_board) | CharField |
| textbook_class (textbook_class) | CharField |
| textbook_unit (textbook_unit) | CharField |
| textbook_topic (textbook_topic) | CharField |
| textbook_pages (textbook_pages) | CharField |
| course_id (course) | ForeignKey |
| title (title) | CharField |
| slug (slug) | SlugField |
| description (description) | TextField |
| order (order) | PositiveIntegerField |
| xp_reward (xp_reward) | PositiveIntegerField |
| is_active (is_active) | BooleanField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_lesson

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| source_type (source_type) | CharField |
| verification_status (verification_status) | CharField |
| textbook_board (textbook_board) | CharField |
| textbook_class (textbook_class) | CharField |
| textbook_unit (textbook_unit) | CharField |
| textbook_topic (textbook_topic) | CharField |
| textbook_pages (textbook_pages) | CharField |
| chapter_id (chapter) | ForeignKey |
| title (title) | CharField |
| slug (slug) | SlugField |
| content_type (content_type) | CharField |
| learning_objective (learning_objective) | CharField |
| content_body (content_body) | TextField |
| video_url (video_url) | CharField |
| video_duration_seconds (video_duration_seconds) | PositiveIntegerField |
| order (order) | PositiveIntegerField |
| duration_minutes (duration_minutes) | PositiveIntegerField |
| xp_reward (xp_reward) | PositiveIntegerField |
| is_free_preview (is_free_preview) | BooleanField |
| is_active (is_active) | BooleanField |
| is_required (is_required) | BooleanField |
| prerequisite_id (prerequisite) | ForeignKey |
| estimated_reading_minutes (estimated_reading_minutes) | PositiveIntegerField |
| completion_condition (completion_condition) | JSONField |
| instructor_notes (instructor_notes) | TextField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_exercise

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| source_type (source_type) | CharField |
| verification_status (verification_status) | CharField |
| textbook_board (textbook_board) | CharField |
| textbook_class (textbook_class) | CharField |
| textbook_unit (textbook_unit) | CharField |
| textbook_topic (textbook_topic) | CharField |
| textbook_pages (textbook_pages) | CharField |
| lesson_id (lesson) | ForeignKey |
| title (title) | CharField |
| slug (slug) | SlugField |
| exercise_type (exercise_type) | CharField |
| instructions (instructions) | TextField |
| context (context) | TextField |
| constraints (constraints) | TextField |
| expected_behavior (expected_behavior) | TextField |
| explain (explain) | TextField |
| difficulty (difficulty) | CharField |
| language (language) | CharField |
| starter_code (starter_code) | TextField |
| solution_code (solution_code) | TextField |
| choices (choices) | JSONField |
| expected_output (expected_output) | TextField |
| test_cases (test_cases) | JSONField |
| hidden_tests (hidden_tests) | JSONField |
| xp_reward (xp_reward) | PositiveIntegerField |
| max_attempts (max_attempts) | PositiveIntegerField |
| is_final_assessment (is_final_assessment) | BooleanField |
| order (order) | PositiveIntegerField |
| is_active (is_active) | BooleanField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_hint

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| exercise_id (exercise) | ForeignKey |
| content (content) | TextField |
| order (order) | PositiveIntegerField |
| reveals_solution (reveals_solution) | BooleanField |
| xp_penalty (xp_penalty) | PositiveIntegerField |

## learning_resource

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| course_id (course) | ForeignKey |
| title (title) | CharField |
| description (description) | TextField |
| resource_type (resource_type) | CharField |
| file_url (file_url) | CharField |
| file_name (file_name) | CharField |
| file_size_bytes (file_size_bytes) | PositiveIntegerField |
| order (order) | PositiveIntegerField |
| is_active (is_active) | BooleanField |
| created_at (created_at) | DateTimeField |

## learning_enrollment

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| course_id (course) | ForeignKey |
| enrolled_at (enrolled_at) | DateTimeField |
| completed_at (completed_at) | DateTimeField |
| last_activity_at (last_activity_at) | DateTimeField |
| last_lesson_id (last_lesson) | ForeignKey |
| status (status) | CharField |

## learning_lessonprogress

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| lesson_id (lesson) | ForeignKey |
| status (status) | CharField |
| time_spent_seconds (time_spent_seconds) | PositiveIntegerField |
| video_watched_seconds (video_watched_seconds) | PositiveIntegerField |
| completed_at (completed_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_exerciseattempt

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| exercise_id (exercise) | ForeignKey |
| submission_id (submission_id) | CharField |
| status (status) | CharField |
| submitted_code (submitted_code) | TextField |
| selected_answer (selected_answer) | JSONField |
| output (output) | TextField |
| error_message (error_message) | TextField |
| feedback (feedback) | TextField |
| test_results (test_results) | JSONField |
| hints_used (hints_used) | PositiveIntegerField |
| time_spent_seconds (time_spent_seconds) | PositiveIntegerField |
| xp_earned (xp_earned) | PositiveIntegerField |
| attempt_number (attempt_number) | PositiveIntegerField |
| created_at (created_at) | DateTimeField |

## learning_snippetrun

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| date (date) | DateField |
| count (count) | PositiveIntegerField |

## learning_xptransaction

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| amount (amount) | IntegerField |
| action (action) | CharField |
| description (description) | CharField |
| content_type_id (content_type) | ForeignKey |
| object_id (object_id) | PositiveIntegerField |
| created_at (created_at) | DateTimeField |

## learning_achievement

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| slug (slug) | SlugField |
| title (title) | CharField |
| description (description) | TextField |
| icon (icon) | CharField |
| category (category) | CharField |
| difficulty (difficulty) | CharField |
| xp_bonus (xp_bonus) | PositiveIntegerField |
| condition_type (condition_type) | CharField |
| condition_value (condition_value) | CharField |
| how_to_earn (how_to_earn) | TextField |
| is_active (is_active) | BooleanField |
| created_at (created_at) | DateTimeField |

## learning_userachievement

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| achievement_id (achievement) | ForeignKey |
| earned_at (earned_at) | DateTimeField |
| public_id (public_id) | CharField |
| credential_id (credential_id) | CharField |
| recipient_name (recipient_name) | CharField |
| status (status) | CharField |

## learning_usernotification

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| type (type) | CharField |
| category (category) | CharField |
| title (title) | CharField |
| body (body) | TextField |
| link (link) | CharField |
| related_object_type (related_object_type) | CharField |
| related_object_id (related_object_id) | CharField |
| dedupe_key (dedupe_key) | CharField |
| read_at (read_at) | DateTimeField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_announcement

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| title (title) | CharField |
| slug (slug) | SlugField |
| body (body) | TextField |
| short_description (short_description) | CharField |
| cover_image (cover_image) | FileField |
| category (category) | CharField |
| priority (priority) | CharField |
| target_audience (target_audience) | CharField |
| status (status) | CharField |
| is_published (is_published) | BooleanField |
| scheduled_at (scheduled_at) | DateTimeField |
| published_at (published_at) | DateTimeField |
| expires_at (expires_at) | DateTimeField |
| created_by_id (created_by) | ForeignKey |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_platformupdate

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| title (title) | CharField |
| slug (slug) | SlugField |
| version (version) | CharField |
| category (category) | CharField |
| summary (summary) | CharField |
| content (content) | TextField |
| change_list (change_list) | JSONField |
| cover_image (cover_image) | FileField |
| target_audience (target_audience) | CharField |
| status (status) | CharField |
| published_at (published_at) | DateTimeField |
| created_by_id (created_by) | ForeignKey |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_emailcampaign

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| name (name) | CharField |
| subject (subject) | CharField |
| heading (heading) | CharField |
| body (body) | TextField |
| template (template) | CharField |
| banner_image (banner_image) | FileField |
| cta_label (cta_label) | CharField |
| cta_url (cta_url) | CharField |
| audience (audience) | CharField |
| custom_emails (custom_emails) | JSONField |
| cc_emails (cc_emails) | JSONField |
| bcc_emails (bcc_emails) | JSONField |
| body_html (body_html) | TextField |
| plain_text_alternative (plain_text_alternative) | TextField |
| competition_id (competition) | ForeignKey |
| related_announcement_id (related_announcement) | ForeignKey |
| related_update_id (related_update) | ForeignKey |
| essential (essential) | BooleanField |
| status (status) | CharField |
| recipient_count (recipient_count) | PositiveIntegerField |
| sent_count (sent_count) | PositiveIntegerField |
| failed_count (failed_count) | PositiveIntegerField |
| skipped_count (skipped_count) | PositiveIntegerField |
| sent_at (sent_at) | DateTimeField |
| created_by_id (created_by) | ForeignKey |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_emailtemplate

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| name (name) | CharField |
| category (category) | CharField |
| description (description) | TextField |
| subject (subject) | CharField |
| heading (heading) | CharField |
| preview_text (preview_text) | CharField |
| body_html (body_html) | TextField |
| plain_text (plain_text) | TextField |
| cta_label (cta_label) | CharField |
| cta_url (cta_url) | CharField |
| footer_content (footer_content) | TextField |
| theme (theme) | CharField |
| is_favorite (is_favorite) | BooleanField |
| created_by_id (created_by) | ForeignKey |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_emailcampaignrecipient

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| campaign_id (campaign) | ForeignKey |
| user_id (user) | ForeignKey |
| email (email) | CharField |
| status (status) | CharField |
| error (error) | CharField |
| sent_at (sent_at) | DateTimeField |
| created_at (created_at) | DateTimeField |

## learning_emailtheme

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| slug (slug) | SlugField |
| name (name) | CharField |
| description (description) | TextField |
| best_for (best_for) | TextField |
| primary_color (primary_color) | CharField |
| accent_color (accent_color) | CharField |
| highlight_color (highlight_color) | CharField |
| background_color (background_color) | CharField |
| is_default (is_default) | BooleanField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_emailautomationrule

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| trigger (trigger) | CharField |
| name (name) | CharField |
| description (description) | TextField |
| enabled (enabled) | BooleanField |
| template_id (template) | ForeignKey |
| theme (theme) | CharField |
| subject_override (subject_override) | CharField |
| delay_minutes (delay_minutes) | PositiveIntegerField |
| recipient_group (recipient_group) | CharField |
| last_run_at (last_run_at) | DateTimeField |
| success_count (success_count) | PositiveIntegerField |
| failure_count (failure_count) | PositiveIntegerField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_platformsetting

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| key (key) | CharField |
| value (value) | JSONField |
| updated_at (updated_at) | DateTimeField |

## learning_maintenancesettings

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| is_enabled (is_enabled) | BooleanField |
| maintenance_message (maintenance_message) | TextField |
| estimated_return_time (estimated_return_time) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_notificationemaillog

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| notification_id (notification) | ForeignKey |
| email_key (email_key) | CharField |
| kind (kind) | CharField |
| category (category) | CharField |
| subject (subject) | CharField |
| status (status) | CharField |
| error (error) | CharField |
| attempted_at (attempted_at) | DateTimeField |
| sent_at (sent_at) | DateTimeField |
| created_at (created_at) | DateTimeField |

## learning_project

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| slug (slug) | SlugField |
| title (title) | CharField |
| description (description) | TextField |
| thumbnail (thumbnail) | CharField |
| difficulty (difficulty) | CharField |
| technologies (technologies) | JSONField |
| estimated_hours (estimated_hours) | PositiveIntegerField |
| track_id (track) | ForeignKey |
| is_active (is_active) | BooleanField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_projectmilestone

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| project_id (project) | ForeignKey |
| title (title) | CharField |
| description (description) | TextField |
| order (order) | PositiveIntegerField |

## learning_portfolio

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | OneToOneField |
| headline (headline) | CharField |
| about (about) | TextField |
| interests (interests) | JSONField |
| currently_learning (currently_learning) | CharField |
| enjoys_building (enjoys_building) | CharField |
| is_published (is_published) | BooleanField |
| show_skills (show_skills) | BooleanField |
| show_achievements (show_achievements) | BooleanField |
| show_learning_progress (show_learning_progress) | BooleanField |
| show_social_links (show_social_links) | BooleanField |
| show_location (show_location) | BooleanField |
| show_contact (show_contact) | BooleanField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_follow

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| follower_id (follower) | ForeignKey |
| following_id (following) | ForeignKey |
| created_at (created_at) | DateTimeField |

## learning_studentproject

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| title (title) | CharField |
| slug (slug) | SlugField |
| short_description (short_description) | CharField |
| overview (overview) | TextField |
| category (category) | CharField |
| status (status) | CharField |
| cover_image (cover_image) | FileField |
| github_url (github_url) | CharField |
| live_demo_url (live_demo_url) | CharField |
| docs_url (docs_url) | CharField |
| problem_statement (problem_statement) | TextField |
| solution (solution) | TextField |
| technical_details (technical_details) | TextField |
| challenges (challenges) | TextField |
| lessons_learned (lessons_learned) | TextField |
| contributions (contributions) | TextField |
| technologies (technologies) | JSONField |
| start_date (start_date) | DateField |
| completion_date (completion_date) | DateField |
| featured (featured) | BooleanField |
| display_order (display_order) | PositiveIntegerField |
| visibility (visibility) | CharField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_projectimage

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| project_id (project) | ForeignKey |
| image (image) | FileField |
| alt_text (alt_text) | CharField |
| display_order (display_order) | PositiveIntegerField |
| created_at (created_at) | DateTimeField |

## learning_challenge

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| slug (slug) | SlugField |
| title (title) | CharField |
| description (description) | TextField |
| difficulty (difficulty) | CharField |
| topic (topic) | CharField |
| estimated_minutes (estimated_minutes) | PositiveIntegerField |
| languages (languages) | JSONField |
| starter_code (starter_code) | TextField |
| starter_code_cpp (starter_code_cpp) | TextField |
| solution_code (solution_code) | TextField |
| solution_code_cpp (solution_code_cpp) | TextField |
| problem_statement (problem_statement) | TextField |
| learning_objective (learning_objective) | TextField |
| requirements (requirements) | JSONField |
| input_description (input_description) | TextField |
| output_description (output_description) | TextField |
| constraints (constraints) | JSONField |
| examples (examples) | JSONField |
| hints (hints) | JSONField |
| solution_explanation (solution_explanation) | TextField |
| time_complexity (time_complexity) | CharField |
| space_complexity (space_complexity) | CharField |
| sample_tests (sample_tests) | JSONField |
| hidden_tests (hidden_tests) | JSONField |
| xp_reward (xp_reward) | PositiveIntegerField |
| is_active (is_active) | BooleanField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_practicalclass

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| slug (slug) | SlugField |
| title (title) | CharField |
| board (board) | CharField |
| thumbnail (thumbnail) | CharField |
| description (description) | TextField |
| order (order) | PositiveIntegerField |
| is_published (is_published) | BooleanField |
| is_active (is_active) | BooleanField |

## learning_practicalsubject

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| practical_class_id (practical_class) | ForeignKey |
| slug (slug) | SlugField |
| title (title) | CharField |
| image (image) | CharField |
| description (description) | TextField |
| order (order) | PositiveIntegerField |
| is_active (is_active) | BooleanField |

## learning_practical

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| practical_class_id (practical_class) | ForeignKey |
| subject_id (subject) | ForeignKey |
| slug (slug) | SlugField |
| title (title) | CharField |
| practical_number (practical_number) | PositiveIntegerField |
| description (description) | TextField |
| chapter_topic (chapter_topic) | CharField |
| aim (aim) | TextField |
| apparatus (apparatus) | TextField |
| theory (theory) | TextField |
| procedure (procedure) | TextField |
| observations (observations) | TextField |
| calculations (calculations) | TextField |
| result (result) | TextField |
| precautions (precautions) | TextField |
| diagrams (diagrams) | JSONField |
| order (order) | PositiveIntegerField |
| is_published (is_published) | BooleanField |
| is_active (is_active) | BooleanField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_practicalprogress

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| practical_id (practical) | ForeignKey |
| completed_at (completed_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_practicalbookmark

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| practical_id (practical) | ForeignKey |
| created_at (created_at) | DateTimeField |

## learning_learningactivity

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| activity_type (activity_type) | CharField |
| title (title) | CharField |
| status (status) | CharField |
| course_id (course) | ForeignKey |
| lesson_id (lesson) | ForeignKey |
| practical_id (practical) | ForeignKey |
| exercise_id (exercise) | ForeignKey |
| dedupe_key (dedupe_key) | CharField |
| activity_date (activity_date) | DateField |
| occurred_at (occurred_at) | DateTimeField |

## learning_challengesubmission

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| challenge_id (challenge) | ForeignKey |
| submission_id (submission_id) | UUIDField |
| language (language) | CharField |
| status (status) | CharField |
| submitted_code (submitted_code) | TextField |
| output (output) | TextField |
| error_message (error_message) | TextField |
| feedback (feedback) | TextField |
| test_results (test_results) | JSONField |
| xp_earned (xp_earned) | PositiveIntegerField |
| time_spent_seconds (time_spent_seconds) | PositiveIntegerField |
| attempt_number (attempt_number) | PositiveIntegerField |
| created_at (created_at) | DateTimeField |

## learning_competition

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| organizer_id (organizer) | ForeignKey |
| title (title) | CharField |
| slug (slug) | SlugField |
| short_description (short_description) | CharField |
| description (description) | TextField |
| banner (banner) | FileField |
| category (category) | CharField |
| difficulty (difficulty) | CharField |
| format (format) | CharField |
| delivery_mode (delivery_mode) | CharField |
| location (location) | CharField |
| registration_start (registration_start) | DateTimeField |
| registration_deadline (registration_deadline) | DateTimeField |
| competition_start (competition_start) | DateTimeField |
| competition_end (competition_end) | DateTimeField |
| submission_deadline (submission_deadline) | DateTimeField |
| judging_end (judging_end) | DateTimeField |
| results_announcement (results_announcement) | DateTimeField |
| participant_limit (participant_limit) | PositiveIntegerField |
| minimum_team_size (minimum_team_size) | PositiveIntegerField |
| maximum_team_size (maximum_team_size) | PositiveIntegerField |
| eligibility_rules (eligibility_rules) | JSONField |
| competition_rules (competition_rules) | JSONField |
| problem_statement (problem_statement) | TextField |
| submission_configuration (submission_configuration) | JSONField |
| prize_information (prize_information) | TextField |
| tags (tags) | JSONField |
| host_name (host_name) | CharField |
| time_zone (time_zone) | CharField |
| registration_fee (registration_fee) | DecimalField |
| participation_instructions (participation_instructions) | TextField |
| evaluation_criteria (evaluation_criteria) | JSONField |
| submission_requirements (submission_requirements) | TextField |
| contact_information (contact_information) | CharField |
| external_resources (external_resources) | JSONField |
| is_archived (is_archived) | BooleanField |
| is_published (is_published) | BooleanField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_competitionregistration

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| competition_id (competition) | ForeignKey |
| user_id (user) | ForeignKey |
| team_id (team) | ForeignKey |
| registration_status (registration_status) | CharField |
| registration_data (registration_data) | JSONField |
| reference (reference) | CharField |
| rules_accepted_at (rules_accepted_at) | DateTimeField |
| registered_at (registered_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_registrationformfield

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| competition_id (competition) | ForeignKey |
| label (label) | CharField |
| field_key (field_key) | SlugField |
| field_type (field_type) | CharField |
| description (description) | CharField |
| placeholder (placeholder) | CharField |
| required (required) | BooleanField |
| options (options) | JSONField |
| validation (validation) | JSONField |
| order (order) | PositiveIntegerField |
| is_active (is_active) | BooleanField |
| is_default (is_default) | BooleanField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_competitionteam

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| competition_id (competition) | ForeignKey |
| name (name) | CharField |
| leader_id (leader) | ForeignKey |
| created_at (created_at) | DateTimeField |

## learning_competitionteammember

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| team_id (team) | ForeignKey |
| user_id (user) | ForeignKey |
| invitation_status (invitation_status) | CharField |
| joined_at (joined_at) | DateTimeField |

## learning_competitionsubmission

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| registration_id (registration) | OneToOneField |
| project_title (project_title) | CharField |
| description (description) | TextField |
| github_url (github_url) | CharField |
| demo_url (demo_url) | CharField |
| additional_data (additional_data) | JSONField |
| status (status) | CharField |
| organizer_feedback (organizer_feedback) | TextField |
| submitted_at (submitted_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_competitionresult

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| competition_id (competition) | ForeignKey |
| registration_id (registration) | OneToOneField |
| rank (rank) | PositiveIntegerField |
| final_score (final_score) | DecimalField |
| award (award) | CharField |
| is_published (is_published) | BooleanField |

## learning_progress

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| content_type_id (content_type) | ForeignKey |
| object_id (object_id) | PositiveIntegerField |
| status (status) | CharField |
| score (score) | FloatField |
| time_spent_minutes (time_spent_minutes) | PositiveIntegerField |
| completed_at (completed_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## learning_certification

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| track_id (track) | ForeignKey |
| title (title) | CharField |
| description (description) | TextField |
| badge_icon (badge_icon) | CharField |
| passing_score (passing_score) | FloatField |
| is_active (is_active) | BooleanField |
| created_at (created_at) | DateTimeField |

## learning_usercertification

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| certification_id (certification) | ForeignKey |
| earned_at (earned_at) | DateTimeField |
| credential_id (credential_id) | CharField |

## learning_skill

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| name (name) | CharField |
| category (category) | CharField |
| icon (icon) | CharField |

## learning_userskill

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| skill_id (skill) | ForeignKey |
| proficiency (proficiency) | PositiveSmallIntegerField |
| updated_at (updated_at) | DateTimeField |

## learning_emailverificationtoken

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| token_hash (token_hash) | CharField |
| created_at (created_at) | DateTimeField |
| expires_at (expires_at) | DateTimeField |
| used_at (used_at) | DateTimeField |

## learning_passwordresettoken

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| token_hash (token_hash) | CharField |
| created_at (created_at) | DateTimeField |
| expires_at (expires_at) | DateTimeField |
| used_at (used_at) | DateTimeField |

## learning_authenticationauditlog

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| user_id (user) | ForeignKey |
| event (event) | CharField |
| identifier (identifier) | CharField |
| ip_address (ip_address) | GenericIPAddressField |
| user_agent (user_agent) | CharField |
| metadata (metadata) | JSONField |
| created_at (created_at) | DateTimeField |

## learning_adminactionlog

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| actor_id (actor) | ForeignKey |
| actor_role (actor_role) | CharField |
| action (action) | CharField |
| target_type (target_type) | CharField |
| target_id (target_id) | CharField |
| target_label (target_label) | CharField |
| detail (detail) | JSONField |
| ip_address (ip_address) | GenericIPAddressField |
| created_at (created_at) | DateTimeField |

## certificates_certificate

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| public_id (public_id) | CharField |
| credential_id (credential_id) | CharField |
| user_id (user) | ForeignKey |
| course_id (course) | ForeignKey |
| enrollment_id (enrollment) | ForeignKey |
| student_name (student_name) | CharField |
| course_title (course_title) | CharField |
| issued_at (issued_at) | DateTimeField |
| completion_verified_at (completion_verified_at) | DateTimeField |
| final_score (final_score) | FloatField |
| policy_version (policy_version) | PositiveIntegerField |
| status (status) | CharField |
| supersedes_id (supersedes) | ForeignKey |
| issued_by_id (issued_by) | ForeignKey |
| issued_automatically (issued_automatically) | BooleanField |
| pdf_file (pdf_file) | FileField |
| created_at (created_at) | DateTimeField |
| updated_at (updated_at) | DateTimeField |

## certificates_certificateevent

| Column | Type |
|---|---|
| id (id) | BigAutoField |
| certificate_id (certificate) | ForeignKey |
| action (action) | CharField |
| performed_by_id (performed_by) | ForeignKey |
| reason (reason) | TextField |
| snapshot (snapshot) | JSONField |
| created_at (created_at) | DateTimeField |

