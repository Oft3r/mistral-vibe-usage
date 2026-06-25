import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import {ExtensionPreferences, gettext as _}
    from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class MistralVibePrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        window.add(page);

        const auth = new Adw.PreferencesGroup({
            title: _('Authentication'),
            description: _(
                'Vibe usage can only be read with the browser session ' +
                '(not with an API key). Paste your admin.mistral.ai session cookie.\n\n' +
                'How to get it:\n' +
                '1. Log in to https://admin.mistral.ai\n' +
                '2. DevTools (F12) → Application → Cookies → admin.mistral.ai\n' +
                '3. Copy the cookie whose name starts with "ory_session_"\n' +
                '4. Paste it here as  ory_session_xxx=VALUE\n\n' +
                'The cookie expires after a while; when the panel shows ' +
                '"Session expired", paste it again.'),
        });
        page.add(auth);

        const cookieRow = new Adw.PasswordEntryRow({title: _('Session cookie')});
        settings.bind('session-cookie', cookieRow, 'text',
            Gio.SettingsBindFlags.DEFAULT);
        auth.add(cookieRow);

        const cfg = new Adw.PreferencesGroup({title: _('Display')});
        page.add(cfg);

        const pollRow = new Adw.SpinRow({
            title: _('Refresh interval (seconds)'),
            adjustment: new Gtk.Adjustment({lower: 30, upper: 3600, step_increment: 30}),
        });
        settings.bind('poll-seconds', pollRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        cfg.add(pollRow);
    }
}
