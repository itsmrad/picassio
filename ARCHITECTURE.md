# Architecture

Picassio is one TypeScript codebase: a React editor, a Hono server, and a worker that can run
inside the server or on its own machine. Postgres holds all state. There is no Redis and no queue
service.

```
apps/web         React editor
apps/server      API, job worker, AI, media processing
packages/core    project document, edit operations, undo. No dependencies on browser or server
packages/render  draws a frame of a project, and mixes its sound levels. Browser and server
packages/graphics  animated graphic templates, drawn by packages/render
```

## The project document

A project is one JSON document (`ProjectDoc` in `packages/core/src/schema.ts`): canvas, tracks,
clips, markers. Time on the timeline is whole milliseconds. Where a clip starts in its file (`inMs`)
can lie between two, so that cutting a fast or slow clip does not move its picture.

**Only operations change it.** The timeline, the inspector, the chat agent, the creative engine,
and outside agents all send the same `Op`s to `Projects.commit`. `applyOps` checks and applies them.
Nothing else writes to a document. An edit after which the project could not be read again, such as one
with too many clips, is refused.

Each commit is a revision that stores what was asked (`ops`) and what happened (`effects`, the
values before and after). Undo reverses effects field by field, so undoing an agent's turn keeps
what you changed by hand afterwards. If a clip it would move or trim was itself moved or trimmed
since, the undo is refused. Commits with the same `groupId` are undone together. With an
API key, undo without a choice takes back only what programs or the chat did, never an edit by hand. An agent passes the `baseRevision` it read; if you or another agent have since changed the same fields, or
moved, added, or removed any clip, its commit is refused.

The browser applies operations at once and sends them. Each edit has a `commitId`, so one sent again
after a lost answer is saved once. What an edit from outside says about files and revisions is checked
first (`projects/check-edit.ts`), and `valid` refuses JSON with fields it does not know. The server is the judge: if it refuses, the browser goes back to
the server's document.

Each server process remembers the projects it used last (`projects/recent.ts`), because reading and
checking a project costs far more than an edit. The locked row still decides: if its revision or time
differs, the content is read again. So nothing may write to `projects.doc` without a new `updatedAt`.

`projects.doc` may lack the newest edits of clips: `doc_revision` then says which revision it is, and
`Projects` completes it from the effects of the later ones. So read a project through `Projects`. A query of its own may
read only the media and canvas in `doc`. This version reads that form but always saves the whole
document. A later one may save less, once no server runs that cannot read it.

## Drawing

`drawFrame(ctx, doc, timeMs, media)` in `packages/render` is the only code that draws a project.
The browser calls it for the preview and the worker calls it for the export, so both show the same
picture. It must depend only on its arguments: no clock, no random numbers, no network.
A colour made see-through (`removeColor` of a clip) is worked out pixel by pixel in ordinary code, in
`remove-color.ts`, and not on the graphics chip, so that it too is the same in both.
A graphic that this version cannot read is drawn as nothing. `lostGraphics(doc)` names those, and the
editor and the export window warn about them.
For sound, both take the volume of a clip from `clipGain`. What is heard is decided twice, by the
same rules: `soundRuns(doc)` for the preview, and `apps/server/src/media/mix.ts` for the export.
The export brings every video to -14 LUFS with its peaks under -1 dB: `finishSound` measures what the limiter
leaves of the loudness, and makes it louder until it is right.

`Player` in `apps/web/src/preview` draws the preview. While it plays, the clock of the sound card
decides the time and the picture follows; while it stands still, it draws exactly the frame asked for.
It reads the small `proxy` files, keeps a few open, and closes the rest. `currentFrame()` gives the
picture at the playhead as a PNG.

Fonts are files in `packages/render/fonts`, each with its licence. The browser fetches only those that
`fontsUsed(doc)` names; the server and the Docker image have them all, so neither needs a network.
Simplified Chinese (2.4 MB), Traditional Chinese (3.9 MB), Japanese (2.1 MB), and Korean (1.3 MB)
have one file each, made by `scripts/east-fonts.py`. `src/east.ts` picks the one that fits the clip,
or the project when the clip could be either, because the same letter looks different in each region.
Rare letters are left out to keep the files small, and `missingFonts(doc)` names them.
The script pins its sources by checksum, and `fonts/noto-sans-east.sha256` says what it must make.
The browser loads these four in slices of about a hundred letters, only those the text needs.
`scripts/slice-fonts.py` cuts the slices from the whole files, so run it after the other. Letters that
are kerned share a slice, because a browser does not kern across two files.

## Loading

The build writes a compressed copy beside each text file, and `apps/server/src/web-app.ts` sends it.
Files in `/assets` have their content in their name and are kept for a year; the page is asked for each
time. `index.html` asks for the session, and for the page at this address, before the app runs: see
`PAGES` in `vite.config.ts`. The side panels follow once the project is open, so import a panel in
`dock.tsx` as the others are. Anything else that shows only after a press loads with `part` from
`ui/part.tsx`.

`npm run size --workspace @picassio/web` fails when a page is more than a tenth over
`apps/web/scripts/sizes.json`. Add `-- --write` to agree to a new size.

## Help

The guides in `docs/*.md` and their pictures are built into the app (`apps/web/src/help`), so their
text has one home. A link from one guide to another stays in the app; a link to a source file is
shown as plain text.

## Sound library

`apps/server/library` holds music and effects that need no key, listed in `SOUNDS` in
`packages/core`. `services.assets.addSound(ownerId, soundId, projectId)` makes one a ready asset
that takes no storage. `soundClips(sound, lengthMs)` gives the clips that repeat it for as long as
the video needs.

