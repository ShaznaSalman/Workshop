# Workshop

Your ideas and projects in one place: concept, uses, progress and gaps.

**Open it:** double-click `Open Workshop.cmd`. It needs Node, which is already installed on this PC.

## Your data
- Everything is in `data\workshop.json`.
- A copy is kept in `data\backups` for each day you make changes (the last 60).
- To restore one, stop Workshop, then copy a backup over `data\workshop.json`.
- Workshop only answers on this PC. It sends nothing to the internet.

## Folder checks
Workshop reads each project's folder to show when you last worked on it, whether it's on GitHub, and whether private settings files (such as `.env`) were saved in git. It looks at file names and dates and never changes your projects.

The places it searches for new projects are listed under `roots` in `data\workshop.json`. Stop Workshop before editing that file.

## Stop it
Workshop keeps running quietly after you close the window. To stop it, end the `node` process that uses port 4747:

```powershell
Stop-Process -Id (Get-NetTCPConnection -LocalPort 4747 -State Listen).OwningProcess
```

## Files
| File | What it does |
|---|---|
| `server.js` | Saves your data and serves the app |
| `scan.js` | Checks project folders |
| `launch.js` | Starts the server and opens the window |
| `seed.js` | The starting list of projects, used only once |
| `public\` | The app's screens |
