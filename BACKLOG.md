# Backlog

Ordered by worth to a person making a video. Size: S is under a day, M a few days, L a week or more.
An item leaves this list when it is on `main` with a passing test.

## Before the first public user

| Item | Why | Builds on | Size |
|---|---|---|---|
| Stop copying of a real person's face or voice | Nobody may be impersonated. Cloning stays off until this exists | Generation routes | L |
| Files that were made to attack a video program | Damaged and odd files are tested, hostile ones are not | Import, export | M |
| Try the app on a real phone, in real Safari, and with a real screen reader | All three were only imitated | - | S |
| A person listens to every bundled song and sound | They were checked by measurement only | Sound library | S |
| Delete an account and everything in it | People have a right to it | Project delete | M |
| An outside look at security | We only checked our own work | - | M |

## Next

| Item | Why | Builds on | Size |
|---|---|---|---|
| Save only what an edit changed | A hundred people editing at once wait seconds today. Tried in #148: needs one release that reads the new form, then one that writes it | Commits | M |
| First picture of a long video sooner | #170 plays an original at once only when its whole pictures are close together. Other long files still wait for their copy, five minutes for a 10-minute one on a busy machine. Make the copy in parts and play the parts that are ready. Also, when the copy opens while the original is being read, `files.ts` throws it away and opens it again later: keep it instead | Import, preview | M |
| Export in parts on several machines | A 40-minute film takes about 40 minutes on a busy machine | Job queue | L |
| Export with the graphics chip | On a Mac laptop 4K was about twice as fast. Built in #162; other makers' chips are untested | Export | S |
| A screen for the best moments of a long video | It works through the API only: a 52-minute lecture gave five clips | Smart edits | S |
| Small things left from reviews | One Escape closes a message before the window under it, after Restore and Link copied. Nothing tells you when a style has been applied after you closed the window. Number fields zoom in on an iPhone. A transcript shows a price that is too high when the sound is shorter than the video; only the sound is paid. Finding the best moments of a video and sharing it in the same instant can fail once: `startOnce` in `smart/index.ts` needs the weaker row lock of #202. A graphic whose template this version does not know exports as an empty picture without a word: say so in the project and in the export. An empty library on a phone still says "Drop". A style learned from a video without captions hides the captions of a project, and the report only says "Closer to the style": say that they are hidden. After **Show more** in the stock search the focus jumps to the first new result, also when you type by then. | The screens named | S |
| True and useful pictures on the timeline | A very short clip can show a picture from after its end (`clip-picture.tsx`, `Filmstrip`). Graphics are plain blocks with cut-off names: a small picture would tell them apart | Timeline | S |
| One way to write a time | The timeline counts frames after the dot (0:11.15), the chat tenths of a second (0:11.5): the same moment at 30 fps. Choose one | Timeline, chat | S |
| Keep the recording of a failed browser test | GitHub throws it away today, so a failure that comes and goes is hard to explain. Upload `apps/web/test-results` when the job fails | CI | S |
| Closing a gap on the timeline | Say when locked captions stay behind, and when the middle of an overlay video across the gap is cut out. Keep several captions in the gap in their order. Say why `.` does nothing on a clip that touches the next one | Timeline | S |
| Small things in graphics | On a tall journey with captions, the next sign covers the first name for 1.4 s. A German or Spanish chart still says "Source:". Plain scenes of a whole video leave the lower third empty | Templates | S |
| Teams, roles, comments on a moment | Editing with others | Access kinds, live updates | L |
| Post to social networks | Saves the last manual step | Export | L |
| A free voice without a key | The best small one needs GPL code, so it must be a separate add-on | Voice providers | M |

## Later

| Item | Why | Builds on | Size |
|---|---|---|---|
| Run code a model wrote, in a sandbox | Graphics that templates cannot make | Templates as data | L |
| Show other people's cursors | Changes merge today, but nobody sees who is where | Live updates | M |
| A place to share styles and templates | People reuse each other's work | Styles, templates | L |
