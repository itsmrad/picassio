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
| Applying a learned style to a project | In review |
| Runs of many AI tasks, whole videos from a topic | The engine and its benchmarks are in. Its screens are in review |
| Reframe and clean voice | The engine works. Their panel is in review |
| Best moments of a long video, animated people and journeys, Chinese, Japanese, and Korean letters | In review |
| Docker image, self-hosting, backup, and restore | Works |
| A public website | Not deployed |

## Next

1. A check that stops people from copying a real person's face or voice. Cloning stays off until it exists.
2. Cut-outs: take the background away behind a person.
3. Posting to social networks.
4. Teams, roles, and comments.
5. Running code a model wrote, in an isolated sandbox.
