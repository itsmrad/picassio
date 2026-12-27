# How many people can one server serve?

One web process keeps up with **about 50 people who all edit at the same moment**, twice a second
each, in projects of 300 clips. Before the fixes below it was about 25. People who watch, read, or
think cost almost nothing: an open event stream is only memory. With 100 people editing at once,
one process is not enough. Start more web processes on the same database; they already share events
and jobs.

What it runs out of first is the processor time of the web process, which uses one core.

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

<!-- table -->

## When something breaks

`apps/server/scripts/load/trouble.ts` plays these.

<!-- trouble -->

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
