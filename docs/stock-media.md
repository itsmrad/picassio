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

## Ask the chat

The chat finds pictures for a whole script at once: "Add a picture for each sentence". It looks at up to
six for each, puts in the ones that show what is said, and uses none twice. Where none is right, it can
draw a graphic. The dark part of a picture in its search is what your video's shape cuts off. If a
licence asks for the author's name, the answer has the text to publish with your video.

## Keys

| Source | Has | Key |
|---|---|---|
| Pexels | Pictures, video | Free |
| Pixabay | Pictures, video | Free |
| Wikimedia Commons | Pictures, some video | None |
| Openverse | Pictures, sounds | None |

Commons is best for things with a name: places, animals, machines, history. For everyday scenes and
most video, add a Pexels or Pixabay key under **Settings**, **Your keys**, unless the person who runs
the server has added one for everybody (`PEXELS_API_KEY`, `PIXABAY_API_KEY`).

A server on your own computer gets only about 10 requests a minute from Commons, enough for some four
sentences. Set `CONTACT` to an email or web address of yours to get 200. Only Wikimedia sees it.

A shared source has a daily share for each person: 100 searches and 100 files, and at Commons 500 and
200. Openverse gives only 5 searches a day, unless the server has an Openverse account (`OPENVERSE_CLIENT_ID`,
`OPENVERSE_CLIENT_SECRET`); it may also stop earlier for everybody. Your own Pexels or Pixabay key
has no share.

## Name the author

Every result shows who made it, the source, and the licence. Open the links to read the terms.
**CC BY** means you must name the author where you publish the video. To get the text later, choose
**Your media**, open the **…** menu of the file, and choose **Copy credit**.

A program can search and add too: `GET /api/v1/stock?query=beach&kind=image`, then
`POST /api/v1/stock` with the result's `source`, `kind`, and `id`.
