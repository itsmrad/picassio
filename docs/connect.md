# Connect Claude Code or Codex

A program in your terminal can make and edit videos in Picassio for you. It works with what is on your
computer, such as FFmpeg or code that it writes, and puts the films, sounds, and pictures it makes into
your project. You see every change at once in the browser. Picassio needs no other AI service for this;
your program has its own costs.

## Three steps

1. In Picassio, open **Settings**, then **Claude Code and Codex**. Choose **Connect** beside your
   program, then **Show the steps**. Copy the line and paste it in a terminal. It holds a new key that is
   shown only now.
2. In the folder with your files, type `claude` or `codex`. **Codex:** put the `export` line in your
   shell's startup file too, because Codex reads the key each time it starts.
3. Type what you want. For example:

   > Make a 10-second title film with sound on this computer, and put it in a new Picassio project.

## What it may do

Everything the chat in the editor can: read projects and transcripts, cut, add text, graphics, captions,
and sounds, film scenes, look at the picture, export, and undo. It cannot share or delete a project.

To let it do less, or work in one project only, make the key yourself under **Settings**, **API keys**,
and put it in place of the key in the line.

## Files

- **From your computer:** the program asks Picassio for an address and sends one file to it. Files can
  have up to 1 GB. For larger ones, use the editor.
- **To your computer:** it asks for an address of a file or a finished export, and saves it where you say.

Each address works once, for 15 minutes, and only while the key works. Picassio never sees where a file
is on your computer. Whoever has the address can use it once, so do not pass it on.

Your program decides which files it sends. Read what it wants to run before you allow it.

## Money

You choose the most it may spend in a month. It starts at 0: then it uses only what is free, such as
what it makes on your computer, filming scenes, and exports.

With a higher limit, a paid step first answers only with its price. The program is told to ask you, and
the step starts only when it comes back with that price. One step can cost up to $1. The program itself
tells Picassio that you agreed, so the monthly limit is what protects you.

## Undo what it did

- Ask the program to undo. It takes back its own edits only.
- Or in the editor, open **History**. **Changes** lists them. **Versions** has one named such as
  **Before edits by Claude Code**: choose **Restore**. This also takes back what you changed after it.

## Take the key back

In **Settings**, **API keys**, choose **Revoke** beside the key. It has the program's name. The program
is refused from then on, and so are the addresses it asked for.

## Your own program in the chat

On your own computer only, the chat can also answer with Claude Code or Codex, using your own
subscription. It is off unless you set `LOCAL_AGENTS=true` in `.env.local` and then start again; check first that your provider's
terms allow it. It does not work with `NODE_ENV=production` (so not with Docker), or when `APP_URL` is
not on localhost.

Claude Code uses the sign-in of the computer that runs Picassio. To use your own subscription instead:

1. On any computer with Claude Code, run `claude setup-token` in a terminal and sign in.
2. In Picassio, open **Settings**, then **Claude Code and Codex**, and choose **Add token**.
3. Paste what the command printed at the end, and choose **Check and save**. The check asks Claude Code one
   short question, which uses a little of your subscription.
4. In the chat, pick **Claude Code** as the model, or one of its models: Opus, Sonnet, or Haiku.

The token is stored encrypted and never shown again. Only Claude Code gets it, and only for your own work.
**Check** says whether it still works, and **Remove** deletes it here.

Without a key for Anthropic, Claude Code also does the other work that needs a language model: it translates
captions, picks clips from long videos, writes scripts and the text to publish with, looks at videos you
want to copy, and checks that no real person is imitated. All of this uses your plan and costs nothing extra.
Voices, video clips, and transcripts in other languages than English still need a service of their own.

Below the chat, and in Settings, you see how much of your plan is left: for the current 5 hours, and for the
week. Claude Code says this with every answer, so it costs nothing extra.
