import type { ProjectDoc } from "@picassio/core";
import { z } from "zod";
import { AppError } from "../errors.ts";
import { opensOnWords } from "./check/opening.ts";
import type { EditSession } from "./session.ts";

/** Keeps films from opening on words over a background, at the moment when somebody lays them there. */

export const OpeningAsked = z
  .string()
  .max(300)
  .optional()
  .describe(
    "Only if the user asked that the video starts with words alone, such as their title: their own words that say so, copied",
  );

const plain = (text: string) => (text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(" ");

/** The person's wish wins, but only in words that they really wrote. A program from outside is believed. */
export function hearWish(session: EditSession, quote: string | undefined) {
  const said = plain(quote ?? "");
  if (!said) return;
  if (session.asked !== undefined && !plain(session.asked).includes(said)) {
    const text =
      "The user did not write that. Copy their own words, or open the film on a picture and lay the words over it.";
    throw new AppError(422, "not_asked", text);
  }
  session.opensAsAsked = quote;
}

/** Before words are laid at the start with nothing behind them. A film that opened so before stays as it is. */
export function refuseWordsFirst(session: EditSession, after: ProjectDoc) {
  if (session.opensAsAsked || !opensOnWords(after) || opensOnWords(session.doc)) return;
  const text =
    "Not added: the film would open on words over a background, and people scroll on. First lay a picture at 0 in which the subject of this film does something: film_scene, a clip or photo with add_media, or a graphic that draws a thing. Then lay these words over it.";
  throw new AppError(422, "opens_on_words", text);
}

/** After an edit that is not about words, such as a cut, but leaves words alone at the start. */
export function openingNote(before: ProjectDoc, session: EditSession): string {
  if (session.opensAsAsked || !opensOnWords(session.doc) || opensOnWords(before)) return "";
  return "\nThe video opens on words over a background now, and people scroll on. If you are making a new film, put a picture of its subject there. If the user asked for this edit, leave it and say so.";
}
