/** Common words that are not English, in Latin letters: Spanish, French, German, Portuguese, Italian, Hindi, Indonesian. */
const OTHERS = new Set(
  `que por para una esta este está como pero hola muy nuestra nuestro bienvenidos gracias buenos buenas
  les une vous nous avec dans pour sur sont bonjour merci
  der und ist nicht ein eine ich wir sie für auf dem über guten
  não você uma bom nossa nosso obrigado
  che sono nel della benvenuti ciao grazie buongiorno
  hai hain aap yeh kya mein nahi nahin aur aaj bhi karo apna apne aapka aapke bahut accha doston raha rahe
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
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const count = (known: Set<string>) => words.filter((word) => known.has(word)).length;
  return count(OTHERS) > count(ENGLISH);
}
