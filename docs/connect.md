# Connect your own program

Claude Code or Codex can edit your videos for you. You see every change at once in the browser. Picassio
charges nothing for these edits; your program has its own costs.

## 1. Make a key

There is no screen for keys yet. [Sign in from the command line](api.md#1-make-a-key), then:

```sh
P=http://localhost:5173   # your server's APP_URL
curl -s -b cookies.txt $P/api/api-keys -H "Origin: $P" -H 'Content-Type: application/json' \
  -d '{"name":"My assistant","scopes":["read","edit"]}'
```

The answer has `"id"` and `"key"`. The key starts with `pcs_live_` and is shown **once**. Add
`"projectId"` to let it work in one project only.

## 2. Connect

Use your server's address in place of `localhost:5173`, and your key in place of `YOUR_KEY`.

**Claude Code**

```sh
claude mcp add --scope user --transport http picassio http://localhost:5173/mcp --header "Authorization: Bearer YOUR_KEY"
```

**Codex.** Put the first line in your shell's startup file too: Codex reads the key each time it starts.

```sh
export PICASSIO_API_KEY=YOUR_KEY
codex mcp add picassio --url http://localhost:5173/mcp --bearer-token-env-var PICASSIO_API_KEY
```

Then ask: "List my Picassio projects."

## 3. What it may do

With `read`, it may list projects and read a project and its transcript. With `edit`, it may also make
projects, cut, clean up speech, add media, library sounds, text, captions, and transitions, change
clips, sound, markers, and project settings, and undo. It cannot upload a file from your computer,
export, share, delete a project, or make media with AI.

## 4. Undo what it did

- Ask the program to undo. It takes back its own edits only.
- Or in the editor, open **History**. **Changes** lists them. **Versions** has one named such as
  **Before edits by Claude Code**: choose **Restore**. This also takes back what you changed after it.

## 5. Take the key back

`KEY_ID` is the `"id"` from step 1.

```sh
curl -s -b cookies.txt -X DELETE $P/api/api-keys/KEY_ID -H "Origin: $P"
```

The answer is `{"ok":true}`. The program is refused from then on:

```
{"error":{"code":"invalid_key","message":"This API key is not valid. Create one in Settings."}}
```

(Make the new one as in step 1. **Settings** has no screen for keys yet.)
