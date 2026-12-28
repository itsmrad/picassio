# How many people can one server serve?

On a server with 4 cores, one web process keeps up with **50 people who all edit at the same moment**,
twice a second each, in projects of 300 clips: in 5 of 6 runs it answered 95 of 100 requests within
100 ms. Between 50 and 100 people, depending on the processor, it falls behind, and people then wait
seconds. Before the fixes below, that happened between 40 and 50. Nothing failed at any step: people
wait, and every edit is saved.

Nobody edits twice a second all day, so far more people than that can have the editor open. Several
web processes can share one database, and one of them can die without losing anything. On the same 4
cores they serve only about a tenth more: see "Several web processes".

What runs out first is the web process, which uses one core. Every edit writes the whole project back.

## How it was measured

`apps/server/scripts/load/people.ts` starts a web process, a worker, and an empty database, and plays
people for 20 seconds a step. Each one has a project of 300 clips, 9 more on the start page, and 60
files. Each keeps the event stream open, edits twice a second, opens the project, the media list, and
the start page every 10 seconds, and uploads a picture of 300 KB once a minute. Like the editor, a
person sends one edit at a time, and an edit counts from the moment it was made, so waiting behind an
earlier one counts too.

It ran on GitHub's `ubuntu-24.04` runners: 4 cores, 15 GB, nothing else running. Postgres 17 and the
script share those cores with the server. Each step ran on 3 runners, and with 50 people after the
fixes on 6. The processors differ from runner to runner, so the table has the middle result and the
range.

## Before and after

95th percentile of all requests in ms, and processor time of one core.

| People | Before | After | Web CPU before | Web CPU after | Database CPU before | Database CPU after |
|---|---|---|---|---|---|---|
| 10 | 45 (30 to 74) | 26 (17 to 177) | 25% | 15% | 24% | 17% |
| 20 | 51 (38 to 106) | 26 (13 to 82) | 44% | 21% | 48% | 34% |
| 40 | 354 (138 to 414) | 45 (18 to 51) | 92% | 44% | 113% | 74% |
| 50 | 4415 (2761 to 5108) | 60 (22 to 298) | 95% | 52% | 109% | 100% |
| 75 | | 2189 (66 to 3623) | | 72% | | 145% |
| 100 | | 5884 (1679 to 8251) | | 87% | | 168% |
| 150 | | 11235 (8893 to 12903) | | 89% | | 163% |
| 200 | | 13926 (12475 to 15019) | | 91% | | 151% |

With 50 people, news of an edit took about 19 seconds to reach another open page before, and 0.02 to
0.3 after. The web process used 370 to 700 MB, and at most 17 database connections were open. After
the fixes, one process answers at most 150 to 220 requests a second, however many people there are.

"After" is without the last two changes to lost connections and to turns in the queue.

## What was fixed

The times in this section, the test with 20 connections, and those under "When something breaks", are from a machine with 16 cores
that was busy with other work. **Machine load** is its load average: over 16, everything waits.

- **Every edit read and checked the whole project first.** The server now remembers the projects it used
  last, and the database only says whether they are still the same. That query went from 4.35 to 0.10 ms.
- **Every process read every event again, one at a time**, waiting in line with everything else. The
  message now holds the event. That is why news of an edit no longer falls behind.
- **An edit was compared with every clip.** Clips it did not touch are now skipped: 0.72 to 0.13 ms.
- **One person's 500 files held up everyone.** People now take turns.
  Finding the next job takes 40 ms instead of 8 when 30,000 are waiting, and 5 instead of 2 with 3,000.
  It stays that quick when a worker remembers the turns of 1,000 people.
- **Losing the database could stop the web server.** A connection lost in the middle of a change ended
  the whole process. It happened in 2 of our outage runs. Now only that change fails, and the editor
  sends it again, and the lost connection makes room for a new one.
- **A page's event stream that broke printed the person's sign-in token** on the server's console. It
  now goes to the log, without it.

## Long videos, and several exports at once

A real talk of 40 minutes (1080p, 25 frames a second, 1.2 GB), cut into 82 clips with 601 captions, on
the machine with 16 cores at a load of about 115. An idle machine is faster.

| What | Result |
|---|---|
| Upload, on the same machine | 15 s |
| It can be added to the timeline | after 24 s |
| First picture in the preview | after 258 s |
| Jump to another place in the preview | 0.07 to 0.12 s |
| Export at 1080p, 30 frames a second | 41.5 minutes, 850 MB |
| Most memory, server and FFmpeg together | 4.7 GB |
| Most disk, with the original | 4.9 GB |

Then three people each exported a film of 90 seconds at the same moment, and a fourth uploaded a short
video 5 seconds later. One server with 6 GB of memory, at a load of 100 to 170:

