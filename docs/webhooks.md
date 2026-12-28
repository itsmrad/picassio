# Webhooks

A webhook is a message Picassio sends to your server. You choose the events:

| Event | When | `data.status` |
|---|---|---|
| `export.finished` | An [export](export-and-agent.md) has ended | `succeeded`, `failed` |
| `run.finished` | A [whole video](whole-videos-api.md) has ended | `succeeded`, `failed` |
| `run.waiting` | A whole video waits for you | `review`: read the script. `paused`: a spending limit was reached, or your balance at a provider is empty |

Nothing is sent for work that you stop. The exception is making scenes of a finished video again: if you
stop that, the video stays as it was, and `run.finished` is sent once more.

A webhook keeps the events it was made with, so add a new one to hear of others.

## 1. Receive and check

Copy [verify-webhook.ts](../apps/server/src/reference/verify-webhook.ts) beside this `receiver.ts`:

```ts
import { createServer } from "node:http";
import { isFromPicassio } from "./verify-webhook.ts";

createServer(async (request, response) => {
  let body = "";
  for await (const piece of request.setEncoding("utf8")) body += piece;
  const headers = new Headers(request.headers as Record<string, string>);
  const real = isFromPicassio(process.env.WEBHOOK_SECRET!, headers, body);
  console.log(real ? "real" : "NOT real", headers.get("webhook-id"), body);
  response.writeHead(real ? 204 : 401).end();
}).listen(9000);
```

## 2. Add the webhook

Open **Settings**, then **Webhooks**, to add one, send a test, pause it, and send a failed message again.

Through the API, webhooks are made while signed in (see [`cookies.txt`](api.md#1-make-a-key)), not with a
key. The address must start with `https://`. To try on your own computer, put `WEBHOOK_ALLOW_PRIVATE=true` in
`.env.local` and start Picassio again.

```sh
curl -s -b cookies.txt $PICASSIO/api/webhooks \
  -H 'Origin: http://localhost:5173' -H 'Content-Type: application/json' \
  -d '{"url":"http://localhost:9000/","events":["export.finished","run.finished","run.waiting"]}' > hook.json
export WEBHOOK_SECRET=$(jq -r .secret hook.json)
node receiver.ts &
sleep 3 # Wait until it listens: a test is sent only once.
curl -s -b cookies.txt -X POST $PICASSIO/api/webhooks/$(jq -r .id hook.json)/test \
  -H 'Origin: http://localhost:5173'; echo
```

The receiver prints the test, and later one line for each event:

```
real tsk_24r4r7spapna {"type":"test","createdAt":"2026-12-27T22:41:28.025Z","data":{"message":"It works."}}
real tsk_vtshrpub2jl0 {"type":"export.finished","createdAt":"2026-12-27T22:41:37.835Z","data":{"jobId":"tsk_2333eva86ssf","projectId":"prj_z7porue91t4f","status":"succeeded","result":{"assetId":"ast_p5qb1oe48ocs","revision":3},"error":null}}
```

A message without a good signature gets `401`:

```sh
curl -s -w '%{http_code}\n' -X POST http://localhost:9000/ -d '{}'
```

## The signature

Three headers come with each message: `webhook-id`, `webhook-timestamp` (seconds), and
`webhook-signature`, which is `v1,` and the base64 HMAC-SHA256 of `id.timestamp.body`. The key is the
part of the secret after `whsec_`, decoded from base64. Use the body exactly as it arrived.

## Rules

- Answer with a 2xx status within 10 seconds. Otherwise Picassio tries 6 times in all, waiting longer
  each time. A test is tried once.
- The same message can arrive twice. Remember each `webhook-id`.
- Redirects are not followed. You can have 10 webhooks.
- `GET /api/webhooks` shows `lastSentAt` and `lastError`; `DELETE /api/webhooks/:id` removes one.
