# Captions and text

The panel on the right has five tabs: **Inspect**, **Library**, **Captions**, **Graphics**, and **Generate**.

## Titles and graphics

Open **Graphics** and click a card: a title, a lower third (a name over the picture), a number, a
list, a chart, a map, and more. It is added at the playhead. **Theme** changes its colours and fonts.
It holds example words: change them in **Inspect**, which opens next.

A clip that says **Can't be shown** is a graphic this version cannot draw, for example one made with a newer
version. It will be missing from the video. Reload the page, or replace it. The export window warns you too.
An export started through the API does not.

Titles, captions, and graphics can be written in Simplified and Traditional Chinese, Japanese, and
Korean; you do not have to choose a font. A rare letter that no font has is reported. In a Chinese or
Japanese transcript a whole sentence may count as one word, so it is highlighted in one sweep.

## Change what is selected

Click a clip on the timeline and open **Inspect**. You find its text, style, position, size, crop,
colour, sound, transition, and animation there, as far as that kind of clip has them. With nothing
selected, **Inspect** shows the settings of the whole video, such as its format.

## Captions from speech

With a [key](keys-and-limits.md#keys-for-ai-providers) for ElevenLabs or Sarvam this works in many
languages and **costs money**. Without one, English is free: your server writes it down itself. Choose
**English** as the spoken language, not **Detect the language**. The first time, the server downloads a
speech model (210 MB), and while it listens it needs about 1.5 GB of memory.

1. Put a video with speech, or a voice recording, on the timeline.
2. Open **Captions**, choose the spoken language, and press **Transcribe**.
3. Press **Add captions**.

Before you press **Transcribe**, you see what it costs: the price is on the button, or the line under it
says **Free.** (English without a key). It also says about how long it takes. When you make a voice
with AI, open the list of voices and press the play button beside one to hear it before you choose.

## Subtitle files

This is free. In **Captions**, choose **Import subtitles** and pick an `.srt` or `.vtt` file.
**Download subtitles**, in the **⋯** menu, saves your captions as `captions.srt`.

## Correct and cut by the words

In **Captions**, under **Words**:

- Double-click a word (or press Enter) to correct its spelling.
- Select words and press **Delete**, or **Cut**, to cut them **from the video**, with picture, sound,
  and captions. They stay in the text, crossed out: press them to bring them back, also much later. With
  the keyboard, choose the word beside them, then **Bring back**. Captions then show the words as they
  were transcribed.
- **Find words** marks every place where something is said. **Enter** goes to the next one. **Cut all**
  lists them, such as every "you know": untick what should stay, then cut.
- **Split** starts a new caption at a word. **Join** joins a caption to the one before it.
- **Cut pauses** lists long pauses, filler words such as "um", and repeats. Tick what to remove. It
  needs words from **Transcribe**.

Under **Style**, choose how all captions look: the look, how the spoken word stands out, how many
words show at once, and how high they sit.

Programmers: [titles and captions with the API](captions-api.md).
