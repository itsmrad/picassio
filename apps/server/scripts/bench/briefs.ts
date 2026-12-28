/** The same briefs for every way of working. Facts are given where the judge must be able to check them. */
export const BRIEFS: Record<string, { seconds: number; brief: string }> = {
  b30: {
    seconds: 30,
    brief: `A 30 second launch video for Lumen, a made-up app that turns a photo of a receipt into an expense entry. For freelancers.
Say: it reads a receipt in 2 seconds, works in 14 languages, and is free for 20 receipts a month. End with "Snap it. Done."
Do not mention other apps, and do not promise tax savings.`,
  },
  b60: {
    seconds: 60,
    brief: `A 60 second explainer: what restarting your home router really does, and when it helps. For people who are not technical.
Explain that a restart clears its memory and makes it connect again. Say to wait 30 seconds before plugging it back in.
Make clear that a restart is not a factory reset, which deletes your settings. No jargon without a plain explanation.`,
  },
  b180: {
    seconds: 180,
    brief: `A 3 minute explainer about compound interest for people in their twenties.
Use this example: 100 dollars a month at 7% a year. After 10 years about 17,300 dollars, after 30 years about 122,000, after 40 years about 262,000. Say how much of that was paid in: 12,000, 36,000, and 48,000.
Come back to one image, a snowball, at the start and at the end. Say that 7% is an example and not a promise. Name no banks or funds.`,
  },
  b300: {
    seconds: 300,
    brief: `A 5 minute explainer: why the sky is blue and sunsets are red. For curious 12 year olds, but not childish.
Order: a surprising question, what light is made of, why air scatters blue light more than red, why the sky is not violet, why sunsets are red, what the sky looks like on Mars and on the Moon, and one experiment to try at home with a glass of water and a little milk.
Keep one recurring character, a photon called Pip, who always looks the same.`,
  },
  b1200: {
    seconds: 1200,
    brief: `A 20 minute documentary: how the shipping container changed the world, from the docks of the 1950s to today. For curious adults.
Follow one crate of coffee as the thread: loaded by hand in 1956 in the first part, and in a container today in the last.
Cover: work on the docks before containers, the first container voyage from Newark to Houston in April 1956, the fight over standard sizes, what happened to dock workers and old ports, how it changed what we buy, and what could change next.
Be fair to those who lost their work. Use only figures you are sure of.`,
  },
};
