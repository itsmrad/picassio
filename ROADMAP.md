# Roadmap

"Works" means it is on `main` with a passing test. What waits for the owner is in [BLOCKERS.md](BLOCKERS.md), and what to build next is in [BACKLOG.md](BACKLOG.md).

| Area | State |
|---|---|
| Sign-up, projects, bin, history, saved versions, undo per change, live updates between tabs | Works |
| Forgotten password and email confirmation | Works once an email server is set |
| Upload with resume, drop onto the timeline, private storage, share links | Works |
| Import: previews, waveforms, clear errors. Links through `yt-dlp` | Works |
| Preview, timeline, library, inspector, captions, graphics, music, and export screens | Works |
| One drawing function for the preview and the export | Works |
| Export to video, sound, GIF, picture, and captions | Works |
| Editing agent in the chat, one undo per turn | Works |
| Making pictures, video, voices, music, and sounds | Works against stand-ins. Voices, sounds, and transcripts also ran with the real provider. Pictures and video never did: see BLOCKERS |
| Your own provider keys, spending limits, and a list of costs | Works |
| Public API with keys, webhooks, and an MCP server for your own programs | Works |
| Learning an editing style from videos | Works |
| Applying a learned style to a project, as one step to undo | Works |
| Runs of many AI tasks, whole videos from a topic | Works, with the script to change before the video is made |
| Reframe, clean voice, and cutting pauses, from the inspector | Works |
| Animated journeys on maps, drawn people who talk, and Chinese, Japanese, and Korean letters | Works |
| Your own Claude Code or Codex in the chat | Works on your own computer, off by default: see BLOCKERS |
| Best moments of a long video, each as its own project | Works through the API. The chat agent cannot use it. A screen is open in #219 |
| Search for free pictures, clips, and sounds | Works. Never run with real Pexels or Pixabay keys: see BLOCKERS |
| Docker image, self-hosting, backup, and restore | Works |
| A public website | Not deployed |

## Next

"Open" is a pull request that is written but not on `main`.

1. A check that stops people from copying a real person's face or voice. Open: #249, #237, #268. Cloning stays
   off until they are in.
2. Deleting an account and everything in it. Open: #217.
3. Working with others: roles, invitations, and comments. Open: #264, #274, #256.
4. Cut-outs: take the background away behind a person. Open: #267.
5. Posting to social networks. Open: #226 writes the title, description, and cover, but posts nothing.
6. Running code a model wrote, in an isolated sandbox.
