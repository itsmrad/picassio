import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { anchor, guides, linkTarget, picture, searchGuides } from "../src/help/guides.ts";

describe("the guides in the app", () => {
  test("every link between them leads somewhere, and every picture is there", () => {
    for (const { name, text } of guides) {
      for (const [, image, href] of text.matchAll(/(!?)\[[^\]]*\]\(([^)]+)\)/g)) {
        if (image) expect(picture(href!), `${name}: ${href}`).toBeDefined();
        else if (/^([\w-]+\.md|#)/.test(href!)) {
          const to = linkTarget(href!, name);
          expect(to, `${name}: ${href}`).not.toBeNull();
          if (to && "guide" in to && to.section) {
            const { text } = guides.find((g) => g.name === to.guide)!;
            const headings = [...text.matchAll(/^#{2,3} (.+)$/gm)];
            expect(
              headings.map((h) => anchor(h[1]!.replaceAll("`", ""))),
              href,
            ).toContain(to.section);
          }
        }
      }
    }
  });

  test("search wants every word, and puts titles first", () => {
    expect(guides[0]!.name).toBe("first-video");
    expect(searchGuides("")).toHaveLength(guides.length);
    expect(searchGuides("BACKUP restore")[0]!.guide.name).toBe("backup-and-restore");
    expect(searchGuides("backup zzzz")).toEqual([]);
  });

  test("files of the source code are not links", () => {
    expect(linkTarget("../DEPLOYMENT.md", "updating")).toBeNull();
    expect(linkTarget("https://bun.sh", "updating")).toEqual({ address: "https://bun.sh" });
  });

  test("the image of the server is built with them", () => {
    const left = readFileSync(new URL("../../../.dockerignore", import.meta.url), "utf8");
    expect(left.split("\n")).not.toContain("docs");
  });
});