| | Before | After |
|---|---|---|
| Three exports | Stopped after 36 s: out of memory | All done, after 4.0, 7.0, and 7.2 minutes |
| Most memory | 5.9 GB, the limit | 4.1 GB |
| The fourth person's upload | Not ready when the server stopped | Ready after 4.4 s |
| Slowest page meanwhile | | 0.8 s |

Exports that began together each counted the same memory as free. Now they count what the others are
about to take, but only within one worker. A worker also keeps its last place free for short jobs, so
with 3 places the third export waited 4.0 minutes for its turn.

**Not worth trying again: letting FFmpeg lay captions and graphics over the video.** Mixed in RGB, the
picture stays close (59 to 63 dB) and takes 20 s instead of 40 before any text is drawn. Mixed in the
colours of the file it is about 2.8 times as fast, but further off (53 to 54 dB). Neither gives the same
picture as the preview, so the export draws every frame the way the preview does.

## Slowest queries with 50 people, after

| Query | Calls | Mean ms | Max ms | Total ms |
|---|---|---|---|---|
| Write the project | 2209 | 1.89 | 6 | 4183 |
| Store and send an event | 2353 | 0.13 | 3 | 317 |
| List a person's projects | 115 | 2.12 | 4 | 244 |
| Write the revision | 2209 | 0.09 | 1 | 209 |
| Lock the project for an edit | 2209 | 0.05 | 2 | 121 |

Next in line is writing the project: storing only what changed, and the whole project now and then,
would help the web process and the database most. Allowing 20 database connections in place of 10 made
no steady difference.

## When something breaks

`apps/server/scripts/load/trouble.ts` plays these.

| What | What happened | Machine load |
|---|---|---|
| 100,000 edits in 12 minutes, 16 people | Memory in use stayed at 67 MB in the web process and 59 MB in the worker from 10,000 edits to the end. No leak | 30 to 130 |
| The database is away for 30 seconds, 5 people edit | Every edit was saved once and every open page heard of it. Edits work again 6 seconds after the return, because the editor waits longer between attempts. A picture sent meanwhile was ready 4 seconds after it | 91 to 107 |
| The worker is killed while it imports a video | Another worker took over after 30 seconds, when the lease ended, and finished 18 seconds later | 32 to 48 |
| The disk is full, 64 MB | An upload is refused with a general error, edits are still saved, and the upload goes on once there is room | 52 |
| 500 pictures of one person, then one of another | The other person waited 57 seconds before the fix, behind all 500, and 3.4 seconds after it, behind 1. Measured before people took turns, when whoever had the fewest jobs running went first | 43 to 67 |

## Several web processes

Three web processes, one worker, and one database, on one runner with 4 cores. 50 people each edited
twice a second through two of the processes, listened at the third, and sent a picture. One process was
killed after 15 seconds and started again 10 seconds later. On 3 runners:

- **Edits:** all 12,631 were saved, each once, and all three processes showed the same projects after it.
- **News:** the other pages heard of every edit. Streams of the killed process connected again elsewhere
  and caught up within about 6 seconds on the two faster runners.
- **Jobs:** all 150 pictures were ready at the first attempt.
- **Waiting:** with one process gone, 95 of 100 edits were saved within 155 and 599 ms on the two faster
  runners. The slowest could not keep up, also before the kill: 5 to 9 seconds. Nothing was lost there.

One process and then three on the same runner. 95th percentile of all requests in ms, middle of 3
runners and the range:

| People | 1 process | 3 processes | Requests/s, 1 process | Requests/s, 3 processes |
|---|---|---|---|---|
| 50 | 245 (26 to 340) | 40 (37 to 63) | 116 | 116 |
| 100 | 5637 (1895 to 7798) | 4055 (748 to 6674) | 174 | 197 |
| 150 | 12116 (8936 to 12372) | 10361 (8013 to 11377) | 168 | 198 |

With three processes the 4 cores are full, so more people need more cores or a database on a machine of
its own, which we have not measured. Each web process uses about 500 MB and up to 11 database
connections, and counts request limits on its own.

## Run it

```sh
docker run -d --name load-pg -p 127.0.0.1:5598:5432 -e POSTGRES_PASSWORD=test \
  postgres:17-alpine -c shared_preload_libraries=pg_stat_statements
export LOAD_DATABASE_URL=postgres://postgres:test@127.0.0.1:5598/postgres
node apps/server/scripts/load/people.ts 10 50 100 200
node apps/server/scripts/load/trouble.ts outage   # or several, killed, queue, leak, disk
LOAD_WEBS=3 node apps/server/scripts/load/people.ts 50 100   # three web processes
```

Each run makes its own database and removes it. It calls no provider, so it costs nothing. `disk` needs
`LOAD_DATA_DIR` on a small disk: `sudo mount -t tmpfs -o size=64m,uid=$(id -u) tmpfs /some/folder`.
