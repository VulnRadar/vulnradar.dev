"use client";

import { useState, type ReactNode } from "react";
import Image, { type ImageProps } from "next/image";

/**
 * Somebody's picture, with what to show when there is none or it fails to
 * load. Provider pictures live on the provider's server, which deletes the
 * file when the person changes it, so any of them can break at any time.
 */
export function AvatarPicture({
  src,
  fallback,
  alt,
  ...props
}: Omit<ImageProps, "src" | "onError"> & {
  src: string | null | undefined;
  fallback: ReactNode;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return fallback;
  return (
    <Image
      {...props}
      src={src}
      alt={alt}
      // A server-rendered picture can fail before React attaches onError.
      ref={(img) => {
        if (img?.complete && img.naturalWidth === 0) setFailed(src);
      }}
      onError={() => setFailed(src)}
    />
  );
}
