import { Check } from "lucide-react";
import { useState } from "react";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import type { Offer } from "./types.ts";
import { dollars } from "./words.ts";

interface Props {
  offer: Offer;
  /** Only the newest price can be answered, and not while an answer is being written. */
  open: boolean;
  /** False when it did not arrive. */
  onAnswer(accept: boolean): Promise<boolean>;
}

/** What each kind of price says. The number on the button becomes the limit. */
function wordsFor({ kind, items, usd, upToUsd }: Offer) {
  const [about, most] = [dollars(usd), dollars(upToUsd)];
  if (kind === "more") {
    return {
      name: "More money needed",
      items: "Left to make",
      price: `About ${about}, never more than ${most} more. What is made so far is kept.`,
      yes: `Continue, up to ${most} more`,
    };
  }
  return {
    name: "Plan",
    items: "To make",
    price: items.length ? `About ${about}, never more than ${most}.` : "Nothing to pay.",
    yes: items.length ? `Yes, make it, up to ${most}` : "Yes, make it",
  };
}

/** A plan with its price, or work that stopped at its limit. */
export function OfferCard({ offer, open, onAnswer }: Props) {
  const [sending, setSending] = useState(false);
  const { lines, items, free, notes, status } = offer;
  const words = wordsFor(offer);
  const answer = async (accept: boolean) => {
    setSending(true);
    await onAnswer(accept);
    setSending(false);
  };
  return (
    <section
      aria-label={words.name}
      className="flex flex-col gap-3 rounded-dialog border border-line bg-bg-2 p-3"
    >
      {offer.kind === "more" && <h3 className="font-semibold">Stopped at the limit</h3>}
      {lines.length > 0 && (
        <dl className="flex flex-col gap-2">
          {lines.map(({ label, text }) => (
            <div key={label}>
              <dt className="text-sm text-text-2">{label}</dt>
              <dd className="whitespace-pre-wrap break-words">{text}</dd>
            </div>
          ))}
        </dl>
      )}
      <div>
        <h4 className="text-sm text-text-2">{words.items}</h4>
        <ul className="flex flex-col gap-1">
          {free && <li>{free}</li>}
          {items.map((item) => (
            <li key={item.what} className="flex justify-between gap-3">
              <span className="min-w-0 break-words">{item.what}</span>
              <span className="flex-none text-text-2">{dollars(item.usd)}</span>
            </li>
          ))}
        </ul>
      </div>
      {notes.map((note) => (
        <p key={note} className="text-sm text-warn">
          <KeyMessage>{note}</KeyMessage>
        </p>
      ))}
      <p className="font-medium">{words.price}</p>
      {status === "open" && open && (
        <div className="flex flex-wrap gap-2">
          <Button look="primary" disabled={sending} onClick={() => void answer(true)}>
            {words.yes}
          </Button>
          <Button disabled={sending} onClick={() => void answer(false)}>
            Not now
          </Button>
        </div>
      )}
      {status === "agreed" && (
        <p className="flex items-center gap-2 text-sm text-text-2">
          <Check size={14} className="text-ok" aria-hidden />
          You agreed to this.
        </p>
      )}
      {status === "declined" && <p className="text-sm text-text-2">You said not now.</p>}
    </section>
  );
}
