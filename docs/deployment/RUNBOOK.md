# Beelink runbook

The app runs on the Beelink (Windows + Docker Desktop/WSL2), reached over Tailscale.

| What | URL (Tailscale) |
|---|---|
| Training app (calendar, coaching, dashboard, admin) | http://<beelink-ip>:3000 |
| API health | http://<beelink-ip>:8000/health |

## How code gets there

1. Merge to `main` and push.
2. GitHub Actions (`.github/workflows/docker.yml`) runs the tests, then builds two
   images and pushes them to GitHub Container Registry, tagged `:main` and `:<commit sha>`:
   - `ghcr.io/sneakyanalytics/fitness-tracker` (API)
   - `ghcr.io/sneakyanalytics/fitness-tracker-web` (React app behind nginx)
3. From the Mac: `./deploy_to_beelink.sh`. It checks Docker and the images, **backs up the
   database** (newest 10 kept in `/app/data/backups/`), copies `docker-compose.yml`,
   pulls, restarts and waits for `/health`.

The Beelink builds nothing and runs no source tree. It needs only
`C:\Users\<user>\fitness_tracker\docker-compose.yml`, `.env`, and the three Docker volumes
(`fitness_tracker_data`, `_logs`, `_shareable`), which hold the database, logs and Zwift files.

**Never** copy `.py` files into the data volume or `docker cp` code into containers as a
deploy method. It is lost on the next pull, and before October 2026 it made production
silently diverge from git.

## The old Streamlit admin

It was retired in October 2026 once the React app (including its `/admin` page) had covered everything
for a month. The last commit that contains it is tagged `streamlit-final`
(`git checkout streamlit-final`). Its container is removed by the deploy (`--remove-orphans`).

## Common tasks

```bash
./deploy_to_beelink.sh --first-run                    # first overhaul deploy: + backfill and goals
./deploy_to_beelink.sh                                # deploy what origin/main points at
./deploy_to_beelink.sh --version <sha>                # roll back / pin a specific commit
./deploy_to_beelink.sh --env TRAININGPEAKS_PASSWORD   # also push one key from the Mac .env
./sync_db_from_beelink.sh                             # copy the live DB to the Mac for testing
```

The Beelink `.env` has keys the Mac's doesn't (Zwift-to-Mac sync, email, news), so it
is never overwritten wholesale. `--env KEY` merges only the named keys. Values containing
`$` must be single-quoted (`KEY='va$lue'`) because Compose expands `$`; the script does this.

On the Beelink (PowerShell, in `C:\Users\<user>\fitness_tracker`):

```powershell
docker compose ps                                     # status + health
docker compose logs --tail 100 fastapi                # API logs
docker compose up -d                                  # start everything (pinned APP_VERSION in .env)
docker exec fitness-tracker-api python -m src.utils.maintenance --help
```

Restore a backup: stop the stack (`docker compose stop`), then
`docker run --rm -v fitness_tracker_data:/d alpine cp /d/backups/<file>.db /d/fitness_data.db`,
then `docker compose up -d`.

## HTTPS (needed for the microphone)

Browsers only allow the microphone on HTTPS, so voice input uses Tailscale's HTTPS in front of the web app. It is private to the
tailnet and survives reboots. Set up once, on the server (HTTPS certificates must be enabled in the Tailscale admin console):

```bash
tailscale serve --bg --https=8443 http://localhost:3000   # then open https://<machine>.<tailnet>.ts.net:8443
tailscale serve status
```

Port 8443 leaves 443 free for other apps. The same command on the Mac serves the dev copy (`bin/dev.sh`) to a phone.

## Keeping Docker stable on Windows

The 22:30 `FitnessTrackerNightlySync` task runs `scripts\beelink_nightly_sync.ps1`: pulls the
last 3 days and the whole current week from TrainingPeaks, links ride files and analyzes new workouts against the Review
step's suggestion (nothing is confirmed; that's still the Sunday review). Log:
`logs\nightly_sync.log`. Run by hand: `schtasks /run /tn FitnessTrackerNightlySync`.

