# Your first API call

This page goes from nothing to an edited video project, with `curl` and then with `fetch`. You need a
[running Picassio](getting-started.md), `curl`, [`jq`](https://jqlang.org), and a short MP4 file named
`holiday.mp4`. The full reference is at `/docs/api` on your server.

These examples use `npm run dev`: the API is at port 8787, and `APP_URL` is port 5173. With Docker
Compose, use `http://localhost:8787` for both.

## 1. Make a key

There is no screen for keys yet. Sign up (or use `sign-in/email` if you have an account), then make a
[key](keys-and-limits.md):

```sh
export PICASSIO=http://localhost:8787
curl -s -c cookies.txt $PICASSIO/api/auth/sign-up/email \
  -H 'Origin: http://localhost:5173' -H 'Content-Type: application/json' \
  -d '{"name":"Ana","email":"ana@example.com","password":"a long test password"}' | jq '{user: .user.email}'
export PICASSIO_KEY=$(curl -s -b cookies.txt $PICASSIO/api/api-keys \
  -H 'Origin: http://localhost:5173' -H 'Content-Type: application/json' \
  -d '{"name":"My script","scopes":["read","edit","export"],"monthlyLimitUsd":5}' | jq -r .key)
```

```json
{
  "user": "ana@example.com"
}
```

## 2. Make a project and upload

```sh
API=$PICASSIO/api/v1
AUTH="Authorization: Bearer $PICASSIO_KEY"
PROJECT=$(curl -s $API/projects -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"name":"My first video"}' | jq -r .id)

SIZE=$(wc -c < holiday.mp4 | tr -d ' ')
ASSET=$(curl -s $API/assets -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"name\":\"holiday.mp4\",\"mime\":\"video/mp4\",\"sizeBytes\":$SIZE,\"projectId\":\"$PROJECT\"}" \
  | jq -r .asset.id)
curl -s -X PUT "$API/assets/$ASSET/upload?offset=0" -H "$AUTH" \
  -H 'Content-Type: application/octet-stream' --data-binary @holiday.mp4; echo
curl -s -X POST $API/assets/$ASSET/upload/finish -H "$AUTH" | jq '{status}'
until curl -s $API/assets/$ASSET -H "$AUTH" > asset.json; [ $(jq -r .status asset.json) != processing ]; do sleep 1; done
jq '{status, durationMs, width, height, hasAudio}' asset.json
```

```
{"received":546686}
{
  "status": "processing"
}
{
  "status": "ready",
  "durationMs": 5000,
  "width": 640,
  "height": 360,
  "hasAudio": true
}
```

A file larger than `partBytes` (16 MB) goes up in several parts.
[quickstart.sh](../apps/server/src/reference/quickstart.sh) shows the loop.

## 3. Edit

One request can hold many [operations](../packages/core/src/ops.ts). All happen, or none.

```sh
jq '{label: "First cut", ops: [
  {type: "asset.add", asset: {id, kind, name, durationMs, width, height, hasAudio}},
  {type: "clip.add", trackId: "trk_main",
   clip: {type: "video", id: "clip_1", assetId: .id, startMs: 0, durationMs: .durationMs}},
  {type: "clip.add", trackId: "trk_overlay",
   clip: {type: "text", id: "clip_2", text: "Hello", startMs: 0, durationMs: 2000}}
]}' asset.json > ops.json
curl -s $API/projects/$PROJECT/commits -H "$AUTH" -H 'Content-Type: application/json' \
  -d @ops.json | jq -c '{revision, clips: [.doc.tracks[].clips[].id]}'
curl -s -X POST $API/projects/$PROJECT/undo -H "$AUTH" -H 'Content-Type: application/json' -d '{}' | jq -c '{revision}'
curl -s -X POST $API/projects/$PROJECT/redo -H "$AUTH" -H 'Content-Type: application/json' -d '{}' | jq -c '{revision}'
```

```
{"revision":1,"clips":["clip_1","clip_2"]}
{"revision":2}
{"revision":3}
```

Open the project in the app to see it. The app cannot export a finished video file yet.

## The same with fetch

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

For the whole job with `fetch`, upload included, run
[quickstart.ts](../apps/server/src/reference/quickstart.ts):

```
$ node quickstart.ts holiday.mp4
{ project: 'prj_jifw9i2mgc5h', revision: 1 }
```

Next: [live events](events.md), [webhooks](webhooks.md), [limits and errors](limits-and-errors.md).
