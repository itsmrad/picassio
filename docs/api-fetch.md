# The same with fetch

First make a [key](api.md#1-make-a-key) and, for the short example, a project with a title
(steps 2 and 3 of [your first API call](api.md)).

## Edit a project

Save as `edit.ts` and run with `PROJECT=$PROJECT node edit.ts` (Node 24):

```ts
const API = "http://localhost:8787/api/v1";

async function call(method: string, path: string, body?: object) {
  const response = await fetch(API + path, {
    method,
    headers: {
      authorization: `Bearer ${process.env.PICASSIO_KEY}`,
      "content-type": "application/json",
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

const project = await call("GET", `/projects/${process.env.PROJECT}`);
const { revision } = await call("POST", `/projects/${project.id}/commits`, {
  label: "New title",
  baseRevision: project.revision,
  ops: [{ type: "clip.update", clipId: "clip_2", patch: { text: "Hello from fetch" } }],
});
console.log({ project: project.name, revision });
```

```
{ project: 'My first video', revision: 4 }
```

For the whole job with `fetch`, from upload to the finished file, run
[quickstart.ts](../apps/server/src/reference/quickstart.ts). Its key needs the `export` scope:

```
$ node quickstart.ts holiday.mp4
Saved my-first-video.mp4
```

Next: [live events](events.md), [webhooks](webhooks.md), [limits and errors](limits-and-errors.md).
