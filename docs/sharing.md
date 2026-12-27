# Sharing a video

A share link is a public page with one video. **Anyone who has the link can watch.** No account is
needed to watch.

You can share any video in your media that is ready. There is no share button yet, so use the
[API](api.md) with a key that has the `export` scope. `ASSET` is the id of your video, from
`GET /api/v1/assets`.

```sh
curl -s $PICASSIO/api/v1/shares -H "Authorization: Bearer $PICASSIO_KEY" \
  -H 'Content-Type: application/json' -d "{\"assetId\":\"$ASSET\",\"title\":\"Our holiday\"}"
```

```json
{"id":"Cb3wpvpNWDnIHGeyYqoyaA","assetId":"ast_85ovt0dmx0qi","title":"Our holiday","url":"http://localhost:5173/s/Cb3wpvpNWDnIHGeyYqoyaA"}
```

Open `url` in a browser. Asking again for the same video keeps the link and changes the title.

To see a video's link, or to remove it:

```sh
curl -s "$PICASSIO/api/v1/shares?assetId=$ASSET" -H "Authorization: Bearer $PICASSIO_KEY"
curl -s -X DELETE $PICASSIO/api/v1/shares/SHARE_ID -H "Authorization: Bearer $PICASSIO_KEY"
```

```
{"id":"Cb3wpvpNWDnIHGeyYqoyaA","assetId":"ast_85ovt0dmx0qi","title":"Our holiday","url":"http://localhost:5173/s/Cb3wpvpNWDnIHGeyYqoyaA"}
{"ok":true}
```

After you remove it, the page says the video was not found. It also stops working if you delete the
video.

Good to know:

- The link starts with your server's `APP_URL`. A `localhost` link works on your computer only. To
  share with others, [run a server](self-hosting.md) they can reach.
- The page shows your original file, not an edit of it on the timeline.
