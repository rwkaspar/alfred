# Alfred: Guide

[Deutsch](ANLEITUNG.md)

Alfred reads along with what reaches you (mail, calendar, tasks, documents), sorts it and tells you in the morning what matters today: three
things at a time, and when one is done, the next one moves up. He runs in your home. Alfred helps you stay organized. He is not a therapy and
not a medical device.

## What you need

- **A machine that is always on**, running Linux (Debian or Ubuntu): a mini PC, a small server or a VM. 4 GB of memory, 15 GB of disk space.
- **An AI.** We recommend one in your home, on a machine with [Ollama](https://ollama.com/download). It can be the same one. The recommended model (gemma4:26b, 17 GB) needs
  about 24 GB of free memory, ideally on a graphics card or a machine with unified memory. Smaller models make noticeably more mistakes.
  If you don't have a machine for that, you can connect an AI service with an API key instead. Alfred then sends it what he reads, so decide
  consciously: [what that means](https://github.com/rwkaspar/alfred#an-ai-service-instead).

## Installation

```bash
curl -fsSL https://github.com/rwkaspar/alfred/releases/latest/download/installieren.sh | bash
```

This takes about five minutes. Hearing and speaking are downloaded in the background afterwards. At the end you see an address with a key. Open it
in your browser, or on your phone in the same Wi-Fi. The browser remembers the key. To see the address again: `~/alfred/scripts/alfred adresse`

## Setting him up

The page guides you. The order doesn't matter, and everything except the AI is optional. At the top you choose language and time zone.

1. **The AI:** the address of the machine running Ollama. If it is the same one, leave the field empty. If the model is missing, Alfred downloads it.
   Or choose an AI service and enter its key.
2. **Messages:** Telegram, or the app on your phone (next section).
3. **Mail and calendar:** Gmail, Outlook, iCloud, Yahoo, Nextcloud and others. Alfred reads and prepares replies as drafts. For tasks and calendars at
   Google you create your own free project once, and the page shows every step. For Outlook.com and Microsoft 365 you
   sign in with a code in the browser. For now you register your own app with Microsoft first, and the page shows every step for that, too.

After that, Alfred catches up for a few minutes to a few hours. The first message arrives the next morning.

## On your phone

Alfred can be installed as an app: write, talk, get notifications. This needs a secure connection to your home, most easily with
[Tailscale](https://tailscale.com/download) (free for personal use). Sign in on Alfred's machine and on your phone, then run:

```bash
~/alfred/scripts/alfred app
```

Open the address it prints on your phone, tap "Install" and allow notifications.

## What Alfred does by himself

- **Backup:** every night to `~/backups/alfred`, the last seven are kept. With `SICHERUNG_ZIEL=machine:/folder` in `~/.config/alfred/env` a copy
  goes to a second machine. If the backup fails, he tells you.
- **Updates:** every night after the backup. If the new version doesn't run, Alfred goes back to the old one. To turn updates off, set
  `ALFRED_UPDATES=aus` in `~/.config/alfred/env`. To update by hand: `~/alfred/scripts/aktualisieren`

## What leaves your home

Only the AI in your home reads your mail, appointments and documents, unless you chose an AI service: then the service gets them. What else goes out are search terms, your town for the weather, the radio station
and, for travel times, the address of an appointment. `ALFRED_INTERNET=aus` turns all of this off. The full list is in the
[overview on GitHub](https://github.com/rwkaspar/alfred#what-leaves-your-home).

Alfred never pays and deletes nothing in your mailboxes, calendars and documents. In Google Tasks he only tidies up his own list "Alfred".

## Letting Alfred send

Out of the box Alfred only prepares replies as drafts. So far he can only send with Gmail, through the Google sign-in. Add these three lines to
`~/.config/alfred/env`:

```
GOOGLE_MAIL=lesen
GOOGLE_ENTWUERFE=an
GOOGLE_SENDEN=an
```

Then sign in to Google once more during setup, the page tells you so. From then on he replies on his own only to people you have written to before,
at most five times a day, and tells you. For strangers, money and commitments he asks first.

## If something is stuck

| What | How |
|---|---|
| Is Alfred running? | `~/alfred/scripts/dc ps` |
| What is he doing right now? | `~/alfred/scripts/dc logs --tail 50 worker` |
| Restart | `~/alfred/scripts/dc restart worker` |
| Restore a backup | `~/alfred/scripts/sichern zurueck <file>` shows the steps |

## Removing him

```bash
~/alfred/scripts/alfred sichern aus      # stops the nightly backup and updates
~/alfred/scripts/dc down -v              # stops Alfred and deletes his database
rm -r ~/alfred ~/.config/alfred          # program and credentials
```

Your backups stay in `~/backups/alfred` until you delete them.
