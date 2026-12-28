# Getting started

This page takes you from a fresh copy of Picassio to your first video on the timeline.

## 1. Install

You need:

- [Node](https://nodejs.org) 24 or newer
- [bun](https://bun.sh), to install packages
- [FFmpeg](https://ffmpeg.org) 7 or newer (both `ffmpeg` and `ffprobe`), built with x264, zimg, and
  rubberband

```sh
git clone https://github.com/itsmrad/picassio.git
cd picassio
bun install
```

On Linux, `scripts/install-ffmpeg` installs the FFmpeg version we test with, and Picassio finds it by
itself. The one from `apt` is often too old. On a Mac, the same script installs it
with [Homebrew](https://brew.sh). On Windows, install a full build. If it is not on your `PATH`, set
`FFMPEG_PATH` and `FFPROBE_PATH` in a file named `.env.local`.

## 2. Start

```sh
npm run dev
```

Open http://localhost:5173. No database, cloud account, or key is needed. Your work is kept in
`apps/server/data`.

## 3. Make your account

Choose **Create an account**, then enter your email and a password of 10 characters or more. The account
lives on your own computer. Forgot the password? See
[troubleshooting](troubleshooting.md#you-forgot-your-password).

## 4. Make a project

Choose **New project**, then a shape: **Vertical, 9:16** (a phone screen), **Wide, 16:9**,
**Square, 1:1**, or **Portrait, 4:5**. Click the name at the top to change it. When you have no
projects yet, **Open the sample** makes one with something in it.

In the list of projects, the menu of a project can **Rename**, **Duplicate**, or **Move to bin**.
A project stays in the **Bin** for 7 days, and you can **Restore** it from there. After that it is gone
for good, for everyone in it, with its chats, saved versions, comments, and the API keys that work only
for it. Each file stays in the library of the person who added it, and public links go on working. To
change your password, open **Account**, then **Settings**.

**Delete account**, on the same page, deletes your projects, files, exports, styles, links, and keys for
good. It lists what goes and asks for your password, or for your email address if you sign in with
Google. Download what you want to keep first. Comments that you left through other people's public links
stay with them, because those do not say which account wrote them.

To take a project out, open its menu in the list, or **Download project** in the export window.
**Download with media (zip)** holds the project (`project.json`), your original files, the timeline
for other editors (`.otio` and `.fcpxml`), captions (`captions.srt`, and one more file for a
translation that is shown beside them), and
`notes.txt`, which says what the timeline files leave out. **Download project file** is the project
alone. To open either one again, choose **New project**, then **Open a project file**; media that your
account does not have must be in the zip, or chosen together with the file.

## 5. Add your media

In the **Library** on the right, choose **Upload**, or drop files onto the page, or paste them.
Wait until the picture of each file appears.

## 6. Build the video

Drag a file from the Library to the timeline at the bottom, or double-click it. Press **Space** to
play. Press **?** to see all keyboard shortcuts.

Picassio saves every change by itself. The top bar says **Saved**. To go back one step, press
**Ctrl+Z** (**⌘Z** on a Mac).

To edit your video like videos you like, see [copy a style from videos](styles.md). To let Claude Code
or Codex do the work, see [connect your own program](connect.md).

## Settings

Open **Account**, then **Settings**, to add your [own provider keys](keys-and-limits.md#keys-for-ai-providers)
for AI, or keys for your programs.

Next: [your first video](first-video.md), up to the downloaded file, and [editing on the timeline](timeline.md). Then [captions and text](captions-and-text.md).
