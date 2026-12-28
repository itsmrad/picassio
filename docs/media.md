# Media and where it is stored

## Files you can add

| Kind | Types |
|---|---|
| Video | MP4, M4V, MOV, WebM, MKV |
| Pictures | JPG, PNG, WebP, GIF, AVIF |
| Sound | MP3, M4A, AAC, WAV, OGG, FLAC |

One file can be up to 4 GB. A moving GIF or WebP shows its first picture only.

## Uploading

Files go up in parts. If the connection drops, the upload continues when it returns. If you reload
the page, it continues too. For files over 2 GB you may have to choose the file again.

After the upload, Picassio prepares the file: a small picture, a smaller copy for smooth playback,
and the sound wave. You can use the file as soon as it shows its picture.

## From a link

In the **Library**, choose the link button next to **Upload**, paste a YouTube or Instagram link, and choose
**Get video**. Pasting the link in the editor works too, unless you copied a clip there before: then the clip
is pasted, so use the link button. You can also write the link in the chat: "Put this at the end", with the
link. The video can be up to 3 hours long. Use only videos you own or may reuse.

Private videos and videos that need an account cannot be fetched. YouTube and Instagram also refuse some
servers, and then the Library says so. Download the video yourself and upload the file instead.

## Recording

In the **Library**, choose **Record**, then **Your voice**, and allow the microphone when your browser asks. **Start
recording** plays the video from the playhead while you speak. Pausing the video, or jumping in it, ends
the recording. Choose **Stop**, listen, then **Keep** or **Discard**. A recording you keep is uploaded
and lands on a Voice track where you spoke it. If the page closes before you choose, the recording is
offered again when you open the project in the same browser.

**Your camera**, **Your screen**, and **Your screen and voice** work the same way, but do not play the
video, and what you keep goes to your media only. Whether the sound of the screen is recorded depends on
your browser and on what you share. A recording stops at 2 GB, after about 50 minutes. Phones cannot
record their screen here.

Browsers allow all this only at an address that starts with `https`, or on `localhost`.

## The Library

- **This project** shows the media of this project. **Everything** shows all your media.
- Search looks in names and tags. The menu on a file lets you add, rename, tag, download, or
  delete it.
- **Add on top** in that menu shows a picture or video over the others, from the playhead. A picture
  with a clear background is made small, like a sticker. Drag it in the preview to its place.

## Deleting

A deleted file is kept for 7 days, so that undo can bring it back. Its space is free
after that, unless a project or a saved version still uses it.

## Space

Each person may keep 100 GB. The person who runs the server can change this with `STORAGE_LIMIT_GB`
(`0` means no limit).

When it is full, uploads, exports, stock files, and anything made with AI are refused until you remove
media. A file that AI was already making is still kept, because it is paid for.

## Where the files are

| Setup | Database | Files |
|---|---|---|
| `npm run dev` | `apps/server/data/db` | `apps/server/data/files` |
| [Docker Compose](self-hosting.md) | The `database` volume | The `media` volume, at `/data/files` |
| `DATABASE_URL` and `S3_BUCKET` set | Your Postgres | Your private S3-compatible bucket |

Files stay on your own server or in your own bucket. Only you can open them, except videos you
[share](sharing.md). To keep them safe, see [backup and restore](backup-and-restore.md).

## Music and sound effects

Picassio comes with a small library of music and effects that you may use in any video. In the
**Library**, choose **Music** or **Effects**, then **Add**. A program uses `GET /api/v1/sounds` and
`POST /api/v1/sounds/:id`.

## Free pictures, clips, and sounds by others

In the **Library**, choose **Stock** and search. See
[stock pictures, videos, and sounds](stock-media.md).