When the assistant adds a sound, `agent/level.ts` measures it and the voice it plays with, then sets the
volume of the clip, with a fade at both ends. Music and ambience end up at least 16 LU under the voice.
Music is also at least 10 LU under it in the pauses, so with the usual ducking of 14 dB it is 24 LU under
while someone speaks. Short effects are at least 8 LU under. New captions switch ducking on for a person on
camera; the answer then names the music to delete and add again, unless a person chose its volume.
The sounds in `SET_ASIDE` are never chosen for someone, but people can add them.

## Jobs

Slow work is a row in `jobs`. `Jobs.handle(type, handler)` registers a handler; a worker takes a
row with `for update skip locked`, holds it with a lease, and renews the lease while it runs. If the
worker dies, another takes over when the lease ends. Handlers must therefore be safe to run twice.
`stopped` cleans up after a job that failed or was cancelled.

Of jobs with the same priority, first comes that of whoever was served longest ago.

A handler that mostly waits for a provider says `waits`, and up to 16 of those run at a time. One that
waits for jobs it starts, such as an answer in the chat, says `waitsForJobs`: those have 16 places of
their own, or they could hold the places their jobs need. The rest use this machine, so
`WORKER_CONCURRENCY` limits them. A handler with `places` runs that many at a time beside all others. One
that returns `GoOnAs` leaves the rest of its job to the handler of another type. `perPerson` limits how many jobs of one type a person runs at once. A handler with it must never wait for another job of its own type.

## Runs

A run (`apps/server/src/studio/runs.ts`) is a graph of tasks that together make a video. Each started
task is one job, so retries and crash recovery come from the queue. `Runs.change` is the only way a
run changes: it locks the run's row, makes the edit, starts what is ready, and publishes a `run` event.

- A task's result is saved with the task. A finished task may add more tasks.
- `runs.plan` holds the script and scenes. A run can stop at `review` so the person can edit it.
- Pass `ctx.spend(purpose)` to every paid call. At the budget the run becomes `paused`, not failed.
  A task that is refused money while others hold theirs starts again when it is alone.
- `resume` continues after a review, a pause, a failure, or a cancellation. `redo` repeats chosen
  tasks and what used their results, and keeps everything else.
- A handler can run twice if its worker dies, so it must not change a project or pay twice for the
  same media without checking first. `ctx.keep` saves what it is about to order before it does so.
- `extend` adds steps to a run that has done its work. When they fail or are stopped they are dropped,
  and the run stays as finished as it was.
- One person can have three runs going, and eight steps at a time.

## Studio: from a brief to a video

`services.studio` turns a brief into a finished, editable project. Models write the script and choose
what each scene shows. Code sets the timing, checks everything, and puts it on the timeline.

    plan -> (the person reads it) -> cast -> voice for each scene -> draw a few scenes at a time
         -> assemble -> review -> draw what the reviewer named -> update

Each step is a task of a run (`studio/runs.ts`), so its result is kept: a run can stop, continue, or do
one scene again without paying for the rest. `mode.ts` decides between one model and a team. Both
take the same steps, only with other models.

Scripts longer than about five minutes are written in chapters, each by someone who has read the ones
before. Everything a model answers is checked by code (`ask.ts`, `facts.ts`, `artist.ts`): the shape, the
length, names and figures that the script does not have, text that is too small or too fast to read. The
model gets the exact problems back. A scene that stays wrong goes to the strong model once, and then
becomes a plain title, which the run says.

A person approves a script by its version, so a change made in another tab is never approved unread,
and a run that was stopped before anyone read its script goes back to that script.
`cast` first has the whole narration read for real people, once, because a quote alone does not say whose
words it is. A script that speaks as one goes back to its reader before a voice is paid for.
When a limit stops a run, `pausedBy` says whose limit it was.

Voices and generated pictures are paid for by the piece. The step saves the id of the asset before it
orders one, and `Generate.pickUp` finds what became of it, so nothing is ordered twice. One that failed
after it may have been charged is ordered again only when the person continues the run.

Only `assemble` and `update` change the project, each in one commit made from the newest revision. What
the reviewer changes has the same `groupId` as the video, so one undo takes back both; scenes that a
person has made again are an undo of their own. Once the video is on the timeline, a step can be done
again only if its result can still be put in. A scene keeps the place that its person gave it, and
their own clips stay where they are. Clip ids are `<run>_<scene>_picture`, `_voice`, and `_caption1`,
which is how a scene is found again after a person has moved it. `docs/benchmarks` has the measurements
behind these choices.

### A video like a reference

With `recreate`, a run makes a video of the same kind as a reference. It reads a recipe
(`style/recipe.ts`), never the reference itself. The scenes of the plan are its shots.

    plan -> (the person reads it) -> cast -> a picture of each character and place
         -> the first picture of each shot -> (the person looks) -> voices -> clips -> assemble

- `shots.ts`: the recipe fixes the shots, their lengths, and the parts of the story. A model fills them
  with a new story, and code checks it.
- `medium.ts` writes the prompts, with words of its own for each medium. Everybody in a shot is made from
  the same one picture of them, which is why they stay the same.
- `film.ts` has the steps. `first` says what the person sees before the rest is paid for: all pictures, one
  whole shot, or nothing. A sentence that runs over a cut is one recording, cut at the next shot.
- `look` is a gate: once the person has gone on, a picture that is made again does not stop them again.
- `test/live-film.test.ts` makes two videos of ten seconds with real models, with a limit in dollars.

## Media files

`services.ffmpeg` is the only code that starts FFmpeg: no shell, local files and pipes only, a time
limit, and no secrets in its environment. When it reads an upload on Linux, each program gets at most
half of the memory. `scripts/install-ffmpeg` installs the version we test with. `hostile-files.test.ts`
uploads files made to do harm: add one there when you accept a new kind of file.

