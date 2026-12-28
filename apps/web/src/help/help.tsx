/** The guides, searched and read. Loaded when Help is first opened. */
import { ChevronLeft } from "lucide-react";
import { isValidElement, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { anchor, guides, linkTarget, picture, searchGuides } from "./guides.ts";

const PROSE =
  "flex flex-col gap-3 wrap-break-word outline-none [&_a]:underline [&_a]:underline-offset-2 [&_code]:rounded-clip [&_code]:bg-bg-3 [&_code]:px-1 [&_code]:text-sm [&_h1]:text-lg [&_:is(h1,h2,h3,h4)]:font-semibold [&_:is(ul,ol)]:flex [&_:is(ul,ol)]:flex-col [&_:is(ul,ol)]:gap-1 [&_:is(ul,ol)]:pl-5 [&_ol]:list-decimal [&_ul]:list-disc [&_pre]:overflow-x-auto [&_pre]:rounded-clip [&_pre]:bg-bg-3 [&_pre]:p-2 [&_strong]:font-semibold [&_table]:block [&_table]:overflow-x-auto [&_:is(td,th)]:pr-3 [&_:is(td,th)]:text-left [&_:is(td,th)]:align-top [&_img]:max-w-full [&_img]:rounded-clip [&>*]:shrink-0";

interface Place {
  guide: string;
  section?: string;
}

/** The guide last read, so that closing Help does not lose it. */
let last: Place | null = null;

export default function Help() {
  const [typed, setTyped] = useState("");
  const [place, setPlace] = useState(last);
  const go = (to: Place | null) => {
    last = to;
    setPlace(to);
  };
  const guide = guides.find((g) => g.name === place?.guide);
  return (
    <div className="h-[min(560px,70dvh)]">
      {guide ? (
        <div className="flex h-full flex-col items-start gap-2">
          <Button look="quiet" onClick={() => go(null)}>
            <ChevronLeft aria-hidden /> All guides
          </Button>
          <Page key={guide.name} text={guide.text} place={place!} go={go} />
        </div>
      ) : (
        <div className="flex h-full flex-col gap-2">
          <Input
            // On a phone, focus would bring up the keyboard over the list.
            autoFocus={matchMedia("(pointer: fine)").matches}
            type="search"
            aria-label="Search the guides"
            placeholder="Search the guides"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <List typed={typed} open={(name) => go({ guide: name })} />
        </div>
      )}
    </div>
  );
}

function List({ typed, open }: { typed: string; open(name: string): void }) {
  const found = searchGuides(typed);
  if (!found.length) {
    return (
      <p role="status" className="text-text-2">
        No guide has these words. Try other words.
      </p>
    );
  }
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto">
      {found.map(({ guide, line }) => (
        <li key={guide.name}>
          <button
            type="button"
            onClick={() => open(guide.name)}
            className="flex min-h-8 w-full flex-col justify-center rounded-clip px-2 py-1 text-left touch:min-h-11 hover:bg-bg-3"
          >
            <span>{guide.title}</span>
            {line && <span className="line-clamp-2 text-sm text-text-2">{line}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

const textOf = (node: ReactNode): string => {
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return typeof node === "string" ? node : "";
};

function Page({ text, place, go }: { text: string; place: Place; go(to: Place): void }) {
  const page = useRef<HTMLElement>(null);
  // The link that was followed is gone, so the focus moves to the page it led to.
  useLayoutEffect(() => {
    const heading =
      place.section && page.current?.querySelector(`[id="${CSS.escape(place.section)}"]`);
    page.current?.focus({ preventScroll: true });
    if (heading) heading.scrollIntoView();
    else page.current?.scrollTo({ top: 0 });
  }, [place]);

  const heading =
    (Tag: "h2" | "h3") =>
    ({ children }: { children?: ReactNode }) => <Tag id={anchor(textOf(children))}>{children}</Tag>;
  const components: Components = {
    h2: heading("h2"),
    h3: heading("h3"),
    img: ({ src, alt }) => <img src={picture(String(src))} alt={alt} loading="lazy" />,
    a: ({ href = "", children }) => {
      const to = linkTarget(href, place.guide);
      if (!to) return <>{children}</>;
      if ("address" in to) {
        return (
          <a href={to.address} target="_blank" rel="noreferrer">
            {children}
          </a>
        );
      }
      return (
        <a
          href={href}
          onClick={(event) => {
            event.preventDefault();
            go(to);
          }}
        >
          {children}
        </a>
      );
    },
  };
  return (
    <article ref={page} tabIndex={-1} className={`min-h-0 w-full flex-1 overflow-y-auto ${PROSE}`}>
      <Markdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </Markdown>
    </article>
  );
}
