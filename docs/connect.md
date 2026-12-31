# Connect your own program

Claude Code or Codex can edit your videos for you. You see every change at once in the browser. Picassio
charges nothing for these edits; your program has its own costs.

## 1. Connect

Open **Settings**, then **Claude Code and Codex**, and choose **Connect** beside your program. You get a
line to paste in a terminal. It holds a new key that can read and edit, and cannot spend money. The key
is shown only now.

**Codex:** put the `export` line in your shell's startup file too. Codex reads the key each time it
starts.

## 2. Try it

Ask: "List my Picassio projects."

To let a program work in one project only, and see only the files of that project, make the key yourself under **Settings**, **API keys**, and
put it in place of the key in the line.

## 3. What it may do

With `read`, it may list your projects and files, and read a project and its transcript. **Edit** also
lets it make projects, cut, clean up speech, add a file from your library, library sounds, text, captions, and transitions, change
clips, sound, markers, and project settings, and undo. It cannot upload a file from your computer,
export, share, delete a project, make media with AI, or make a transcript.

## 4. Undo what it did

- Ask the program to undo. It takes back its own edits only.
- Or in the editor, open **History**. **Changes** lists them. **Versions** has one named such as
  **Before edits by Claude Code**: choose **Restore**. This also takes back what you changed after it.

## 5. Take the key back

In **Settings**, **API keys**, choose **Revoke** beside the key. It has the program's name. The program
is refused from then on.

## Your own program in the chat

On your own computer only, the chat can also answer with Claude Code or Codex, using your own
subscription. It is off unless you set `LOCAL_AGENTS=true` in `.env.local` and then start again; check first that your provider's
terms allow it. It does not work with `NODE_ENV=production` (so not with Docker), or when `APP_URL` is
not on localhost.

Claude Code uses the sign-in of the computer that runs Picassio. To use your own subscription instead:

1. On a computer with [Claude Code](https://code.claude.com/docs/en/setup), run `claude setup-token` in a terminal and sign in.
2. In Picassio, open **Settings**, then **Claude Code and Codex**, and choose **Add token**.
3. Paste what the command printed at the end, and choose **Check and save**. The check asks Claude Code one
   short question, which uses a little of your subscription.
4. The chat now uses **Claude Code**. To change that, pick another model, such as its Opus, Sonnet, or Haiku.

The token is stored encrypted and never shown again. Only Claude Code gets it, and only for your own work.
**Check** says whether it still works, and **Remove** deletes it here.

Without a key for Anthropic, Claude Code also does the other work that needs a language model: it translates
captions, picks clips from long videos, writes scripts and the text to publish with, looks at videos you
want to copy, and checks that no real person is imitated. All of this uses your plan and costs nothing extra.
Voices, video clips, and transcripts in other languages than English still need a service of their own.

Below the chat, and in Settings, you see how much of your plan is left: for the current 5 hours, and for the
week. Claude Code says this with every answer, so it costs nothing extra.

## Films from nothing

Ask the chat for "30 seconds about why the sea is salty", and it draws and films every shot on your
computer, for free. This too works only with `APP_URL` on localhost. Once, before the first film:

1. Install [Docker](https://docs.docker.com/get-docker/) and open it. The films are made in a container that
   has no internet and cannot see your files.
2. Open a new project and press **Set up films** in the chat, or run `scripts/install-films` in Picassio's
   folder. It takes about 5 minutes and 2 GB.

When something is missing, the chat says what to do. It also says how many minutes a film takes on your
computer before it begins, and how many are left. To change a part, say for example "shot 3
again, but darker". Only that shot is filmed again, and undo brings the old one back.