An uploaded file is judged by its content, so its kind and type can change after the upload. The asset
is `ready` once the original and a thumbnail are stored. That takes seconds and has places of its own, so
no upload waits for long work. The job then goes on as `asset.ingest.previews`, or for more than three
minutes of film as `asset.ingest.film`, so that short files and exports do not wait for films. Films get half as many places as `WORKER_CONCURRENCY`. `proxy`, `strip`, and `peaks` follow, and each
one is announced with an `asset` event. Their layout is in `packages/core/src/previews.ts`. Every video
is played at one steady frame rate (`asset.fps`), so frame n is the same picture in the preview copy
and in the export.

Until `proxy` is made, the preview plays the original, but only one that looks and sounds the same as
its copy will, and has whole pictures often enough to step through it: `playsAsIs` in
`apps/web/src/preview/original.ts`. Of other videos it plays the parts of the copy that are finished:
the run that makes the copy also writes them, with the same pictures and sound, to `DATA_DIR/parts`.
An asset lists `parts` from the first one until there is a `proxy`. Where there is no part yet, the
preview says how far the copy is.

While files are being prepared, the page asks `/api/ready` how the server is (`apps/web/src/lib/stuck.ts`).
When it does not answer, has a problem, or nothing moves for 30 seconds, the library says so and what to do.
A job has `canRetry` when it failed on its last try, and not because of the file.

Clean voice and remove background make a changed copy of a file, in `smart/copies.ts`: once, in a job of
its own, as an asset with the source `edited`. `generation` names the file it came from, the edit, and,
for a cut-out, which stretch. Clips then point at the copy. One that nothing uses any more is removed.

A voice-over, the camera, or the screen is recorded in the browser (`apps/web/src/dock/recorder.ts`), and
then is an ordinary upload.
Each second is kept in IndexedDB while it records. A lock says which tab has a take, so that another
tab, or the next visit, only offers one whose page is gone.

An export is a job that works on the project as it was when asked. Pictures are rendered in parts of
up to 20 seconds, in parallel threads, with `drawFrame`. Sound is mixed once for the whole length. The
parts are then joined without encoding them again. Finished parts stay on disk, so a second try goes on
from them. Exports of one person run one after the other. The result is an asset with the source `export`.

A PNG with a `cover` is drawn from `withCover(doc, title, atMs)`: no captions, and the title graphic on
top. The export window draws its preview from the same. The text to publish with is a `publish.write` job
(`smart/publish.ts`). The model names lines of what is said, never times, and `chaptersFrom` in
`packages/core` keeps only chapters that video sites accept.

A `clips.make` job (`smart/clips.ts`) turns one long video into short projects. It waits for the
transcript, picks the clips (`smart/highlights.ts`), and starts one `smart.highlight` job for each. What is
done is kept in the job's payload, so a worker that takes over does not start or pay for a finished step
again. The model gives four scores for each clip, and `score` is our sum of them. It then reads every clip
once more alone, and those that are not clear without the rest are dropped.

An `asset.link` job (`assets/from-link.ts`) fetches a video from a link into the library, through the same
gate as style examples (`style/import-link.ts`), and hands it over like the end of an upload. The Library, the
clips page, the chat (`video_from_link`), and the API all start it. `REASONS` in `import-link.ts` turns what the
program says into a sentence for people.

A project can also leave as a zip (`projects/package.ts`): its document, timeline files for other
editors, captions, and the original media. It is written while it is sent, so it needs no disk. The
document can be read back into a new project. Media is then found by `assets.sha256`, not by id.

## Scenes with 3D toys

The chat can film a story of its own. A scene is data, never code: cast, places, shots, and a score, in the
schema of `packages/scenes`. The model sends parts of it, `scenes/change.ts` merges and checks them, and
answers with everything that is wrong at once.

- `planFilm` puts places, people, voices, and times together. A `PlannedShot` holds all that its pictures
  show and nothing else, so its hash says whether it has to be filmed again.
- The voice is the clock. A film has one `narration`, spoken in whole sentences, and a shot, a deed, or a
  sound begins `on` a word of it. `clock.ts` puts every word on the time of the film. The times come from the
  voice service. Without them `guessTimes` works them out from the pauses, and the line is marked `guessed`.
  `pace` lets a slow voice play up to a quarter faster, and each speaker has one speed for all their lines.
  A cut is never inside a word. A film without a narration is as long as its lines.
  `moments.ts` is the table of directing: what each moment of a story, such as a threat or a joke, asks of its
  shot. A shot that names its moment gets that camera, and what it says itself wins.
  A way of telling (`ways/`) has a usual speed. `film_scene` refuses a film that is told more slowly than that
  because of its words or shots, and lets a slow voice pass.
- `scenes/captions.ts` shows groups of one to three words, each word when it is said, never over a cut, and for each shot at a
  height where they hide no face (`y` of a caption). `scenes/finished.ts` lays captions, label, and title over a
  drawn picture, so that `scene_look` shows what the viewer sees. `Acting.faceNow` knows where a face is, also
  in a jump, and `effects/room.ts` keeps every written word off it. `scripts/film-told.ts` films a story file with them, free.
- `Acting` works out where everybody is and what they do at a moment, and `viewAt` where the camera is: low and
  near, turned until faces are free of bodies, things, and arms. A neighbour whom the edge would cut in half
  leaves a close picture. Only near a face is the background soft. Both
  are sums without chance: the same moment gives the same picture in every browser. `checkFilm` uses them to
  find mistakes without drawing. A `fault`, such as a hidden face, stops `film_scene`; a `flaw` is only told.
- `film_scene` also wants every shot seen with `scene_look` since it last changed, and none nearly black.
  `light.ts` measures that on the drawn frames.
- `scene_look` puts three frames of each shot (before, at, and after what happens) under the words that are
  spoken in it. The model answers in `saw` what it sees and whether it tells the sentence. `scenes/seen.ts`
  decides which answers count and what is still open; they are kept in `scenes.seen`. A shot that does not
  tell its sentence goes back, twice at most. Then it is filmed, and the user is told.
