"use client";

import { useEffect, useRef } from "react";

interface LazyVideoProps {
  src: string;
  poster: string;
  className?: string;
  label: string;
}

/**
 * Muted, looping background video that only downloads when it scrolls near
 * the viewport. Until then (and for visitors who prefer reduced motion) the
 * poster frame is shown, so the page's first load never pays for the video.
 */
export function LazyVideo({ src, poster, className, label }: LazyVideoProps) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        video.src = src;
        video.play().catch(() => {
          // Autoplay can be refused (e.g. data saver); the poster stays visible.
        });
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(video);
    return () => observer.disconnect();
  }, [src]);

  return (
    <video
      ref={ref}
      muted
      loop
      playsInline
      preload="none"
      poster={poster}
      className={className}
      aria-label={label}
    />
  );
}
