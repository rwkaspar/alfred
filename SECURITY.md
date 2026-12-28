# Security

[Deutsch](SECURITY.de.md)

Found a vulnerability? Please report it privately: on GitHub under "Security" → "Report a vulnerability", or through the contact in the
[legal notice of NeoTactIQ](https://neotactiq.ai/de/impressum). Please leave out other people's real data.

Security updates are provided for the latest version. Alfred fetches them at night by himself if updates are turned on.

## What Alfred is built for

Alfred belongs in your home network, behind your router. For access when you're out, use a private network such as Tailscale. Don't expose him to
the internet.

- Access to Alfred's pages depends on a key. Whoever has it sees everything Alfred knows.
- The board is meant for the wall: whoever stands in front of it sees the tasks. Alfred leaves confidential things off it as far as the AI
  recognizes them.
- Credentials are stored in `~/.config/alfred/env`, readable only by you.
- Packages are signed. Alfred doesn't install an update whose signature is wrong.