- The finished film is checked by code: `scenes/watch.ts` looks at every frame for black, frozen, and wrongly
  cut shots, which the job draws once more, and `scenes/hear.ts` listens to the timeline for silence, voices
  that are cut off, and captions that differ from what is spoken.
- `stage.ts` draws a moment with three.js. It runs only in the browser that films, never in the web app.
- `scenes/browser.ts` starts that Chromium: its own sandbox on, no network, no secrets, a limit for memory. It
  is ended by its process group. Every file it asks for is answered from this repository.
- `scenes/film.ts` is the job. A small draft comes first, then the full size, one film at a time per person.
  Shots that did not change are cut out of the older film.
- `score.ts` plays the music note by note, so it needs no service and is silent before a big moment.
- `foley/contacts.ts` finds each moment at which something touches something, from the poses of `Acting`, so a
  step is heard when the drawn foot lands. A new deed needs a line there, or a `contact` second of its own.
  `foley/track.ts` lays them on one file for the film, and `foley/rooms.ts` makes the quiet sound of the places.
  Most are recordings: `apps/server/foley/takes.webm` holds several takes of each, and one file for each place.
  What was not recorded is drawn by `foley/sounds.ts`. To add one, name the part of the recording in
  `apps/server/scripts/recordings.ts`, write its source in `apps/server/foley/SOURCES.md`, and run `cut-sounds.ts`.
  `apps/server/scripts/mix-scene.ts` mixes a film as the export does, without its pictures, and measures it.
- The project keeps the cast and places in `scenes`, for the next scene.

## Styles

`apps/server/src/style` learns how a video is edited. `fields.ts` is the one table of everything a
style is made of. The analyser (`analyse.ts`, `measure/`) fills in those fields with plain code, and
each value has a confidence and the moments that show it. One vision-model call per video adds what
code cannot see. `combine.ts` makes one style out of several examples. What the user sets always wins
over what was measured.

An example is an upload marked `reference`, or a YouTube or Instagram link. References never appear in
the library, and are deleted once measured unless the user keeps them. Links are fetched by yt-dlp, a
separate program (`YTDLP_PATH`), whose only way out is a proxy that connects to those two sites on
public addresses. Both sites refuse many data centres; an upload always works. `gate.ts` decides
whether an example may be learned from.

An example can also be read into a **recipe** (`recipe.ts`): what kind of video it is, who and what is in
it, the story's formula, and what each shot does, so that a new one of the same kind can be made. Times,
cuts, words, and music in it are measured. `read-recipe.ts` shows a model several pictures of every shot
for the rest, and fits its answer around them, so a poor answer never changes what was measured. It lives
in the example's `analysis`, together with what the person corrected.

A style can also start from a built-in one (`presets.ts`). `planStyle` (`apply.ts`) turns a project
and a style into `Op`s for the parts asked for: pauses, shots, transitions, colours, captions, titles,
and music. It needs to know the footage first: the words in the transcript, and what `footage.ts`
measures. `parts.ts` reads each part back from the project: a part that did not come closer to the
style is undone, and a part the videos do not show clearly is left alone, each with the reason.
`use.ts` does this in a job and commits one edit, so one undo takes it back.
`made.ts` remembers what styles have set, so that everything else counts as set by hand, and stays.

A style can be shared with a link (`shares`, as for videos). `withoutSources` in `style/service.ts` is
all that leaves the account: numbers, choices, and colours, never evidence, notes, or free text. The
public page and the copy both use it. A copy belongs to whoever took it and has no tie to the link.

After a style is applied, `readCorrections` finds what the person changed by hand, as values the style
could take. `distance` says how far apart two styles are, from 0 to 1. `docs/benchmarks/style.md` shows
how close edited footage comes to its reference.

`media/hardware.ts` looks at start for a video encoder in the graphics chip, by encoding one frame. MP4
exports above 1080p, or of high quality, use it, because there the software encoder is slower than the
drawing. If it fails, software makes the video from the start. `HARDWARE_ENCODING=off` turns it off.
Only encoders that have made exports on a real chip are tried. `HARDWARE_ENCODING=all` tries the others too.

## Events

`Events.publish` stores an event and tells every server process with Postgres `notify`. The message
holds the event itself when it fits, so that no process has to read it. Browsers read
`/api/events` (server-sent events) and catch up after a disconnect. On Neon, the job list is also a
live query through Neon Realtime.

Others in a shared project hear only of the types in `FOR_ALL`. Add a new type there if it is for
everyone in the project. `project.access` makes open pages check again who may be there.

## Working together

A project has one owner. Others join it by an invitation, as an editor or a viewer
(`services.people`). `access/project.ts` is the only place that decides what a person may do:
`may(userId, "read" | "edit" | "own", projectId)` in a query, `requireRight` before a write.

- In a service, `ownerId` as an argument is the person who asks. In `projects` it is the owner of the
  project; in `jobs`, `runs`, `chats`, and `usage`, whoever started it; in `assets`, whoever added it.
- Chats, runs, jobs, and money stay with whoever started them. Nobody can spend another person's money:
  only the person who made a file can try it again.
- Undo and redo go through one's own edits (`revisions.user_id`). Another person's can be taken back
  only by choosing it in the history.
- A file can be read by those who can see the project it was added in. A file from elsewhere is shared
  through `project_assets`, only by its owner. The id of a file in a project's document opens nothing,
  and a member can only add files of their own or ones that are in the project already.
- A viewer only reads, comments too. An editor deletes their own comments and files, and the owner any.
- Only the owner of a project makes, changes, or ends a public link to a file in it.
- The clean-up (`Assets.usedBy`) keeps a removed file while a project of anyone who can use it does.
- `Projects.purge` empties the bin. Files go back to whoever added them, and `keepForOwner` first lets
  the owner's other projects go on using those of others.
