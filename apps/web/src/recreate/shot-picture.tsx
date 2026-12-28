import { useState } from "react";
import { cx } from "../ui/cx.ts";

interface Props {
  src?: string;
  alt?: string;
  /** The shape of the video, such as "9:16". Without it, the class gives the size. */
  aspect?: string;
  className?: string;
}
/** A small picture of the video. A shot can lack one, which leaves a plain box. */
export function ShotPicture({ src, alt = "", aspect, className }: Props) {
  const [broken, setBroken] = useState<string | null>(null);
  const [width, height] = (aspect ?? "").split(":").map(Number);
  const shaped = !!width && !!height;
  return (
    <span
      style={shaped ? { aspectRatio: `${width} / ${height}` } : undefined}
      className={cx(
        "shrink-0 self-start overflow-hidden rounded-clip bg-bg-0",
        !className && (shaped && width < height ? "w-18" : "w-24 sm:w-32"),
        className,
      )}
    >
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
