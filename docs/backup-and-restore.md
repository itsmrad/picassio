# Backup and restore

Back up three things: the **database**, the **media files**, and your **settings** (`.env`, or
`.env.local`). Save the database first and the files second. Then every file the database knows about
is in the copy, because deleted files stay for 7 days.

## Docker Compose

Back up, while it runs:

```sh
docker compose exec -T database pg_dump --username picassio --format custom picassio > picassio.dump
docker compose exec -T worker tar --create --directory /data files > picassio-media.tar
cp .env picassio-settings.env
```

Keep all three somewhere else, and keep the settings private.

Restore, on a machine with the same `.env` and **no data yet**:

```sh
docker compose up --detach --wait database
docker compose exec -T database pg_restore --username picassio --dbname picassio --exit-on-error < picassio.dump
docker compose run --rm --no-deps -T worker tar --extract --directory /data < picassio-media.tar
docker compose up --detach --wait
```

To try a restore on the same machine, first remove everything. **This deletes all your data**, so
check your backup files first: `docker compose down --volumes`.

## `npm run dev` or `npm start`

Everything, secrets included, is in `apps/server/data`. **Stop Picassio first**, then:

```sh
tar -czf picassio-data.tar.gz -C apps/server data
```

Restore, with Picassio stopped and no `apps/server/data` folder there (rename an old one):

```sh
tar -xzf picassio-data.tar.gz -C apps/server
```

## Good to know

- Uploads that had not finished are not in a Docker Compose backup.
- With a hosted database or an S3-compatible bucket, use the provider's own backups, and turn on
  versions or copies for the bucket.
- A backup you never restored is a guess. Try it once.