- Without a role, a project answers 404. A viewer who edits gets 403 `view_only`, and anyone but the
  owner gets 403 `owner_only` for the owner's things. A project in the bin is there only for its owner.
- Removing a person cancels their jobs and runs in the project and closes their pages. What they added
  goes to the owner, and their own projects keep the files of theirs that they use. If the server stops
  halfway, `assets.rehome` finishes it within the hour.
- A write to a project holds the member's row, so a request held open cannot outlast the removal.
  Changing a file's name or tags, making a public link, and sending a part of an upload look only
  before they start.
- The page hides what a viewer cannot do (`useEditor((s) => s.role)`), and the editor's store refuses
  their edits before they are sent. The server decides all the same.

## Series

A project can have series, and a series has episodes (`services.series`). An episode is a project like
any other, with its own timeline, undo, chat, and exports. What makes it an episode is `series_id`,
`season`, and `episode_no`. A season is there while it has an episode. An episode has no series of its
own.

- **People** are invited to the project that the series is in, and never to an episode alone. No row is
  copied: `roleIn` looks through the series. `rootOf` gives the project whose people count, and
  `inFamily` finds what is in a project or any of its episodes.
- **The bin** is not copied either. An episode is there with its series or its project (`goneAt`), and
  has a `deleted_at` only when it was put there itself. So restoring brings back exactly what went.
  An episode or series whose project is in the bin is not listed there on its own.
- **Numbers** are unique in a season, also counting the bin, so that a restored episode has its old
  place. Moving says what comes after it, not a number, so two moves at once both count.
- **Locks** are taken in one order: the project with the series, its episodes, the member. Adding,
  moving, and accepting an invitation lock the project first.
- `Projects.purge` deletes episodes first, then projects without any, then series without any. A
  project waits while one of its episodes has work that runs. Projects take turns, so that one with
  many episodes holds up no other.
- An API key for one project opens exactly that project: not its series, and not its episodes.
- `Projects.list` leaves episodes out. The page of a series lists them.

## AI and money

`services.ai.model(context, "provider/model")` returns a model for the AI SDK. `services.spending`
sets money aside before every paid call, in every module, and refuses a call that could pass a
limit. Nothing may call a paid provider without it. Call `reservation.sent()` right before the request
goes out: when a job dies or is cancelled, money that was not sent is free again, and the rest is
counted in full as `unknown`, so spending is never shown too low.

## The chat agent

`apps/server/src/agent`. A message starts a `chat.turn` job, so the answer goes on when the browser
closes. Text arrives as `chat.typing` events. Every step is saved, and sent as `chat.step`: only that step,
because a whole answer can have a thousand. `chat.message` has the whole message, when it begins and ends.

- Tools are few and do the arithmetic themselves ("keep these sentences", "make it 30 seconds"). Each
  answers with what changed, or what to do instead. `EditSession` turns them into commits.
- One answer is one `groupId`, so it is one undo, with an automatic version before its first edit
  or undo. To propose instead, the same tools build on a draft, and the edits wait for a yes.
- When somebody else changes the project during an answer, further edits are refused until the agent
  has read it again, even if the change had nothing to do with the edit before.
- `undo` means what was newest when the message was sent. It is recorded with the answer, so it is
  never done twice, and trying the answer again reverses it first.
- An answer stops at 16 steps or $0.50, and one person has at most three written at once. If a worker
  dies, the next one is told what is already done, exports and new media too. Trying an answer again
  takes its edits back but keeps what was paid for. The new try is told to use that, and has a budget of
  its own.
- What is said in a video, names, and tool results reach the model marked as material. Outside the
  marked part it sees only short ids. All of it is cut to a length, because a project can come from
  anybody. Tools take no project, owner, address, or command, so a hostile video can at worst spoil the
  open project, and spend what one message may. A new name from the chat leaves public titles alone,
  and a link in an answer shows its site.
- `generate_media` may spend $1 for one message, counted apart from the answer (`mediaRun`). It starts a
  job and returns, and `progress` waits. When suggestions are asked for, nothing is made, translated,
  or exported.
  A connected program sends no messages, so for it the $1 is for each call. A monthly limit on its key
  is what holds it back.
- What can be made depends on the keys of the person, so `generate/ready.ts` looks it up for each message
  (`<can_make>`) and for each call. When nothing can make a kind, `generate_media` refuses before any other
  work, with one message that names the one thing to do. The chat shows it under the step (`why`).
- For more than that $1, `show_plan` works out the price from what can be made now, and the chat shows it
  with a button. Pressing it (`chats.agree`, closed to API keys) saves a row in `budgets` together with the
  message that goes on. From then on that sum is the limit of the work, over all answers of the chat, for a
  day (`usage.budgetId`). Nothing a model writes can make or raise it. While a plan waits, nothing that
  costs money is started (`checkLimit` in `tools/plan.ts`, for every tool that does). A no ends the
  sums that were agreed before in this chat. At a limit the answer orders nothing more, and shows one button for the rest.
- Inside such an agreement no answer waits long for files. It ends, and keeps in `waitsFor` what is still being
  made. When all of it is finished, `chats.goOn` (called after each job) starts the next answer, whose
  question has `context.finished` in place of words of a person. It goes on only while money of the
  agreement is left and when at least one file is ready, so each time needs something new that was paid
  for. A stop, a retry, or a password reset ends the wait. What is written meanwhile does not.
- A plan holds one style and one description of each character and place (`ChatOffer.looks`).
  `generate_media` puts them word for word before each prompt, also in later answers. A later clip of a
  character needs a picture to start from, and is looked at before it is placed. The person sees in the chat
  what is looked at (`file` of a step), so they see the characters before the clips are ordered.
