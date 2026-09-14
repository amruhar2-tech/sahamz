# Scheduled jobs

Installed by `DEPLOY-005`:

```bash
sudo cp /opt/sahamz/docker/systemd/*.service /opt/sahamz/docker/systemd/*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sahamz-daily.timer sahamz-reconcile.timer
systemctl list-timers 'sahamz-*'
```

## There is no backtest timer, and that is deliberate

`ARCHITECTURE.md §3` lists a weekly backtest. It is not installed, because
`npm run backtest -- --store` **is not repeatable at the same versions**: `predictions` is
append-only, the app role has no `UPDATE` and no `DELETE`, and the unique key excludes the
run id — so a second run at `model-v1` / `features-v1` fails on its first insert
(`HANDOFF.md`, `METHODOLOGY.md §12`). A weekly timer would therefore fail every week and
teach whoever reads the logs to ignore them.

A backtest is run **when the model or the feature version changes**, by hand, once, and the
new version is what makes it a different run. Superseding is a version bump, never a delete.

## Reading a run

```bash
systemctl status sahamz-daily.service
journalctl -u sahamz-daily.service -n 200 --no-pager
```
