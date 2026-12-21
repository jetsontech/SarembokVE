# Operations and recovery

Start with the [runtime checks](RUNTIME_OPERATIONS.md). Record the revision, current image IDs, active Compose project, mounts and pending tasks. Keep configuration and credentials private.

## Back up an existing database

An authorized operator can use the Python SQLite API in the runtime container. Confirm the actual path first. This example reads an existing database in read-only mode and writes a new private backup. Run it on the Docker host with available space in the mounted data directory. Repeat with the verified receipt database path if receipts use separate storage.

```bash
docker exec -i sarembok-runtime python3 - <<'PYTHON'
import os, sqlite3, tempfile
from pathlib import Path
from contextlib import closing

src = Path(os.environ.get("SAREMBOK_DB_PATH", "/data/sarembok_cloud.db")).resolve(strict=True)
fd, name = tempfile.mkstemp(prefix="verified-copy-", suffix=".sqlite", dir=src.parent)
os.close(fd)
try:
    with closing(sqlite3.connect(src.as_uri() + "?mode=ro", uri=True)) as db:
        with closing(sqlite3.connect(name)) as dest:
            db.backup(dest)
    with closing(sqlite3.connect(Path(name).as_uri() + "?mode=ro", uri=True)) as check:
        if check.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise RuntimeError("Backup integrity check failed")
    print("Verified database copy", name)
except BaseException:
    Path(name).unlink(missing_ok=True)
    raise
PYTHON
```

A local copy shares the host failure domain. Transfer verified copies to approved protected storage. Record checksums and the application version. Backups of separate databases can represent different times. Quiesce all relevant writers for a coordinated recovery point.

## Restore drill

1. Restore copies to a new, empty volume in an isolated environment. Keep the original database and its WAL and shared-memory files together and untouched.
2. Use the matching application image with outbound integrations and live workers disconnected. Run an integrity check and compare known task IDs, receipts and record counts with the recovery manifest.
3. Exercise reads and a disposable write, restart the isolated service, then verify persistence. Record elapsed time and any missing changes.
4. Before any production switch, stop writes, reconcile pending work and external effects, and preserve the old volume for rollback. Use the actual Compose volume mapping. Never copy a database over an active database or mix it with another snapshot's WAL.

A successful drill demonstrates recovery only for the tested backup and environment. Regional failover requires separate evidence.
