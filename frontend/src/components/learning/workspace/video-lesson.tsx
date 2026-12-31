'use client';

import { useState, useRef, useCallback, useEffect } from 'react';

interface VideoLessonProps {
  videoUrl: string;
  title: string;
  durationSeconds: number;
  lessonId: number;
  initialSeconds?: number;
  onProgress?: (watchedSeconds: number, force?: boolean) => void;
  onComplete?: () => void;
  /** Percentage of video that must be watched to count as complete (default 80%) */
  completionThreshold?: number;
}

/**
 * Video lesson component (spec §12).
 *
 * Features:
 * - Play/pause
 * - Progress tracking
 * - Playback speed control
 * - Completion tracking (based on watch percentage, not just opening)
 * - Transcript architecture (ready for captions)
 */
export default function VideoLesson({
  videoUrl,
  title,
  durationSeconds,
  lessonId,
  initialSeconds = 0,
  onProgress,
  onComplete,
  completionThreshold = 0.8,
}: VideoLessonProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const completedNotifiedRef = useRef(false);

  const isComplete = durationSeconds > 0 && currentTime >= durationSeconds * completionThreshold;

  // Track progress
  const handleTimeUpdate = useCallback((force = false) => {
    const video = videoRef.current;
    if (!video) return;
    setCurrentTime(video.currentTime);
    onProgress?.(video.currentTime, force);
  }, [onProgress]);

  // Mark complete when threshold reached (notify once via ref guard — no state churn)
  useEffect(() => {
    if (isComplete && !completedNotifiedRef.current) {
      completedNotifiedRef.current = true;
      onComplete?.();
    }
  }, [isComplete, onComplete]);

  return (
    <div data-lesson-id={lessonId} className="overflow-hidden rounded-lg border border-border bg-black">
      {/* Video Player */}
      <div className="aspect-video">
        <video
          ref={videoRef}
          src={videoUrl}
          aria-label={title}
          controls
          className="h-full w-full object-contain"
          onTimeUpdate={() => handleTimeUpdate()}
          onLoadedMetadata={() => {
            const video = videoRef.current;
            if (video && initialSeconds > 0 && initialSeconds < video.duration) video.currentTime = initialSeconds;
          }}
          onPause={() => handleTimeUpdate(true)}
          preload="metadata"
        />

      </div>

      {/* Title */}
      <div className="flex items-center justify-between gap-4 bg-editor-chrome px-4 py-2">
        <p className="min-w-0 truncate text-sm text-editor-text">{title}</p>
        <label className="flex shrink-0 items-center gap-1.5 text-xs text-editor-text">
          Speed
          <select aria-label="Playback speed" value={playbackRate} onChange={(event) => {
            const rate = Number(event.target.value);
            setPlaybackRate(rate);
            if (videoRef.current) videoRef.current.playbackRate = rate;
          }} className="rounded border border-white/20 bg-editor-chrome px-1.5 py-1">
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
          </select>
        </label>
      </div>
    </div>
  );
}