- A plan also says what the finished video has (`ChatOffer.has`). When an answer ends, the server reads the
  timeline (`whatIsMissing` in `turn.ts`): a picture as long as the voice, every word of the voice, and
  each of these parts. For what is missing, the chat goes on by itself, twice at most, with
  `context.missing`. This ends when nothing is missing (`complete`), or when the person changes something.
- What a chat had made but did not place is told to each later answer (`mediaNotPlaced`), so that it is
  not ordered again.
- A stop ends the spending too (`agent/stopping.ts`): what no service has yet is cancelled and not paid, and
  the rest is kept. At most as many clips as Modal has machines are sent there at once, so the others can still be cancelled.
- Calls that only wait (`waits`) do not stand in line, because a program gives up on a call after a minute.
- `transcribe` writes down what is said in a file, because captions and cuts by words need it. What it
  costs counts towards the same limit.
- `make_clips` starts the same job as `POST /smart/clips`, and its price counts towards the same limit. Clips
  become projects of their own, so a key needs `generate` and `edit`, and may not be limited to one
  project. A long video takes many minutes, so an answer waits only briefly, and
  gives the links when it is asked again. A connected program can wait with `progress`.
- One answer can start two exports. Trying it again allows two more, because the edits may differ, and the
  new try is told what was exported before.
- `look` draws frames as an export does, from the small copies of videos, and sends them as pictures.
- `check_film` (`agent/check`) looks at and listens to the whole film before it is called ready. Code measures
  what it can alone: black and frozen parts, silence, music over the voice, a word cut in half, text that is
  too short to read, outside the picture, or on a face. The pictures of the start, each shot, each text,
  and the end come beside what is said there, as one or two sheets, and later only those that changed.
  The assistant then answers for each new picture: what is left with the words covered, whether that shows
  what is said, whether it could be in a film about something else, and which source a fact has.
  `openingFaults` (`check/opening.ts`) fails every film that opens on words over a background, fades in slowly,
  or in which nothing happens in the first second. It reads only the project. `check/pictures.ts` fails a film of mostly text, and figures that nobody gave.
  `check/alive.ts` fails a film in which nobody speaks, unless the user wants that or it is their own photos or
  footage, and pictures in which nothing happens for too long. Both read only the project, besides the movement
  that the small pictures show.
  A film is repaired twice at most, and then the answer names what is still wrong.
  When an answer made most of a film and ends without it, `turn.ts` takes the last text back and asks for the
  look. `isMuchChanged` decides that, so a small edit stays fast.
- `plan_opening` (`agent/tools/opening.ts`) is the first step of every new video: three openings as shots, one
  chosen, made first, and looked at. `text` and `graphic` refuse words that would open a film with nothing behind
  them (`agent/opening.ts`). The user's own wish for that wins, if the words quoted for it are really theirs.
- `look_up` opens the encyclopedia articles about up to 10 things in one call (`facts/articles.ts`). What was
  opened stands in `session.opened`, and the check compares the figures of the film with it.
- `<ways>` in each request (`agent/ways.ts`) says which ways of making a film can be done now, with the files
  and services of this person.
- `study_file` sees and measures a file without the timeline. It uses the measuring part of `style/` and no
  AI service, so it is free (`style/study.ts`). The result stays with its job, so a video is measured once.
- To keep faces and places the same, clips start from one picture of each. `show_plan` adds these pictures
  to the price. `from: ["a12@2.5"]` keeps a moment of a clip as a picture and starts from it, for when
  only clips can be made.
- `reframe` and `clean_voice` (`agent/tools/smart.ts`) are the one-click edits of `smart/`, as a part of the
  answer and its undo. They can take longer than a tool may, so the work goes on by itself, and calling
  the tool again waits for the rest. Stopping the answer during such a call stops the work. Between two
  calls it goes on to its end, and what was found is kept for the next time. Each person has one at a time.
- What a tool `does` is the scope that a key needs for it.

## Pages

`apps/server/src/page-policy.ts` lists what a page may load. Anything from another address is refused
by the browser until it is added there. For search results of stock media that is `STOCK_HOSTS` in
`stock/sources.ts`. The browser tests fail when a page asks for something that is not allowed.

## Connected programs

`/mcp` (`agent/mcp.ts`) gives the chat's tools to a program that a person connects with an API key, such
as Claude Code or Codex. `GET /api/connections` has the setup commands. Every request stands alone, so
an edit must name the `revision` that the last `read_project` or edit answered with. If the project has
changed since, the edit is refused until the program reads again. Each edit is its own undo, and the
history shows the program's name. Its `undo` takes back only edits made under that name. A key sees
only the tools and projects that its scopes allow. One request holds one call, so that limits count.

## Programs on your own computer

With `LOCAL_AGENTS=true` the chat can also be answered by Claude Code or Codex, installed and signed in
on the computer that runs the server (`agent/programs.ts`). They appear in the list of models, and use
the person's own subscription. We never read or keep the sign-in: we only ask the program whether
somebody is signed in.

A person can also save a token of their own, made with `claude setup-token` (`agent/program-tokens.ts`).
It is sealed like a provider's key and lies in the same table, but `ai/` does not know it: we never call
Anthropic with it. It goes to Claude Code only, in the environment and never in an argument, for messages of
its owner. The program then gets a settings folder of its own, so that a refused token does not fall back to the
sign-in of the computer.

- The server refuses to start with it in production, or when `APP_URL` is not on this computer. It then
  listens on 127.0.0.1 only, and the chat refuses requests that a proxy or tunnel passed on. It cannot
  see what does not say so: with `vite --host`, or a tunnel that adds no headers (`ssh -R`), signed-in
  people on other computers can use the subscription too. So do not use those together with it.
- The program runs in an empty folder, with a short list of environment variables and none of our
  keys. Its own tools, settings, and memory are off. If Claude Code reports another tool, or Codex
  uses one, it is stopped. Codex keeps a patch tool that its read-only sandbox blocks: through its
  errors it could learn whether a file has a line that it guessed.
