import { z } from "zod";
import { STYLE_NAMES, STYLES, styleText } from "../../editing-styles.ts";
import { defineTool } from "./tool.ts";

const list = STYLE_NAMES.map((name) => `${name}: ${STYLES[name]}`).join(" ");

export const editingStyle = defineTool({
  name: "editing_style",
  title: "Reading how this style is edited",
  description: `How videos of one style are edited, for new films and for the user's own recordings. Read it first, before film_guide and script, when the user wants a video or an edit in one of these styles, in the style of a creator, or "like" a kind of video that is here. Not for a video without such a wish, and not for a small change. Choose by what is seen, and only when you know that it fits: for a creator whose videos you do not know well, or whose style is not here, ask for one to three example videos in place of a guess. Then read it again with details before you plan the shots. Styles: ${list}`,
  input: z.object({
    style: z.enum(STYLE_NAMES),
    details: z
      .boolean()
      .default(false)
      .describe("true: every kind of shot, its length, colours, sound, and plans by the second"),
  }),
  does: "read",
  async run(_session, { style, details }) {
    const said = `Read the style: ${style.replaceAll("-", " ")}${details ? ", in detail" : ""}`;
    return { text: await styleText(style, details), said };
  },
});
