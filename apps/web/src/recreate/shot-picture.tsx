import { useState } from "react";
import { cx } from "../ui/cx.ts";

/** A small picture of the video. A shot can lack one, which leaves a plain box. */
export function ShotPicture({ src, alt = "", className }: Props) {
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className={cx("shrink-0 overflow-hidden rounded-clip bg-bg-0", className)}>
      {src && src !== broken && (
        <img
          alt={alt}
          loading="lazy"
          src={src}
          onError={() => setBroken(src)}
          className="size-full object-cover"
        />
      )}
    </span>
  );
}
interface Props {
  src?: string;
  alt?: string;
  className?: string;
}
