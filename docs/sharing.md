# Sharing a video

This page is about videos. You can also [share a style](styles.md#share-a-style).

A share link is a public page with one video. **Anyone who has the link can watch.** No account is
needed to watch.

In the app, [export the video](first-video.md#5-export-and-download), then choose **Create a public
link**.

A program can share any video in your media that is ready, with the [API](api.md) and a key that has
the `export` scope. `ASSET` is the id of your video, from
`GET /api/v1/assets`.

```sh
curl -s $PICASSIO/api/v1/shares -H "Authorization: Bearer $PICASSIO_KEY" \
  -H 'Content-Type: application/json' -d "{\"assetId\":\"$ASSET\",\"title\":\"Our holiday\"}"
```

```json
{"id":"Cb3wpvpNWDnIHGeyYqoyaA","assetId":"ast_85ovt0dmx0qi","styleId":null,"title":"Our holiday","comments":false,"url":"http://localhost:5173/s/Cb3wpvpNWDnIHGeyYqoyaA","hidden":false}
```

Open `url` in a browser. Asking again for the same video keeps the link and changes the title.

To see a video's link, or to remove it:

```sh
curl -s "$PICASSIO/api/v1/shares?assetId=$ASSET" -H "Authorization: Bearer $PICASSIO_KEY"
curl -s -X DELETE $PICASSIO/api/v1/shares/SHARE_ID -H "Authorization: Bearer $PICASSIO_KEY"
```

```
{"id":"Cb3wpvpNWDnIHGeyYqoyaA","assetId":"ast_85ovt0dmx0qi","styleId":null,"title":"Our holiday","comments":false,"url":"http://localhost:5173/s/Cb3wpvpNWDnIHGeyYqoyaA","hidden":false}
{"ok":true}
```

After you remove it, the page says the video was not found. It also stops working if you delete the
video.

## Comments from viewers

Turn on **Viewers can comment** below the link. The page then has a field for a name and a comment about
the moment the video stands at. You find the comments as pins on the [timeline](timeline.md#comments);
other viewers do not see them. With the API, send `"comments": true`.

- It works for videos exported from a project, and not for GIFs.
- Names are not checked: anyone who has the link can write any name.
- One address can send 20 comments in ten minutes, and one link keeps up to 200.
- When you stop sharing, the comments that came through the link are deleted too. Turning the switch off
  only stops new ones. When you delete the video, they are deleted 7 days later.
- The link can change when you turn the switch on, if your server has a `SHARE_URL`. The app copies the
  new one. Send that one: the old link only plays the video.
- A comment lands where that moment was when you exported the video.

Good to know:

- The link starts with your server's `APP_URL`. A `localhost` link works on your computer only. To
  share with others, [run a server](self-hosting.md) they can reach.
- The page shows one file. Edit the video again, and you must export it and share the new file.

## A style, from a program

Send `styleId` instead of `assetId` and `title`:

```sh
curl -s $PICASSIO/api/v1/shares -H "Authorization: Bearer $PICASSIO_KEY" \
  -H 'Content-Type: application/json' -d "{\"styleId\":\"$STYLE\"}"
```

To copy a style that somebody shared, take the last part of its link. This needs the `edit` scope:

```sh
curl -s -X POST $PICASSIO/api/v1/shares/SHARE_ID/copy -H "Authorization: Bearer $PICASSIO_KEY"
```

## When somebody reports a video

Each page with a video has the link **Report this video**. After a report, nobody can open the video through a
link until the owner of the server has looked. The person who shared it sees that in the list of exports,
and as `hidden` in the API. A new link to the same video stays hidden too. A video that
is exported again counts as a new one.

If you run the server, look for "a public link was reported" in its log, or ask it. In `apps/server`:

```sh
npx tsx --env-file-if-exists=../../.env.local scripts/reports.ts
npx tsx --env-file-if-exists=../../.env.local scripts/reports.ts keep REPORT
npx tsx --env-file-if-exists=../../.env.local scripts/reports.ts remove REPORT
```

The first line shows each report, with the video. `REPORT` is the newest one you have read about a video.
`keep` shows the video again, and later reports do not hide it. `remove` hides it for good. Both also
delete what was written in the reports you have read, so copy it first if you still need it.

With Docker, put `docker compose exec` and the name of the service in front, and leave out
`--env-file-if-exists`. Without `DATABASE_URL`, stop the server first.

To see what a person made with AI, ask the database. `made_sha256` finds who made a file that you have:

```sql
select created_at, outcome, kind, model, voice, prompt, reason, request_id
from generation_records where owner_id = 'PERSON' order by created_at desc;
```

These records stay when the media is deleted. They go when the account is deleted.
