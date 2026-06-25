import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

const BASE = 'https://admin.mistral.ai';
// tRPC query "billing.vibeUsage" with empty input (json:null). The admin panel
// frontend calls it this way to render Vibe's monthly usage %.
const VIBE_USAGE_PATH =
    '/api/local-trpc/billing.vibeUsage' +
    '?input=%7B%22json%22%3Anull%2C%22meta%22%3A%7B%22values%22%3A%5B%22undefined%22%5D%2C%22v%22%3A1%7D%7D';
// User/organization data: returns has_vibe_pro, org_tier, active_code_plan.
const ME_PATH = '/api/users/v2/me';

const decoder = new TextDecoder();

export class MistralError extends Error {
    constructor(message, {status = 0, body = ''} = {}) {
        super(message);
        this.name = 'MistralError';
        this.status = status;
        this.body = body;
    }
}

export class MistralClient {
    constructor(settings) {
        this._settings = settings;
        this._session = new Soup.Session();
        this._session.timeout = 15;
    }

    _cookie() {
        return this._settings.get_string('session-cookie').trim();
    }

    _get(path, cancellable) {
        return new Promise((resolve, reject) => {
            const cookie = this._cookie();
            if (!cookie) {
                reject(new MistralError('No session cookie set; open preferences'));
                return;
            }
            const msg = Soup.Message.new('GET', `${BASE}${path}`);
            // Don't follow the 302 to login: this way an expired session is
            // detected as a redirect instead of returning the login page HTML.
            msg.set_flags(Soup.MessageFlags.NO_REDIRECT);
            const h = msg.get_request_headers();
            h.append('Cookie', cookie);
            h.append('Accept', '*/*');
            h.append('x-trpc-source', 'nextjs-react');

            this._session.send_and_read_async(
                msg, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
                    try {
                        const bytes = s.send_and_read_finish(res);
                        const status = msg.status_code;
                        const text = bytes ? decoder.decode(bytes.get_data()) : '';
                        if (status === 302 || status === 401 || status === 403) {
                            reject(new MistralError(
                                'Session expired or invalid. Update the cookie.',
                                {status, body: text}));
                            return;
                        }
                        if (status < 200 || status >= 300) {
                            reject(new MistralError(`HTTP ${status}`, {status, body: text}));
                            return;
                        }
                        resolve(text ? JSON.parse(text) : {});
                    } catch (e) {
                        reject(e);
                    }
                });
        });
    }

    // GET /api/local-trpc/billing.vibeUsage
    // -> { usage_percentage, quota_changed_this_month, payg_enabled, reset_at }
    async fetchUsage(cancellable = null) {
        const data = await this._get(VIBE_USAGE_PATH, cancellable);
        const json = data?.result?.data?.json;
        if (!json || typeof json.usage_percentage !== 'number')
            throw new MistralError('Unexpected response from usage API');
        return json;
    }

    // GET /api/users/v2/me -> { organization: { has_vibe_pro, org_tier,
    //                            active_code_plan, ... }, ... }
    async fetchMe(cancellable = null) {
        const data = await this._get(ME_PATH, cancellable);
        return data?.organization ?? {};
    }
}
