# Copy a style from videos

Show Picassio videos you like. It measures how they are edited and keeps that as a **style**.

## Make a style

1. Choose **Styles** at the top of the start page, then **Copy a style**. Or open a ready-made one, such as
   **Fast talking head** or **Paper explainer**. It is saved as yours when you first change or use it.
2. Add up to 10 videos: **Upload videos**, drop them onto the page, or paste a YouTube or Instagram link.
   A linked video can be up to 30 minutes and an uploaded one up to an hour. Sometimes a site does not
   let a server fetch a video: then download it yourself and upload the file.
3. Wait while each video is watched. More videos give surer values.

Each value says how sure Picassio is, and often shows the pictures it was read from. You can change a
value, or lock it so that new videos do not change it.

## Share a style

Open the style, choose **Share**, then **Create a public link**. Anyone with the link sees what the style
does, without an account. With an account, **Copy to my styles** gives them a style of their own.

- The page shows the name of your style, so choose one you want others to read.
- It shows the values as they are now, also after you change them. A copy does not follow your changes.
- Your videos, their names, pictures, and links stay with you, and so do your name and email. Values
  written in words, such as the tone or the order of parts, are left out, because they could name someone.
- **Stop sharing** ends the link at once. Copies that people took stay with them.

In a copy, the values count as set by you. Add your own videos, and they fill in only what is missing.
Unlock a value to remove it.

## Edit a project in a style

1. Open the style and choose **Use on a project**.
2. Pick the project, and untick what should stay as it is.
3. Choose **Edit the project**. You can close the window: the work goes on, and a message says how it
   ended, with **Undo** and **Open**. After a reload of the page, look in the project's **History** instead.

![Choosing the project and what to change, and the list of what became of each part](images/styles/apply.jpg)

A program can do the same through the [API](api.md) with a key that may read and edit.
`$API`, `$AUTH`, and `$PROJECT` are as on that page. Take the style's id from the list:

```sh
curl -s $API/styles -H "$AUTH" | jq -r '.[] | "\(.id)  \(.name)"'
STYLE=the-id
JOB=$(curl -s $API/styles/$STYLE/apply -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"projectId\":\"$PROJECT\"}" | jq -r .id)
while curl -s $API/jobs/$JOB -H "$AUTH" > job.json; jq -e '.status == "queued" or .status == "running"' job.json >/dev/null; do sleep 1; done
jq '.result | {parts: [.parts[] | {name, result, done, why}], notes}' job.json
```

It can change pauses, shots and zooms, transitions, colours, captions, titles, and the music's level. In the
API, name parts to change only those: `"parts":["color","captions"]`. For pauses and captions, make a
transcript first. All of it is one edit, so one undo takes it back.

**What to expect.** Most videos come a little closer to the style, and some do not. In
[our tests](benchmarks/style.md) with nine videos, five came clearly closer and four hardly changed.
Colours, transitions, and the music's level follow a style best. Its rhythm needs enough different shots:
Picassio does not invent footage, and says when there is too little.

A style without captions hides yours, and one without music mutes yours. The report says so, and how to bring
them back. Slow zooms that an earlier style made go when the next style has none.

For each part you read what happened. **Closer to the style** goes by the project's settings. **Changed** says
what was done, such as "12 cuts added", without a promise that it is closer. **Left alone** was not touched,
and says why. The API calls these `closer`, `changed`, and `left`.
What you set by hand, or the agent for you in the chat, stays, and a note counts it: colours, zooms,
transitions, muted or hidden tracks, the look of captions, titles, and graphics, and the music's level. Only
a graphic's built-in theme is replaced the first time, because every graphic starts with one. Captions that
a style hid, or music it muted, go off again with the next style that has none, also when you turned them on
in between. Choose only the other parts to keep them.

## What it learns

- Captions and text: place, size, colours, animation
- Colours and picture: the shape, palette, warmth, grain
- Pace and cuts, and movement such as zooms
- How much is speech, how fast, and the pauses; music and loudness
- How the video opens, how its story goes, and how its drawings look

## What kind of video it is

A program can also ask for a **recipe**: the kind of video, its characters, places, look, story, and every shot
with who says what. It is for videos of up to three minutes. Add the video with `recipe`:

```sh
curl -s $API/styles/$STYLE/examples -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"url":"https://youtu.be/VIDEO","recipe":true}' | jq -r .id
```

When its status is `ready`, read `analysis.recipe` of the example. `sure` says for each part how sure Picassio is
and what it could not tell. Send a corrected part to `PATCH /styles/:id/examples/:exampleId/recipe`.
`GET /styles/:id/examples/:exampleId/shots/:shotId` is a small picture of one shot, for you only.
`GET /styles/recipe` lists what a recipe is made of, and the limits on this page as numbers.

Nobody listens to voices, music, or sounds: their kind is guessed from the pictures. Without a key for
transcripts the words are heard as English, so say `"language":"en"` or add a key for other languages.

## What it does not learn

It describes how a video is made, not who or what is in it. It is asked never to name a person, channel,
or brand. It does not copy the videos' pictures, words, or music into your work.

## What it costs, and what leaves your server

Most measuring happens on your server and is free. To describe the look, one sheet of small pictures
from each video goes to an AI model at Anthropic. This **costs money**: up to $0.10 a video, counting
every try. A recipe sends several pictures of every shot and the words, and usually costs $0.03 to $0.25.
It stops at $0.80, counting every try. `GET /styles/recipe/estimate?durationMs=45000` says what to expect,
for free. It needs a [key for Anthropic](keys-and-limits.md#keys-for-ai-providers). Without one, the
layout and story are left out.

## Whose videos you may use

Use only videos that you made or may use. A link that works does not give you that right. Picassio
deletes its copy of a video as soon as it is read. What stays is what it learned and a few small pictures,
until you remove the video or the style.

- If reading fails, an uploaded video stays until you try again or remove it. A linked one does not.
- An upload that you never add to a style goes after three days.
- With `"keep":true` in the API, the copy stays until you remove the video.
- Videos already in your Library stay.
