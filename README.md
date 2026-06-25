# Mistral Vibe Usage Monitor

[![GNOME Shell](https://img.shields.io/badge/GNOME%20Shell-46–50-blue?logo=gnome)](https://gnome.org)
[![Version](https://img.shields.io/badge/Version-0.2.0-informational)](#)
[![License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

A GNOME Shell extension that shows your monthly **Mistral Vibe** usage in the top
bar, in real time. It reads the data directly from the
[admin.mistral.ai](https://admin.mistral.ai) panel using your browser session
cookie (no API key required).

## Features

- **Top-bar indicator**: progress ring + numeric percentage + plan type.
- **Detailed popup**: monthly usage meter, time until the counter resets, last
  update time, and refresh/settings buttons.
- **Color coding**: 🟢 normal (< 75%), 🟠 warning (75–90%), 🔴 critical (> 90%).
- **Configurable**: refresh interval (30 s – 1 h) and session cookie, set from the preferences.

## Requirements

- GNOME Shell **46, 47, 48, 49 or 50** (Linux with GNOME).
- The libraries it uses (`GObject`, `St`, `Clutter`, `GLib`, `Gio`, `Cairo`,
  `Soup 3.0`, `Adw`, `Gtk 4.0`) already ship with GNOME.

## Installation

1. **Copy the extension** to the extensions directory:

   ```bash
   DEST=~/.local/share/gnome-shell/extensions/mistral-vibe-usage@local
   mkdir -p "$DEST"
   cp -r ./* "$DEST"/        # run from the project folder
   ```

2. **Compile the GSettings schema** (required: without this the preferences
   won't open and the cookie won't be saved):

   ```bash
   glib-compile-schemas ~/.local/share/gnome-shell/extensions/mistral-vibe-usage@local/schemas/
   ```

3. **Reload GNOME Shell**:
   - X11: press `Alt + F2`, type `r` and hit `Enter`.
   - Wayland: log out and back in.

4. **Enable the extension** in the **Extensions** app (`gnome-extensions-app`) or with:

   ```bash
   gnome-extensions enable mistral-vibe-usage@local
   ```

## Configuration

### 1. Get the session cookie

The extension authenticates with your admin.mistral.ai session cookie (the same
one the browser uses while you are logged in).

1. Log in to [https://admin.mistral.ai](https://admin.mistral.ai).
2. Open DevTools (`F12`) → **Application** tab (Firefox: **Storage**).
3. Go to **Cookies → https://admin.mistral.ai**.
4. Find the cookie whose name starts with `ory_session_`.
5. Copy the full `name=value` pair, for example:

   ```
   ory_session_abc123xyz=eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIiwia2lkIjoi...
   ```

### 2. Paste it into the extension

Open the preferences (the **⚙ Settings** button in the popup, or from the
Extensions app), paste the value into **Session cookie** and, if you want, adjust
the **Refresh interval** (minimum 30 s, maximum 3600 s; 300 s recommended).

## Usage

| Action | Result |
|--------|--------|
| Click the icon | Opens the detail popup |
| **↻ Refresh** | Manually refreshes the data |
| **⚙ Settings** | Opens the preferences |

The indicator shows the usage percentage, a visual ring (0–100%) and the plan.
Examples: `25% Free`, `87% Pro` (close to the limit), `!` (session or connection error).

## Troubleshooting

**"Session expired. Update the cookie in preferences"** — the cookie expired
(usually lasts hours or days). Get a new one following the steps above and paste it.

**"Rate limited; retrying"** — too many requests. The extension retries on its
own; if it persists, raise the interval (e.g. 600 s).

**"Could not reach Mistral"** — check your connection, that the cookie was copied
correctly, and that the Mistral panel is up. Try **↻ Refresh**.

**The indicator doesn't show up** — make sure it's enabled, reload GNOME Shell
and check the logs:

```bash
journalctl -f -o cat | grep -i gnome-shell
```

If the preferences won't open, it's almost always the missing
`glib-compile-schemas` step (see Installation).

## Project structure

```
mistral-vibe-usage@local/
├── extension.js          # Indicator, popup, ring and animation
├── prefs.js              # Preferences (Adw / GSettings)
├── metadata.json         # Metadata and compatibility
├── stylesheet.css        # Styles
├── schemas/              # GSettings schema (compile after installing)
│   ├── org.gnome.shell.extensions.mistral-vibe-usage.gschema.xml
│   └── gschemas.compiled
├── lib/
│   └── mistralClient.js  # HTTP client (Soup) for the Mistral API
└── icons/
    ├── vibe.png          # Main icon
    ├── cat_idle.gif      # Animation source
    └── cat/              # Frames extracted from the GIF (frame0–7.png)
```

The cat animation is drawn from the 8 PNGs in `icons/cat/` (St doesn't animate
GIFs directly); `cat_idle.gif` is kept only as the source.

### Mistral API

- `GET /api/local-trpc/billing.vibeUsage` → `usage_percentage`, `reset_at`, etc.
  (header `x-trpc-source: nextjs-react`).
- `GET /api/users/v2/me` → organization/plan data (`has_vibe_pro`, `org_tier`…).

## License

MIT — see the [LICENSE](LICENSE) file.
