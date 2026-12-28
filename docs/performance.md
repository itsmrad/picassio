# How many people can one server serve?

On the busy machine we measured, one web process answers 95 of 100 requests **within about 200 ms for
up to 20 people who all edit at the same moment**, twice a second each, in projects of 300 clips. At
40 it takes 0.6 seconds, at 50 several seconds. Before the fixes below, 20 people already waited 0.9
seconds and 40 waited 11. Nothing failed at any step: people wait, and every edit is saved.

Nobody edits twice a second all day, so far more people than that can have the editor open. For more
at once, start more web processes on the same database: they already share events and jobs. We have
not measured that yet.

What runs out first is the web process, which uses one core. Every edit writes the whole project back.

## How it was measured

`apps/server/scripts/load/people.ts` starts a web process, a worker, and an empty database, and plays
people for 20 seconds a step. Each one has a project of 300 clips, 9 more on the start page, and 60
files. Each keeps the event stream open, edits twice a second, opens the project, the media list, and
the start page every 10 seconds, and uploads a picture of 300 KB once a minute. Like the editor, a
person sends one edit at a time, and an edit counts from the moment it was made, so waiting behind an
earlier one counts too.

The machine has 16 cores and was busy with other work the whole time. **Machine load** is its load
average during that step: over 16, everything waits for a core. So the times below are worse than on
a server of its own, and they vary from run to run. Processor time for each request hardly does.
Postgres 17 ran in a container with 4 cores and 2 GB.

## Before and after

Times are in milliseconds, 95th percentile. **News** is how long until another open page hears of an
edit. Memory is of the web process.

| People | | Requests/s | p50 | p95 | p99 | Edit | Open | Media list | Start page | Upload | News | Web CPU | Worker CPU | Database CPU | Memory | Connections | Machine load |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 10 | before | 23 | 54 | 129 | 169 | 132 | 131 | 92 | 91 | 369 | 130 | 40% | 3% | 38% | 387 MB | 14 | 44 |
| 10 | after | 23 | 49 | 98 | 132 | 98 | 97 | 47 | 79 | 227 | 88 | 28% | 3% | 34% | 362 MB | 9 | 61 |
| 20 | before | 46 | 582 | 905 | 1008 | 912 | 434 | 511 | 437 | 1770 | 13011 | 75% | 4% | 76% | 461 MB | 16 | 47 |
| 20 | after | 46 | 74 | 239 | 354 | 244 | 157 | 190 | 117 | 842 | 230 | 41% | 2% | 66% | 422 MB | 15 | 73 |
| 30 | before | 55 | 3346 | 5633 | 5859 | 5688 | 680 | 675 | 712 | 2419 | 18704 | 82% | 5% | 88% | 478 MB | 16 | 46 |
| 30 | after | 71 | 847 | 1477 | 1596 | 1483 | 615 | 585 | 625 | 2175 | 1466 | 58% | 4% | 99% | 431 MB | 15 | 77 |
| 40 | before | 49 | 4097 | 10863 | 11574 | 11093 | 1215 | 1645 | 1636 | 4677 | none came | 73% | 5% | 73% | 488 MB | 16 | 49 |
| 40 | after | 88 | 291 | 634 | 1085 | 618 | 683 | 538 | 515 | 1667 | 604 | 67% | 4% | 119% | 421 MB | 16 | 70 |
| 50 | before | 41 | 4160 | 14892 | 16086 | 15456 | 2178 | 2144 | 2140 | 7331 | none came | 65% | 7% | 60% | 474 MB | 17 | 61 |
| 50 | after | 87 | 2653 | 6238 | 6599 | 6364 | 846 | 849 | 995 | 3166 | 6333 | 65% | 5% | 114% | 453 MB | 16 | 72 |

An earlier pair of runs went on to 100 and 200 people. Both versions are far past their limit there:
edits take 14 to 18 seconds. Requests a second went from 55 to 98 with 100 people, and from 67 to 95
with 200. No request failed.

## What was fixed

- **Every edit read and checked the whole project first.** The server now remembers the projects it used
  last, and the database only says whether they are still the same. That query went from 4.35 to 0.10 ms.
- **Every process read every event again, one at a time**, waiting in line with everything else. The
  message now holds the event. With 20 people, news of an edit went from 13 seconds to 0.2.
- **An edit was compared with every clip.** Clips it did not touch are now skipped: 0.72 to 0.13 ms.
- **One person's 500 files held up everyone.** Whoever has the fewest jobs running now goes first.
- **Losing the database could stop the web server.** A connection lost in the middle of a change ended
  the whole process. It happened in 2 of our outage runs. Now only that change fails, and the editor
  sends it again.
- **A page's event stream that broke printed the person's sign-in token** on the server's console. It
  now goes to the log, without it.

## Slowest queries with 50 people, after

| Query | Calls | Mean ms | Max ms | Total ms |
|---|---|---|---|---|
| Write the project | 1597 | 2.94 | 19 | 4691 |
| Store and send an event | 1757 | 0.22 | 5 | 389 |
| List a person's projects | 109 | 3.18 | 9 | 347 |
| Write the revision | 1597 | 0.16 | 2 | 253 |
| Lock the project for an edit | 1597 | 0.10 | 5 | 154 |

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
| 500 pictures of one person, then one of another | The other person waited 57 seconds before the fix, behind all 500, and 3.4 seconds after it, behind 1 | 43 to 67 |

## Run it

```sh
docker run -d --name load-pg -p 127.0.0.1:5598:5432 -e POSTGRES_PASSWORD=test \
  postgres:17-alpine -c shared_preload_libraries=pg_stat_statements
export LOAD_DATABASE_URL=postgres://postgres:test@127.0.0.1:5598/postgres
node apps/server/scripts/load/people.ts 10 50 100 200
node apps/server/scripts/load/trouble.ts outage   # or killed, queue, leak, disk
```

Each run makes its own database and removes it. It calls no provider, so it costs nothing. `disk` needs
`LOAD_DATA_DIR` on a small disk: `sudo mount -t tmpfs -o size=64m,uid=$(id -u) tmpfs /some/folder`.
