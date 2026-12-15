import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Cairo from 'cairo';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {MistralClient, MistralError} from './lib/mistralClient.js';

const TRACK_WIDTH = 300;
const RING_SIZE = 18;
const RING_WIDTH = 3;
const PANEL_BAR_WIDTH = 34;

function severity(util) {
    if (util >= 90) return 'cu-crit';
    if (util >= 75) return 'cu-warn';
    return 'cu-ok';
}
function severityRgb(util) {
    if (util >= 90) return [0.88, 0.11, 0.14];
    if (util >= 75) return [1.0, 0.47, 0.0];
    return [0.2, 0.82, 0.48];
}
function colorRgb(c) {
    const scale = Math.max(c.red, c.green, c.blue) > 1 ? 255 : 1;
    return [c.red / scale, c.green / scale, c.blue / scale];
}

// Fallback: first day of the next month in UTC. Only used if the API does not
// return reset_at (it normally does).
function nextResetDate() {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0));
}

// Derives the Vibe plan from the organization object of /api/users/v2/me.
// org_tier 'E' = Enterprise; CodePlan ENTERPRISE likewise; has_vibe_pro = Pro.
function planLabel(org) {
    if (!org) return '';
    if (org.org_tier === 'E' || org.active_code_plan === 'ENTERPRISE')
        return 'Enterprise';
    if (org.has_vibe_pro) return 'Pro';
    return 'Free';
}
function compactReset(target) {
    const diff = target.getTime() - Date.now();
    if (diff <= 0) return 'now';
    const s = Math.floor(diff / 1000);
    const days = Math.floor(s / 86400);
    const hrs = Math.floor((s % 86400) / 3600);
    if (days > 0) return `${days}d${hrs}h`;
    const mins = Math.floor((s % 3600) / 60);
    return `${hrs}h${mins}m`;
}
function relativeReset(target) {
    const diff = target.getTime() - Date.now();
    if (diff <= 0) return 'resetting…';
    const mins = Math.round(diff / 60000);
    if (mins < 60) return `resets in ${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `resets in ${hrs}h ${mins % 60}m`;
    const days = Math.floor(hrs / 24);
    return `resets in ${days}d ${hrs % 24}h`;
}

const Ring = GObject.registerClass(
class Ring extends St.DrawingArea {
    _init() {
        super._init({style_class: 'cu-ring', width: RING_SIZE, height: RING_SIZE,
            y_align: Clutter.ActorAlign.CENTER});
        this._util = null;
    }
    setValue(util) { this._util = Math.max(0, Math.min(100, util)); this.queue_repaint(); }
    setUnknown() { this._util = null; this.queue_repaint(); }
    vfunc_repaint() {
        const cr = this.get_context();
        const [w, h] = this.get_surface_size();
        const cx = w / 2, cy = h / 2;
        const radius = Math.min(w, h) / 2 - RING_WIDTH / 2;
        const start = -Math.PI / 2;
        cr.setLineWidth(RING_WIDTH);
        cr.setLineCap(Cairo.LineCap.ROUND);
        const [fr, fg, fb] = colorRgb(this.get_theme_node().get_foreground_color());
        cr.setSourceRGBA(fr, fg, fb, 0.22);
        cr.arc(cx, cy, radius, 0, 2 * Math.PI);
        cr.stroke();
        if (this._util !== null && this._util > 0) {
            const [r, g, b] = severityRgb(this._util);
            cr.setSourceRGBA(r, g, b, 1);
            cr.arc(cx, cy, radius, start, start + (this._util / 100) * 2 * Math.PI);
            cr.stroke();
        }
        cr.$dispose();
    }
});

// Animated cat: the GIF frames are pre-extracted to icons/cat/frameN.png.
// St does not animate GIFs on its own, so we load each frame as a Cairo
// surface and paint them on a timer (same approach as the Ring).
const CAT_FRAMES = 8;
const CAT_DELAY = 250; // ms per frame
const CatAnimation = GObject.registerClass(
class CatAnimation extends St.DrawingArea {
    _init(dir, width, height) {
        super._init({
            style_class: 'cu-cat',
            width, height,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._frames = [];
        this._idx = 0;
        this._timer = 0;
        for (let i = 0; i < CAT_FRAMES; i++) {
            try {
                this._frames.push(
                    Cairo.ImageSurface.createFromPNG(`${dir}/frame${i}.png`));
            } catch (e) {
                logError(e, `CatAnimation: could not load frame${i}.png`);
            }
        }
        this.connect('destroy', () => this._stop());
        if (this._frames.length > 1) {
            this._timer = GLib.timeout_add(GLib.PRIORITY_LOW, CAT_DELAY, () => {
                this._idx = (this._idx + 1) % this._frames.length;
                this.queue_repaint();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _stop() {
        if (this._timer) { GLib.source_remove(this._timer); this._timer = 0; }
    }

    vfunc_repaint() {
        const surf = this._frames[this._idx];
        if (!surf) return;
        const cr = this.get_context();
        const [w, h] = this.get_surface_size();
        const iw = surf.getWidth(), ih = surf.getHeight();
        const scale = Math.min(w / iw, h / ih);
        cr.translate((w - iw * scale) / 2, (h - ih * scale) / 2);
        cr.scale(scale, scale);
        cr.setSourceSurface(surf, 0, 0);
        cr.getSource().setFilter(Cairo.Filter.GOOD);
        cr.paint();
        cr.$dispose();
    }
});

const MistralVibeIndicator = GObject.registerClass(
class MistralVibeIndicator extends PanelMenu.Button {
    _init(path, settings, openPreferences) {
        super._init(0.5, 'Mistral Vibe Usage Monitor');
        this._path = path;
        this._settings = settings;
        this._openPreferences = openPreferences;
        this._client = new MistralClient(settings);
        this._busy = false;
        this._cancellable = new Gio.Cancellable();

        const box = new St.BoxLayout({style_class: 'cu-panel'});
        this._panelIcon = new St.Icon({
            gicon: Gio.icon_new_for_string(`${path}/icons/vibe.png`),
            style_class: 'cu-panel-icon', y_align: Clutter.ActorAlign.CENTER});
        this._ring = new Ring();
        this._panelPct = new St.Label({text: '…', style_class: 'cu-panel-pct',
            y_align: Clutter.ActorAlign.CENTER});
        this._panelPlan = new St.Label({text: '', style_class: 'cu-panel-plan',
            y_align: Clutter.ActorAlign.CENTER});
        box.add_child(this._panelIcon);
        box.add_child(this._ring);
        box.add_child(this._panelPct);
        box.add_child(this._panelPlan);
        this.add_child(box);

        this._buildMenu();

        this.menu.connectObject('open-state-changed', (_m, open) => {
            if (open) this._refresh(true);
        }, this);
        this._settings.connectObject(
            'changed::poll-seconds', () => this._startTimer(),
            'changed::session-cookie', () => this._refresh(true),
            this);

        this._refresh(true);
        this._startTimer();
    }

    _startTimer() {
        if (this._timer) { GLib.source_remove(this._timer); this._timer = null; }
        const seconds = this._settings.get_int('poll-seconds');
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._refresh(false);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _buildMenu() {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const root = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'cu-popup'});
        item.add_child(root);
        this.menu.addMenuItem(item);

        const header = new St.BoxLayout({style_class: 'cu-header'});
        this._cat = new CatAnimation(`${this._path}/icons/cat`, 83, 40);
        header.add_child(this._cat);
        const who = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        this._title = new St.Label({text: 'Mistral Vibe', style_class: 'cu-title'});
        this._subtitle = new St.Label({text: 'monthly usage', style_class: 'cu-subtitle'});
        who.add_child(this._title);
        who.add_child(this._subtitle);
        header.add_child(who);
        root.add_child(header);

        // monthly usage meter
        const row = new St.BoxLayout({style_class: 'cu-meter-row'});
        this._meterName = new St.Label({text: 'Monthly usage', x_expand: true,
            style_class: 'cu-meter-name'});
        this._meterPct = new St.Label({text: '—', style_class: 'cu-meter-pct'});
        row.add_child(this._meterName);
        row.add_child(this._meterPct);
        root.add_child(row);

        this._track = new St.BoxLayout({style_class: 'cu-track'});
        this._fill = new St.Widget({style_class: 'cu-fill cu-ok'});
        this._track.add_child(this._fill);
        root.add_child(this._track);

        this._caption = new St.Label({text: '', style_class: 'cu-caption'});
        root.add_child(this._caption);

        this._error = new St.Label({text: '', style_class: 'cu-error'});
        this._error.visible = false;
        root.add_child(this._error);

        const footer = new St.BoxLayout({style_class: 'cu-footer'});
        this._updated = new St.Label({text: 'Loading…', style_class: 'cu-updated', x_expand: true});
        const settingsBtn = new St.Button({label: '⚙ Settings', style_class: 'cu-refresh'});
        settingsBtn.connect('clicked', () => { this.menu.close(); this._openPreferences?.(); });
        const refreshBtn = new St.Button({label: '↻ Refresh', style_class: 'cu-refresh'});
        refreshBtn.connect('clicked', () => this._refresh(true));
        footer.add_child(this._updated);
        footer.add_child(settingsBtn);
        footer.add_child(refreshBtn);
        root.add_child(footer);
    }

    _refresh(force) {
        if (this._busy) return;
        this._busy = true;
        const cancellable = this._cancellable;
        // Usage is required; the plan is optional (failing it does not break things).
        Promise.allSettled([
            this._client.fetchUsage(cancellable),
            this._client.fetchMe(cancellable),
        ]).then(([usageRes, meRes]) => {
            if (cancellable.is_cancelled()) return;
            if (usageRes.status === 'rejected') {
                this._renderError(usageRes.reason);
                return;
            }
            const org = meRes.status === 'fulfilled' ? meRes.value : null;
            this._render(usageRes.value, org);
        }).finally(() => { this._busy = false; });
    }

    _render(usage, org) {
        this._error.visible = false;

        // The API already returns Vibe's monthly usage % directly.
        const util = Number(usage.usage_percentage) || 0;
        const reset = usage.reset_at ? new Date(usage.reset_at) : nextResetDate();
        const plan = planLabel(org);

        this._meterPct.text = `${util.toFixed(2)}%`;
        this._fill.set_width(Math.round(Math.max(0, Math.min(100, util)) / 100 * TRACK_WIDTH));
        this._fill.style_class = `cu-fill ${severity(util)}`;
        this._caption.text = relativeReset(reset);
        this._subtitle.text = plan ? `${plan} plan` : 'monthly usage';

        this._panelPct.text = `${Math.round(util)}%`;
        this._panelPct.style_class = `cu-panel-pct ${severity(util)}`;
        this._panelPlan.text = plan;
        this._ring.setValue(util);

        const now = GLib.DateTime.new_now_local();
        this._updated.text = `Updated ${now.format('%H:%M:%S')}`;
    }

    _renderError(e) {
        if (e instanceof GLib.Error &&
            e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) return;
        this._panelPct.text = '!';
        this._panelPct.style_class = 'cu-panel-pct cu-warn';
        this._ring.setUnknown();
        this._panelPlan.text = '';
        let msg;
        if (e instanceof MistralError &&
            (e.status === 302 || e.status === 401 || e.status === 403))
            msg = 'Session expired. Update the cookie in preferences.';
        else if (e instanceof MistralError && e.status === 429)
            msg = 'Rate limited; retrying.';
        else
            msg = e.message || 'Could not reach Mistral';
        this._error.text = msg;
        this._error.visible = true;
        this._updated.text = 'Update failed';
    }

    destroy() {
        this._cancellable?.cancel();
        this._cancellable = null;
        if (this._timer) { GLib.source_remove(this._timer); this._timer = null; }
        this.menu.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._settings = null;
        this._client = null;
        super.destroy();
    }
});

export default class MistralVibeExtension extends Extension {
    enable() {
        this._indicator = new MistralVibeIndicator(
            this.path, this.getSettings(), () => this.openPreferences());
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }
    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