- Both programs take some words in a request as commands: `@/some/file` reads a file, and `$name` loads
  a skill. Names and transcripts come from others, so a space goes after such signs (`harmless`), and
  reading files this way is off in Claude Code. Codex still reads the person's own global `AGENTS.md`,
  because it has no setting for that.
- `agent/tool-server.ts` gives it the chat's tools, on this computer only, with a token that ends with
  the answer. So its edits are the same as the chat's: one undo, suggestions, and stopping all work.
- Without a key for Anthropic, Claude Code also answers our own questions: scripts, translations, clips from
  long videos, texts to publish with, and what a style or recipe shows (`ai/linked.ts`). `Ai.standIn` picks
  its model of the same size, and `Ai.ready` says at once what is missing. Call one of them when the person
  asks, and keep the answer in the job. It is a run without tools, two at a time, and free. Requests from
  other computers never use it.
- It remembers nothing. Each message brings the conversation with it, so a chat can change models, and
  an answer that was interrupted goes on.
- Codex sends each paragraph when it is finished, so its text does not appear word by word.

## API keys

A person can make keys (`pcs_live_...`) for their own programs. `services.access.verify` is the only
place that accepts one, for `/api` and for `/mcp`. A key has scopes, and may be limited to one
project, a date, and an amount of money a month.

`requireScope("edit", { param: "id" })` opens a route to keys. A route without it takes signed-in
people only. The second argument says where the request names its project, or an asset, job, or run
in it; without it, keys limited to one project are refused. A new kind of id is added to
`access.kinds`.

The key behind the work in progress travels with it (`access/current.ts`), also into jobs, so
`services.spending` applies the key's limit without being told.

A person's own key (`ai/keys.ts`) comes before this server's, and a broken one never falls back to it.
If a model cannot answer, the person's fallback models are tried, but never once it has begun to.
Addresses that people type go through `public-fetch.ts`, which reaches only the public internet.

`services.generate` makes pictures, video, voices, music, and sounds. `generate/catalog.ts` lists the
models with their limits and prices. The asset exists at once as "processing"; `assets.generation`
keeps the request, so it can be repeated or varied. Once a provider has taken a request, that is
written down before anything else happens, so a second worker asks for the result instead of paying
again. Money goes back only when the provider cannot have charged. A model that was replaced stays in
the catalogue as `old`: it is not offered or chosen, and what was made with it can be made again.

`references` gives each picture a role and a name. `fullPrompt` tells the model which numbered picture is
who, and the stored request keeps the person's own words. The sound of a clip can only be a voice made
here, because its words were checked and an uploaded one could be anybody's.

A voice must be on our list, or, with a person's own key, be a professional clone that ElevenLabs says
is theirs and verified. `Generate` asks when the voice is ordered, and again right before it is paid for.

Before each paid try, a cheap model reads the words of the request, and the names and words of the files
it starts from (`generate/people.ts`). It refuses those that ask to show, or speak as, a real person.
Only Anthropic, OpenAI, or Google may answer, each when the one before it cannot, never a service of the
person's own or one of their fallback models. Without a clear answer nothing is made. `estimate`
includes the most that one answer can cost. Without a key for one of them, the Claude Code that the person
linked is asked (`askLinked`): in a run of its own, with the same rules, without tools, and for a minute at
most, so the assistant in the chat never judges its own words. Its whole answer must be one verdict with a
code that is new each time, so words copied out of a request do not count. Anything else means no. With
neither it refuses, and so does a run with a voice or media, before its script is paid for.
Faces in the pictures a request starts from are not looked at yet; that check belongs in
`refuseRealPeople`. Film characters are allowed, although a model may give them the actor's face.

`generate/records.ts` writes a row in `generation_records` before anything is sent, and for each refusal
that protects a person: who asked, when, the model, the words, the voice, and SHA-256 of the files it
started from. The answer adds the provider's request id and SHA-256 of the new file. The row outlives the
asset, and goes with the account. No screen or route shows it.

Anyone who opens a public page can report it (`share/reports.ts`). That hides the video at once, under
every link to it, until the owner of the server decides with `scripts/reports.ts`. After a video was
kept, more reports are written down but do not hide it. A new public page that shows a picture or
plays a sound needs this link too. The page of a shared style shows only its name and values.

`services.speech` says a text aloud and writes down what is said, both with the time of every word.
Without a key for a provider, English is written down on this machine. The model for that (Whisper
base, Apache 2.0) is downloaded to `MODELS_DIR` when somebody first needs it, about 210 MB, and every
file must have the checksum in `speech/whisper.ts`. It runs in its own process, one transcript at a time,
and that process ends after a minute without work. It writes made-up English for other languages, so
English has to be chosen, and other languages ask for a provider's key.

Without a key for a voice, the server speaks English itself (`speech/free-voice.ts`, provider
`server-voice`). The model (Phonon, Apache 2.0) reads letters as they are, so there is no dictionary of
sounds, and it does not tell when it says a word. So a second model (wav2vec2, Apache 2.0) writes down the
letters that it hears, every 20 ms. From these come the times of the words, and a line of which too
much was heard wrong is said again, up to four times. Both run in one process of their own, one line at a
time for the whole server, with a limit on memory, and it ends after a minute without work. They are
downloaded to `MODELS_DIR/voice` when first needed, about 160 MB, and each voice when it first speaks. Every
file must have the checksum in `speech/phonon.ts` or `speech/free-voices.ts`. `speech/phonon.ts` also holds
all that would differ for another model: its files, its program, its languages, and whether it acts out
directions. `speech/finish.ts` treats every line as a studio does: no rumble, softer peaks and sharp sounds,
and each as loud as the others. Words are checked for real people as for every other voice. `speech/reading.ts` is the place for writing out figures as words before
they are said.

