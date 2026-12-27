"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { adminApi } from "@/lib/admin-api";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input, Label, StudioError, Textarea } from "@/components/admin/studio/studio-fields";

interface TrackForm {
  title: string;
  slug: string;
  description: string;
  category: string;
  difficulty: string;
  estimated_hours: string;
  order: string;
  icon: string;
  learning_objectives: string;
}

const EMPTY_FORM: TrackForm = {
  title: "", slug: "", description: "", category: "programming", difficulty: "beginner",
  estimated_hours: "0", order: "0", icon: "", learning_objectives: "",
};

export default function EditTrackPage() {
  const params = useParams();
  const router = useRouter();
  const trackId = Number(params.id);
  const [form, setForm] = useState<TrackForm>(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const update = (key: keyof TrackForm, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const track = await adminApi.getTrack(trackId);
      setForm({
        title: track.title ?? "",
        slug: track.slug ?? "",
        description: track.description ?? "",
        category: track.category ?? "programming",
        difficulty: track.difficulty ?? "beginner",
        estimated_hours: String(track.estimated_hours ?? 0),
        order: String(track.order ?? 0),
        icon: track.icon ?? "",
        learning_objectives: Array.isArray(track.learning_objectives)
          ? track.learning_objectives.join("\n")
          : "",
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load track.");
    } finally {
      setLoading(false);
    }
  }, [trackId]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await adminApi.updateTrack(trackId, {
        title: form.title.trim(),
        slug: form.slug.trim(),
        description: form.description.trim(),
        category: form.category,
        difficulty: form.difficulty,
        estimated_hours: Number(form.estimated_hours) || 0,
        order: Number(form.order) || 0,
        icon: form.icon.trim(),
        learning_objectives: form.learning_objectives
          .split("\n").map((item) => item.trim()).filter(Boolean),
      });
      router.replace("/admin/tracks");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Track could not be saved.");
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="animate-pulse space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/admin/tracks" className="mb-2 inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="mr-1 h-4 w-4" />Back to tracks
        </Link>
        <h1 className="text-3xl font-bold tracking-tight">Edit Learning Track</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Update how this track appears to learners. Publication is managed from the tracks list.
        </p>
      </div>
      <form onSubmit={submit} className="space-y-5 rounded-xl border border-border bg-card p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Label htmlFor="track-title">Track name</Label><Input id="track-title" value={form.title} onChange={(e) => update("title", e.target.value)} required /></div>
          <div><Label htmlFor="track-slug">URL slug</Label><Input id="track-slug" value={form.slug} onChange={(e) => update("slug", e.target.value)} required /></div>
        </div>
        <div><Label htmlFor="track-description">Description</Label><Textarea id="track-description" value={form.description} onChange={(e) => update("description", e.target.value)} rows={5} required /></div>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="text-sm font-medium">Category
            <select className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2" value={form.category} onChange={(e) => update("category", e.target.value)}>
              {[["programming", "Programming"], ["school_board", "School & Board Education"], ["web", "Web Development"], ["ai", "Artificial Intelligence"], ["other", "Other"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">Difficulty
            <select className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2" value={form.difficulty} onChange={(e) => update("difficulty", e.target.value)}>
              {["beginner", "intermediate", "advanced"].map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <div><Label htmlFor="track-hours">Estimated hours</Label><Input id="track-hours" type="number" min="0" value={form.estimated_hours} onChange={(e) => update("estimated_hours", e.target.value)} /></div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Label htmlFor="track-order">Display order</Label><Input id="track-order" type="number" value={form.order} onChange={(e) => update("order", e.target.value)} /></div>
          <div><Label htmlFor="track-icon">Icon name (optional)</Label><Input id="track-icon" value={form.icon} onChange={(e) => update("icon", e.target.value)} placeholder="code, brain, graduation-cap" /></div>
        </div>
        <div><Label htmlFor="track-objectives">Learning objectives (one per line)</Label><Textarea id="track-objectives" value={form.learning_objectives} onChange={(e) => update("learning_objectives", e.target.value)} rows={4} /></div>
        {error && <StudioError message={error} />}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save changes"}</Button>
        </div>
      </form>
    </div>
  );
}
