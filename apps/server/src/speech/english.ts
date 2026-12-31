import { spokenLanguage } from "@picassio/core";

/** Common words that are not English: Spanish, French, German, Portuguese, Italian, Indonesian. */
const OTHERS = new Set(
  `que por para una esta este está como pero hola muy nuestra nuestro bienvenidos gracias buenos buenas
  les une vous nous avec dans pour sur sont bonjour merci
  der und ist nicht ein eine ich wir sie für auf dem über guten
  não você uma bom nossa nosso obrigado
  che sono nel della benvenuti ciao grazie buongiorno
  yang dengan untuk ini itu tidak selamat terima kasih`.split(/\s+/),
);
const ENGLISH = new Set(
  `the and of to is it you with that this we are was be by from have has not your our my they he she will can
  what how when now`.split(/\s+/),
);

/**
 * A guess from common words, for a text whose language nobody named. When in doubt it is English.
 * shortcut: knows a few words of seven languages. Ask the model that checks for real people if it matters more.
 */
export function isNotEnglish(text: string): boolean {
  if (spokenLanguage(text) === "hi-Latn") return true;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const count = (known: Set<string>) => words.filter((word) => known.has(word)).length;
  return count(OTHERS) > count(ENGLISH);
}