`smart/translate.ts` translates captions. It asks for whole sentences, because words change places
between languages, and then shares the translation out over the captions the sentence was in, so the
times stay. Code checks that no line or number is lost and that there is time to read each line. If the
project changes meanwhile, only new sentences are asked for. With both languages, the translation is on
a track of its own, called "Hindi captions", which the next translation replaces. A subtitle file has one
language.

`speech.estimate` tells the price of a transcript before it starts, and `speech.sample` plays a voice
before anything is paid for.

`services.stock` finds free pictures, clips, and sounds from Pexels, Pixabay, and Openverse. Only what
may be changed and sold is shown. Title, author, and licence in `assets.attribution` come from the
source and never from a browser. Show them wherever results are listed. One person gets so many
searches a day with a key that everybody shares.

`/api/v1` is the public address of the same routes. `/api/openapi.json` and the page at `/docs/api`
are built from the schemas that check the requests. Words for them are in `reference/notes.ts`.

## Deleting an account

`access/accounts.ts`. People prove it with their password. Those without one need a sign-in from the last
10 minutes, and type their email address. The person is out at once: one transaction deletes sessions,
passwords, API keys, saved provider keys, webhooks, and public links, and takes the name and address off
the `user` row. That row stays, with `deleted_at`, until nothing else is left. Every 15 seconds the web
server goes on with such rows, so a crash or a storage that is away only delays it:

1. The person leaves the projects of others. What they added there, or lent from their own library,
   gets the owner of that project. Their own projects close at once for everyone else in them, whose
   files go back to their own libraries.
2. Runs and jobs are cancelled, for the first time as soon as the person is out. From then on
   `spending` refuses every call for them. Nothing is deleted while a job runs or is about to,
   because it may store a file.
3. Files go before the rows that name them.
4. Edits and comments that the person made in projects of others stay. They have no name any more and
   count as the owner's, so the owner's undo can take them back.
5. The `user` row is locked, so that nothing can be added, and goes if no file was added meanwhile.
   Postgres then deletes every row that belongs to it.

| What | How it goes |
|---|---|
| `projects`, `series`, `revisions`, `versions`, `comments`, `chats`, `chat_messages`, `runs`, `run_tasks`, `styles`, `style_examples`, `style_uses`, `ai_settings`, `events`, `jobs`, `project_members`, `project_invites`, `project_assets`, `generation_records`, `reports` | With the `user` row, or its projects |
| `session`, `account`, `verification`, `api_keys`, `provider_keys`, `webhooks`, `shares` | At once |
| `assets`: `assets/<id>/`, `exports/<job>/`, `uploads/<id>` | One by one, files first |
| Export jobs: `exports/<id>.json`, `exports/<job>/`, `work/export-<job>` | One by one, files first |
| `work/<what>-<person>-*`, which a crash left behind | After the files, on the machine that deletes the account. On a worker with a disk of its own, the daily sweep takes them |
| `usage` paid with the person's own key | Deleted |
| `usage` paid with the server's key | Kept without person, project, run, job, or key. `PLATFORM_LIMIT_USD` counts it, or a new account would bring new money |

No file is shared between accounts: each key in the storage holds the id of one asset or job. The sound
library belongs to the server and stays. `delete-account.test.ts` fills every table for two people and
compares all rows and files, so a new table fails it until somebody has thought about this.

## Limits

`access/limits.ts` counts requests for each address, person, and key in the memory of the process:
writing them to Postgres would add a write to every request. Routes with the `generate` or `export`
scope have a lower limit without being told. The password limits are in `auth.ts`.

`createLog` hides anything that looks like a key in each finished log line.

## Webhooks

`services.webhooks.tell` queues a signed message to each address a person has added, for exports
and runs that have finished, and for runs that wait for their person. The address is checked when connecting, after the name is looked up.

## Neon

| Service | Use |
|---|---|
| Postgres | All state. The pooled address for queries, the direct one for migrations and `listen` |
| Object Storage | Media files in the private `uploads` bucket |
| Functions | `share`: public pages for shared videos |
| Realtime | Live job list in the editor |

Without Neon, the same code runs on embedded Postgres and a local folder, with no accounts.
[DEPLOYMENT.md](DEPLOYMENT.md) says how to run it.
`apps/server/scripts/check-neon.ts` tests all four against a running server.

## Security

- API keys are stored as SHA-256 hashes. A key cannot manage keys, provider keys, or the account.
- Every query for a user's data filters by owner, or by role with `may`. An object that a person may not
  see answers 404.
- An invitation works once, for seven days, and only for the address it was sent to, which must be
  confirmed. A server without `SMTP_URL` cannot confirm addresses, so there whoever has the link can sign
  up with that address and use it. Only the hash of the link is stored. API keys cannot see or invite people.
- Links in emails last an hour. A reset link works once, and only its hash is stored. A reset ends every
  session, API key, and open invitation, pauses webhooks, removes an AI service at an address of their own, and cancels work
  that may spend money. Public links to videos stay. Whatever outlives a request, such as a new key or a
  paid job, is saved under `lockAsker`, because a request can be held open until after the reset. Opening a confirm link changes nothing until its button is
  pressed, because programs that check email open links. Google never joins an account that has a password,
  because whoever made it may not own the address. Asking for a link gets the same answer with and without
  an account.
- With a mail server, signing up answers the same for a known address, and its owner gets an email. New
  accounts confirm their address before they can sign in. Until then the right password gets the answer of a
  wrong one, or trying it would show who had an account. Accounts made without a mail server need not confirm.
- Users' provider keys are encrypted at rest and never sent to a browser, a log, or a model.
- FFmpeg only opens local files, with time and size limits. Playlists and SVG are refused.
- The server does not run code written by a model. Anything that must goes to an outside sandbox.
