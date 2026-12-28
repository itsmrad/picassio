# Live events

`GET /api/v1/events?projectId=…` stays open and sends each change as it happens
([server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events)). It needs a
key with `read`. Without `projectId` you hear only about the account.

## With curl

```sh
curl -N "$PICASSIO/api/v1/events?projectId=$PROJECT" -H "Authorization: Bearer $PICASSIO_KEY"
```

While this runs, an edit and a rename from another terminal show:

```
event: hello
data: {}
id: 17

event: project.revision
data: {"kind":"edit","label":"Marker","author":"agent","clientId":null,"revision":8,"projectId":"prj_4x7522ktfv4q"}
id: 18

event: project.renamed
data: {"name":"Holiday","projectId":"prj_4x7522ktfv4q"}
id: 19
```

`author` is `agent` for edits made with a key, and `user` for edits in the app. Other events you will
see are `asset` (media changed), `job` (slow work moved on), and `comments` (read the list again). Lines starting with `:` only keep the
connection open.

## With fetch

`EventSource` in the browser cannot send a key, so read the stream yourself. Save as `events.ts`:

```ts
// PICASSIO_KEY=pcs_live_... node events.ts prj_...
const response = await fetch(`http://localhost:8787/api/v1/events?projectId=${process.argv[2]}`, {
  headers: { authorization: `Bearer ${process.env.PICASSIO_KEY}` },
});
if (!response.ok) throw new Error(await response.text());

let buffer = "";
for await (const text of response.body!.pipeThrough(new TextDecoderStream())) {
  buffer += text;
  const messages = buffer.split("\n\n");
  buffer = messages.pop()!; // Not complete yet.
  for (const message of messages) {
    const event = /^event: (.*)$/m.exec(message)?.[1];
    const data = /^data: (.*)$/m.exec(message)?.[1];
    const id = /^id: (.*)$/m.exec(message)?.[1];
    if (event) console.log(id, event, data);
  }
}
```

```
49 hello {}
50 project.renamed {"name":"Renamed","projectId":"prj_u2pp0ohjbto5"}
```

## After a disconnect

Remember the last `id`. Connect again with `&after=<id>`, or the header `Last-Event-ID`, and you get
what you missed. Some events from just before that `id` come again, so **skip each `id` you have already
seen**. Events are kept for 24 hours. After a longer break, read the project again.

`GET /api/v1/projects/:id/changes?after=<revision>` gives the edits with their old
and new values.
