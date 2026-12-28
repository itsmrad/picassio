# Backlog

Ordered by worth to a person making a video. Size: S is under a day, M a few days, L a week or more.
An item leaves this list when it is on `main` with a passing test. "Open" names a pull request that is
written but not on `main`.

## Before the first public user

| Item | Why | Builds on | Size |
|---|---|---|---|
| Stop copying of a real person's face or voice | Nobody may be impersonated. Cloning stays off until this exists. Open: #249, #237, #268 | Generation routes | L |
| Files that were made to attack a video program | Damaged and odd files are tested, hostile ones are not | Import, export | M |
| Try the app on a real phone, in real Safari, and with a real screen reader | All three were only imitated | - | S |
| A person listens to every bundled song and sound | They were checked by measurement only | Sound library | S |
| Delete an account and everything in it | People have a right to it. Open: #217 | Project delete | M |
| An outside look at security | We only checked our own work | - | M |

## Next

| Item | Why | Builds on | Size |
|---|---|---|---|
| Save only what an edit changed | A hundred people editing at once wait seconds today. Tried in #148: needs one release that reads the new form, then one that writes it. Open: #215, the reading | Commits | M |
| First picture of a long video sooner | #170 plays an original at once only when its whole pictures are close together. Other long files still wait for their copy, five minutes for a 10-minute one on a busy machine. Make the copy in parts and play the parts that are ready. Open: #239 | Import, preview | M |
| Export in parts on several machines | A 40-minute film takes about 40 minutes on a busy machine | Job queue | L |
| Export with the graphics chip | On a Mac laptop 4K was about twice as fast. Other makers' chips are untested. Open: #162 | Export | S |
| A screen for the best moments of a long video | It works through the API only: a 52-minute lecture gave five clips. Open: #219 | Smart edits | S |
| Small things left from reviews | One Escape closes a message before the window under it, after Restore and Link copied (open: #262). Number fields zoom in on an iPhone, and **Show more** in the stock search moves the focus while you type (open: #216). A transcript shows a price that is too high when the sound is shorter than the video; only the sound is paid (open: #259). Finding the best moments of a video and sharing it in the same instant can fail once (open: #213). An export asked for through the API does not say that a graphic cannot be shown. An empty library on a phone still says "Drop" | The screens named | S |
| True and useful pictures on the timeline | A very short clip can show a picture from after its end (`clip-picture.tsx`, `Filmstrip`). Graphics are plain blocks with cut-off names: a small picture would tell them apart. Open: #223 | Timeline | S |
| One way to write a time | The timeline counts frames after the dot (0:11.15), the chat tenths of a second (0:11.5): the same moment at 30 fps. Choose one | Timeline, chat | S |
| Closing a gap on the timeline | Say when locked captions stay behind, and when the middle of an overlay video across the gap is cut out. Keep several captions in the gap in their order. Say why `.` does nothing on a clip that touches the next one. Open: #214 | Timeline | S |
| Small things in graphics | On a tall journey with captions, the next sign covers the first name for 1.4 s. A German or Spanish chart still says "Source:". Plain scenes of a whole video leave the lower third empty. Open: #240 | Templates | S |
| Teams, roles, comments on a moment | Editing with others. Open: #264, #274, #256 | Access kinds, live updates | L |
| Post to social networks | Saves the last manual step. Open: #226 writes the title, description, and cover, but posts nothing | Export | L |
| A free voice without a key | The best small one needs GPL code, so it must be a separate add-on | Voice providers | M |

## Later

| Item | Why | Builds on | Size |
|---|---|---|---|
| Run code a model wrote, in a sandbox | Graphics that templates cannot make | Templates as data | L |
| Show other people's cursors | Changes merge today, but nobody sees who is where | Live updates | M |
| A place to share styles and templates | People reuse each other's work. Open: #233, a link to one style | Styles, templates | L |
