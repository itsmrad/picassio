import { expect, test } from "vitest";
import { read } from "../src/lib/api.ts";

test.each([
  ["is cut off", '{"revision": 4, "eff'],
  ["is a page of something in between", "<html>Please sign in to the network</html>"],
])("an answer that %s counts as no connection, so that an edit is sent again", async (_, body) => {
  await expect(read(Promise.resolve(new Response(body)))).rejects.toMatchObject({
    status: 0,
    code: "offline",
  });
});
