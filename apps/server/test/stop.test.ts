import { request } from "node:http";
import { expect, test } from "vitest";
import { startProcess } from "./process.ts";

test("a server that is told to stop ends event streams and finishes a request under way", async () => {
  const { url, server, ended, close } = await startProcess();
  try {
    const signUp = await fetch(`${url}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: url },
      body: JSON.stringify({ name: "a", email: "a@example.com", password: "a long password" }),
    });
    const cookie = signUp.headers.getSetCookie()[0]!.split(";")[0]!;
    const stream = await fetch(`${url}/api/events`, { headers: { cookie } });
    const heard = stream.text();

    const body = JSON.stringify({ name: "Half sent" });
    const headers = {
      ...{ cookie, origin: url, "content-type": "application/json" },
      "content-length": body.length,
    };
    const post = request(`${url}/api/projects`, { method: "POST", headers });
    const answer = new Promise<number | undefined>((resolve, reject) => {
      post.on("response", (response) => resolve(response.resume().statusCode));
      post.on("error", reject);
    });
    post.write(body.slice(0, 5));
    // Long enough for the server to have the first half.
    await new Promise((resolve) => setTimeout(resolve, 300));

    const asked = Date.now();
    server.kill("SIGTERM");
    expect(await heard).toContain("event: hello");
    post.end(body.slice(5));
    expect(await answer).toBe(201);
    expect(await ended).toBe(0);
    expect(Date.now() - asked).toBeLessThan(6000);
  } finally {
    close();
  }
}, 150_000);
