# Export a video and ask the agent

In the app, use [Export and the chat](first-video.md). Your program can export and ask the agent too.
Set `API` and `AUTH` and make a project as in [your first API call](api.md).

## Export

The key needs the `export` scope. This is free: your server does the work.

```sh
JOB=$(curl -s $API/projects/$PROJECT/exports -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"format":"mp4","resolution":360}' | jq -r .id)
while curl -s $API/jobs/$JOB -H "$AUTH" > job.json; jq -e '.status == "queued" or .status == "running"' job.json >/dev/null; do sleep 1; done
jq -c '{status, error, result}' job.json
curl -s -L -o out.mp4 $API/assets/$(jq -r .result.assetId job.json)/download -H "$AUTH"
```

```
{"status":"succeeded","error":null,"result":{"assetId":"ast_p5qb1oe48ocs","revision":3}}
```

`format` is `mp4`, `webm`, `gif`, `mp3`, `wav`, or `png`. `resolution` is the shorter side in pixels;
without it you get the project's size. A `png` is one picture, taken at `startMs`.
With `"cover":"A title"` it has no captions, and the title is on it. A GIF can be up to 60 seconds. Instead of asking again and
again, you can use the `export.finished` [webhook](webhooks.md).

## Ask the agent for an edit

This **costs money**. The server needs a [key for Anthropic](keys-and-limits.md#keys-for-ai-providers),
and your key needs the `edit` and `generate` scopes.

```sh
CHAT=$(curl -s $API/chats -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"projectId\":\"$PROJECT\"}" | jq -r .id)
curl -s $API/chats/$CHAT/messages -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"text":"Add a title","mode":"propose"}' | jq -c '.answer | {id, status}'
```

The answer is written in the background: read `GET /chats/$CHAT` until its `status` is `done`. With
`"mode":"propose"` the edits wait until you send `{"accept":true}` to
`/chats/$CHAT/messages/ID/proposal`.

We ran it only on a server without a key. The question is accepted, then the answer fails with:

```
{"status":"failed","errorCode":"no_key","error":"Add a key for Anthropic in Settings to use this model."}
```