The 05:00 `ZwiftSyncToMac` task runs `scripts\beelink_sync_zwift_to_mac.ps1` (shipped by every
deploy). It rebuilds today's workout from the saved plan inside the container, copies that plan
week's `Week_<n>` folder out of the volume and scp's it to the Mac. Log:
`C:\Users\<user>\fitness_tracker\logs\zwift_sync.log`. Run it by hand with
`schtasks /run /tn ZwiftSyncToMac`.

The `FitnessTrackerDockerWatchdog` task runs `scripts\beelink_docker_watchdog.ps1` every 10 minutes:
if Docker isn't responding it starts Docker Desktop (restarting it if the engine stays silent for
3 checks), and if the API container isn't running it runs `docker compose up -d`. It logs only
when it acts: `logs\docker_watchdog.log`. Pause it while working on Docker by hand:
`schtasks /change /tn FitnessTrackerDockerWatchdog /disable` (`/enable` afterwards). Set up by
`scripts\register_docker_watchdog.ps1`, which also removes the 72-hour time limit from the Docker
start tasks. Docker Desktop runs as that task's process, so the default limit killed Docker three
days after each start (2026-10-09).

Already in place: Docker Desktop auto-start tasks, `restart: unless-stopped`, health checks
(the web app waits for a healthy API), container log rotation (10 MB × 3),
image pruning after each deploy, sleep disabled, and the network watchdog task.

WSL settings (`C:\Users\<user>\.wslconfig`, applied 2026-10-06; previous file kept as
`.wslconfig.bak-20261006`). The machine has 20 GB RAM and 16
cores; a 2 GB cap leaves Docker very little headroom once Chromium runs a TrainingPeaks sync:

```ini
[wsl2]
memory=6GB
processors=4
swap=4GB
vmIdleTimeout=60000

[experimental]
autoMemoryReclaim=gradual   # returns idle memory to Windows (the original vmmem problem)
```

To apply changes: quit Docker Desktop, `wsl --shutdown`, then `schtasks /run /tn "Start Docker Desktop"`
(the `DockerDesktopAutoStart` task's background mode doesn't start it over SSH). The containers
come back on their own.

If the stack is down: start Docker Desktop, wait for it to say "running", then
`docker compose up -d`. Check `GET /health`. The Admin page (`/admin`) lists any recorded
background failures (nightly sync, analysis) under "Problems and updates".

## 2026-10-14: Docker after reboots (automatic login)

Docker Desktop only runs inside `<user>`'s desktop session (its WSL data, including the `fitness_tracker_data` volume, belongs to that profile). A Windows Update reboot on 2026-10-14 left nobody logged in, so Docker and every Interactive task (watchdog, nightly sync, Zwift) stayed down.

- Automatic login is now for **`<user>`**, set with `netplwiz` (password stored as an LSA secret, not in the registry). It needed `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device\DevicePasswordLessBuildVersion = 0`; the previous value 2 ("Windows Hello only") made Windows ignore automatic login.
- Docker Desktop `AutoStart` is true (`C:\Users\<user>\AppData\Roaming\Docker\settings-store.json`, backup `.bak-20261014`); `FitnessTrackerDockerWatchdog` remains the backstop.
- `Beelink-LockAfterAutoLogon` runs `C:\Automations\lock_if_idle.ps1` 3 minutes after `<user>` signs in, then every 2 minutes until 12 minutes, and locks the screen only after 170 s with no keyboard/mouse input (so a person at the TV isn't locked out mid-task). The re-checks matter: on the first reboot test the idle clock read 169 s at the 3-minute mark. Log: `C:\Automations\logs\lock_if_idle.log`.
- Docker Desktop starts from `<user>`'s `HKCU\...\CurrentVersion\Run` entry (`"...Docker Desktop.exe" -Autostart`); setting `AutoStart` in `settings-store.json` alone does not create it.
- Verified 2026-10-14 with two remote reboots: automatic login, Docker (about 20 s after boot), fitness API healthy, TaskChoreSync, Home_Dashboard and sports lighting all came back with no one at the keyboard, and the session locked.
- The June `<docker-user>` approach is retired: its automatic login and plain-text `DefaultPassword` were removed, and `DockerContextCheck`, `DockerDesktopAutoStart`, `DockerPipeTest`, `FitnessTrackerAutoStart` are disabled (not deleted). The `<docker-user>` account is disabled.
