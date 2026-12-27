/**
 * Shared DTOs for the users module.
 *
 * Mirrors the Django AuthUserSerializer shape that the frontend already
 * consumes: GET /auth/me/ returns { user, profile, ...flat profile keys }.
 */

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  date_joined: string;
  role: string;
  email_verified: boolean;
  is_super_admin: boolean;
}

export interface ProfileFields {
  avatar: string;
  bio: string;
  institution: string;
  education_level: string;
  github_url: string;
  linkedin_url: string;
}

export interface UserProfileData extends ProfileFields {
  full_name: string;
  role: string;
  email_verified: boolean;
  email_verified_at: string | null;
  xp_points: number;
  streak_days: number;
  level: number;
  last_active_at: string | null;
  created_at: string;
}

/** Payload of `GET /auth/me/` — nested `user`/`profile` plus flat profile keys,
 * matching the Django AuthUserSerializer the frontend expects.
 */
export interface MePayload extends ProfileFields {
  user: AuthUser;
  profile: UserProfileData;
  role: string;
  email_verified: boolean;
  xp_points: number;
  streak_days: number;
  level: number;
  last_active_at: string | null;
  created_at?: string;
  location?: string;
  website_url?: string;
  is_profile_public?: boolean;
  show_badges?: boolean;
  show_activity?: boolean;
  show_courses?: boolean;
  notification_preferences?: Record<string, unknown>;
  longest_streak?: number;
}

export interface UserRow extends Record<string, unknown> {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  is_staff: boolean;
  is_superuser?: boolean;
  date_joined: unknown;
  role: unknown;
  email_verified: unknown;
  email_verified_at: unknown;
  xp_points: unknown;
  streak_days: unknown;
  level: unknown;
  last_active_at: unknown;
  created_at?: unknown;
  notification_preferences?: unknown;
  location?: unknown;
  website_url?: unknown;
  is_profile_public?: unknown;
  show_badges?: unknown;
  show_activity?: unknown;
  show_courses?: unknown;
  longest_streak?: unknown;
}

export function userDto(row: UserRow): AuthUser {
  const fullName =
    ((asText(row.first_name) + " " + asText(row.last_name)).trim() ||
      asText(row.username));

  return {
    id: asInt(row.id),
    username: asText(row.username),
    email: asText(row.email),
    first_name: asText(row.first_name),
    last_name: asText(row.last_name),
    full_name: fullName,
    date_joined: isoOrEmpty(row.date_joined),
    role: asRole(row.role, Boolean(row.is_staff || row.is_superuser)),
    email_verified: asBool(row.email_verified),
    is_super_admin: asBool(row.is_staff || row.is_superuser),
  };
}

export function profileDto(row: UserRow): UserProfileData {
  const fullName =
    ((asText(row.first_name) + " " + asText(row.last_name)).trim() ||
      asText(row.username));

  return {
    avatar: avatarUrlValue(row.avatar),
    bio: asText(row.bio),
    institution: asText(row.institution),
    education_level: asText(row.education_level),
    github_url: asText(row.github_url),
    linkedin_url: asText(row.linkedin_url),
    full_name: fullName,
    role: asRole(row.role, Boolean(row.is_staff || row.is_superuser)),
    email_verified: asBool(row.email_verified),
    email_verified_at: isoOrNull(row.email_verified_at),
    xp_points: asInt(row.xp_points),
    streak_days: asInt(row.streak_days),
    level: asInt(row.level),
    last_active_at: isoOrNull(row.last_active_at),
    created_at: isoOrEmpty(row.created_at ?? row.date_joined),
  };
}

/** Build the nested me/ payload the frontend expects. */
export function mePayload(userRow: UserRow, profileRow: UserRow): MePayload {
  const user = userDto(userRow);
  const profile = profileDto(profileRow);
  return {
    ...profile,
    user,
    profile,
    role: profile.role,
    email_verified: profile.email_verified,
    xp_points: profile.xp_points,
    streak_days: profile.streak_days,
    level: profile.level,
    last_active_at: profile.last_active_at,
  };
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
  }
  return 0;
}

function asBool(value: unknown): boolean {
  return value === true || value === "t" || value === 1 || value === "1";
}

function isoOrNull(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isoOrEmpty(value: unknown): string {
  return isoOrNull(value) ?? "";
}

export function normalizeRole(value: unknown, isPrivileged = false): string {
  const text = asText(value);
  if (isPrivileged) return "administrator";
  if (text === "admin") return "administrator";
  if (text === "mentor") return "instructor";
  return text || "student";
}

function asRole(value: unknown, isPrivileged = false): string {
  return normalizeRole(value, isPrivileged);
}

function avatarUrlValue(value: unknown): string {
  return typeof value === "string" && value ? value : "";
}
