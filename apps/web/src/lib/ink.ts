import { mixColors, textOn } from "@picassio/render/color";

/** A project's background as the picture shows it: a see-through one has black behind it. */
export const onBlack = (background: string) =>
  mixColors(
    "#000000",
    background.slice(0, 7),
    Number.parseInt(background.slice(7) || "ff", 16) / 255,
  );

/** Black or white, whichever reads better on this project background. */
export const inkOn = (background: string) => textOn(onBlack(background));
