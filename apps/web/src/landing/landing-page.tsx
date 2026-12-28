import { useEffect } from "react";
import { Link } from "wouter";
import { Ask } from "./ask.tsx";
import { startWith } from "./kept-sentence.ts";
import "./landing.css";

const EXAMPLE = "A 30 second story about a fox who digs for treasure and finds a friend.";

export function LandingPage() {
  useEffect(() => {
    // Written once, in index.html.
    document.title = document.querySelector<HTMLMetaElement>('meta[property="og:title"]')!.content;
    return () => {
      document.title = "Picassio";
    };
  }, []);
  return (
    <div className="landing">
      <header>
        <strong>Picassio</strong>
        <Link href="/sign-in">Sign in</Link>
      </header>
      <main>
        <h1>Type a sentence. Get a video you can post.</h1>
        <Ask label="What is your video about?" send="Make my video" placeholder={EXAMPLE} />
        <section aria-labelledby="examples">
          <h2 id="examples">Not sure what to write?</h2>
          <p>{EXAMPLE}</p>
          <button type="button" onClick={() => startWith(EXAMPLE)}>
            Make one like this
          </button>
        </section>
        <section aria-labelledby="needs">
          <h2 id="needs">What you need</h2>
          <p>Your own API key, or Picassio and Claude Code on your own computer.</p>
        </section>
        <Ask label="Now yours" send="Make my video" placeholder={EXAMPLE} />
      </main>
    </div>
  );
}
