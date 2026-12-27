# Backlog

Ordered by worth to a person making a video. Size: S is under a day, M a few days, L a week or more.
An item leaves this list when it is on `main` with a passing test. What works today is in `ROADMAP.md`.

## Before the first public user

| Item | Why | Builds on | Size |
|---|---|---|---|
| Stop copying of a real person's face or voice | Nobody may be impersonated. Cloning stays off until this exists | Generation routes | L |
| Confirm email, reset password | People lose accounts without it | Better Auth, an email provider | S |
| Files in object storage | Files on one disk tie the app to one machine | `storage` service | M |
| A storage limit for each person | One account can fill the disk | Usage limits | S |
| A person listens to every bundled song and sound | They were checked by measurement only | Sound library | S |
| Delete an account and everything in it | People have a right to it | Project delete | M |

## Next

| Item | Why | Builds on | Size |
|---|---|---|---|
| Captions in Chinese, Japanese, and Korean | Letters are missing from the bundled fonts, so the app warns today | `missingFonts`, fonts loaded when needed | M |
| Export in parts on several machines | Long videos wait on one machine | Job queue, export chunks | L |
| Teams, roles, comments on a moment | Editing with others | Access kinds, live updates | L |
| Post to social networks | Saves the last manual step | Export, each network's sign-in | L |
| Files to exchange with other editors | People finish work elsewhere | `ProjectDoc` | M |
| A free voice without a key | The best small one needs GPL code, so it must be a separate add-on | Voice providers | M |
| Hardware video encoding | Faster exports where the machine has it | FFmpeg options | S |

## Later

| Item | Why | Builds on | Size |
|---|---|---|---|
| Run code a model wrote, in a sandbox | Graphics that templates cannot make | Templates as data | L |
| Phone and tablet layout | Small fixes away from the desk | App frame | L |
| Two people in the same project at once | Operations merge today, but cursors and conflicts are not shown | Live updates | L |
| A marketplace of styles and templates | People reuse each other's work | Styles, templates | L |
