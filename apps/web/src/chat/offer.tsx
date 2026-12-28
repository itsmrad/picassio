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

/** A plan with its price, or work that stopped at its limit. The number on the button is the limit. */
export function OfferCard({ offer, open, onAnswer }: Props) {
  const [sending, setSending] = useState(false);
  const { kind, lines, items, notes, usd, upToUsd, status } = offer;
  const isPlan = kind === "plan";
  const answer = async (accept: boolean) => {
    setSending(true);
    await onAnswer(accept);
    setSending(false);
  };
  return (
    <section
      aria-label={isPlan ? "Plan" : "More money needed"}
      className="flex flex-col gap-3 rounded-dialog border border-line bg-bg-2 p-3"
    >
      {isPlan ? (
        <dl className="flex flex-col gap-2">
          {lines.map(({ label, text }) => (
            <div key={label}>
              <dt className="text-sm text-text-2">{label}</dt>
              <dd className="whitespace-pre-wrap break-words">{text}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <h3 className="font-semibold">Stopped at the limit</h3>
      )}
      <div>
        <h4 className="text-sm text-text-2">{isPlan ? "To make" : "Left to make"}</h4>
        <ul className="flex flex-col">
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
      <p className="font-medium">
        About {dollars(usd)}, never more than {dollars(upToUsd)}
        {!isPlan && " more. What is made so far is kept"}.
      </p>
      {status === "open" && open && (
        <div className="flex flex-wrap gap-2">
          <Button look="primary" disabled={sending} onClick={() => void answer(true)}>
            {isPlan
              ? `Yes, make it, up to ${dollars(upToUsd)}`
              : `Continue, up to ${dollars(upToUsd)} more`}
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
