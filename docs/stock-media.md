# Stock pictures, videos, and sounds

Free files that others made, to use in your videos.

## Search and add

1. In the editor, open **Library** and choose **Stock**.
2. Type a word or two, then press **Search**. English words find the most.
3. Choose **Pictures**, **Video**, or **Sound**. For pictures and video you can also choose where to
   search. **Any source** asks one source: the first that you can use.
4. Look before you choose: press the play button on a video (it plays without sound) or a sound.
   **Show more** brings more results.
5. Press **Add to media**. Picassio copies the file into your media, where it counts towards your
   [space](media.md#space).
6. When the button says **Add to timeline**, press it.

## Keys

| Source | Has | Key |
|---|---|---|
| Pexels | Pictures, video | Free |
| Pixabay | Pictures, video | Free |
| Openverse | Pictures, sounds | None |

So video needs a Pexels or Pixabay key. Add yours under **Settings**, **Your keys**, unless the
person who runs the server has added one for everybody (`PEXELS_API_KEY`, `PIXABAY_API_KEY`).

A shared source has a daily share for each person: 100 searches and 100 files. Openverse gives only
5 searches a day, unless the server has an Openverse account (`OPENVERSE_CLIENT_ID`,
`OPENVERSE_CLIENT_SECRET`); it may also stop earlier for everybody. Your own Pexels or Pixabay key
has no share.

## Name the author

Every result shows who made it, the source, and the licence. Open the links to read the terms.
**CC BY** means you must name the author where you publish the video. To get the text later, choose
**Your media**, open the **…** menu of the file, and choose **Copy credit**.

A program can search and add too: `GET /api/v1/stock?query=beach&kind=image`, then
`POST /api/v1/stock` with the result's `source`, `kind`, and `id`.
