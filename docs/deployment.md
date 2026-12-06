# Running it locally

Emulator Console is a **local developer companion**: you run it on your own machine, next to your own emulator, while you build and test an application against it. It is not designed to be hosted, shared over a network or exposed to the internet. The emulator keeps everything in memory and is wiped on every restart, so there is nothing to host; the console exists to make that workflow comfortable.

This page covers what runs, [using your own emulator](#using-your-own-emulator), health, the database file, upgrades and housekeeping.

## What runs

| Part | Notes |
| --- | --- |
| `console` | The console: one Node.js container with the pages and the JSON API. Its only state is one SQLite file on the `console-data` volume. |
| `emulator` | The AWS Emulator, a pinned and signature-checked release (built from `docker/emulator.Dockerfile`; see [Emulator setup](emulator-setup.md)). |

## Using your own emulator

You do not need the Compose stack if the AWS Emulator already runs on your machine. Run the published console image by itself and point it at your emulator. The commands below assume Docker Desktop and an emulator on port `9297`; use your own port in their place.

Start the emulator first, so that its credentials folder `~/.aws/emulator/9297` exists. Create the secret that encrypts stored target secrets once, and keep the file:

```sh
echo "APP_SECRET=$(openssl rand -hex 32)" > emulator-console.env
chmod 600 emulator-console.env
```

Then start the console:

```sh
docker run -d --name emulator-console --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  --env-file emulator-console.env \
  -e ALLOW_LOCAL_CREDENTIAL_FILES=true \
  -e LOCAL_TARGET_ENDPOINT=https://host.docker.internal:9297 \
  -v "$HOME/.aws/emulator/9297:/emu/9297:ro" \
  -v emulator-console-data:/data \
  ghcr.io/seelan-tech/emulator-console:latest
```

Open <http://127.0.0.1:3000>. After a few seconds a target called **Local emulator** is there. It reads the emulator's keys and CA from the mounted folder, so it keeps working when the emulator restarts, and [restart recovery](concepts.md#restart-recovery) works as it does with Compose. To see the emulator's version too, see [Showing the version in the console](emulator-setup.md#showing-the-version-in-the-console).

Keep `127.0.0.1:` in `-p`: the console has no login. For another console port, change only the first of the two port numbers, for example `127.0.0.1:3300:3000`.

### With typed keys instead of the credential files

Leave out `ALLOW_LOCAL_CREDENTIAL_FILES`, `LOCAL_TARGET_ENDPOINT` and the `/emu` volume, then choose **Add target** on the Targets page and fill in the form:

| Field | Value |
| --- | --- |
| Endpoint URL | `https://host.docker.internal:9297` |
| Verify TLS as | `localhost` |
| Credentials | **Access key + secret**, from `~/.aws/emulator/9297/emulator_credentials` |
| CA certificate | The contents of `~/.aws/emulator/9297/ca.pem` |

The emulator makes new keys and a new CA every time it starts, so such a target stops working after a restart until you add it again. The console cannot detect the restart either. Prefer the credential files when the emulator runs on the same machine.

### Upgrading and removing it

To upgrade, pull the image, remove the container and run the same `docker run` command again; your targets and fixtures stay on the `emulator-console-data` volume:

```sh
docker pull ghcr.io/seelan-tech/emulator-console:latest
docker rm -f emulator-console
```

To remove everything, also run `docker volume rm emulator-console-data` and delete `emulator-console.env`.

### Linux

These commands were written for Docker Desktop and have not been tested with Docker Engine on Linux. There, `host.docker.internal` does not resolve by default, an emulator that listens only on loopback cannot be reached from a container, and the console runs as user id 1000, which must be able to read the credential files.

## Health

`GET /api/health` answers `200` when the app and its database are up, and `503` when the database cannot be used. The container image has a health check that uses it.

## Database

The console stores its targets, fixtures, run history and activity log in one SQLite file, `emulator-console.db`, in `DATA_DIR` (`/data` in the container, on the Compose volume `emulator-console_console-data`).

- **Migrations** are applied automatically the first time the console opens the database (the files are in `db/migrations`, numbered; the database records how far it got in `PRAGMA user_version`).
- **Backups.** The emulator's contents are not part of the database; they are rebuilt from fixtures. To keep a copy of your targets and fixtures, copy the file while the console is idle, or ask SQLite for a consistent copy:

  ```sh
  docker compose exec console node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/emulator-console.db').exec(\"vacuum into '/data/backup.db'\")"
  docker compose cp console:/data/backup.db ./emulator-console-backup.db
  ```

  Restore by stopping the console and putting the file back at `/data/emulator-console.db`.
- **Looking inside.** Copy the file out (as above) and open it in IntelliJ, DBeaver or `sqlite3`. Avoid writing to a copy that the console is using.
- **Retention.** The activity log keeps the newest 50,000 calls; older rows are dropped automatically.
- **Using your own folder.** Set `DATA_DIR` (and mount a volume or folder there) to put the file somewhere else.

## Upgrading

```sh
git pull
docker compose up -d --build
```

The new container applies any new migrations before it starts serving. Tagged releases are also published as multi-arch images at `ghcr.io/seelan-tech/emulator-console`; use `image:` instead of `build:` to run one. To run the image without Compose, see [Using your own emulator](#using-your-own-emulator).

Note that `docker compose up` recreates a container whose configuration changed. If the **emulator** container is recreated it loses its in-memory state, which is what [fixtures](fixtures.md) exist for. Rebuild only the console with `docker compose up -d --build --no-deps console`. The emulator version is pinned and upgraded deliberately: see [Emulator setup and versions](emulator-setup.md).

## Housekeeping jobs

One timer runs inside the console: the restart watcher (every 5 seconds, only for credential-files targets). It also makes sure the **Local emulator** target exists.
