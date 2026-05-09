/**
 * Local auth token manager — replaces the Supabase client.
 *
 * Tokens are stored in localStorage under the key "mike_auth_token".
 * The shape mirrors the Supabase session/user API so minimal changes are
 * needed elsewhere.
 */

const TOKEN_KEY = "mike_auth_token";
const USER_KEY = "mike_auth_user";

export type LocalUser = { id: string; email: string };
export type LocalSession = { access_token: string; user: LocalUser };

function getToken(): string | null {
    if (typeof window === "undefined") return null;
    return localStorage.getItem(TOKEN_KEY);
}

function getUser(): LocalUser | null {
    if (typeof window === "undefined") return null;
    try {
        const raw = localStorage.getItem(USER_KEY);
        return raw ? (JSON.parse(raw) as LocalUser) : null;
    } catch {
        return null;
    }
}

function saveSession(token: string, user: LocalUser): void {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
}

function clearSession(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
}

// Auth-state change listeners
type AuthListener = (session: LocalSession | null) => void;
const listeners: Set<AuthListener> = new Set();

function notifyListeners(session: LocalSession | null): void {
    for (const l of listeners) l(session);
}

const API_BASE =
    process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3001";

// Thin shim that mirrors the parts of the Supabase client used by the app
export const supabase = {
    auth: {
        async getSession(): Promise<{ data: { session: LocalSession | null } }> {
            const token = getToken();
            const user = getUser();
            if (!token || !user) return { data: { session: null } };
            return { data: { session: { access_token: token, user } } };
        },

        onAuthStateChange(
            callback: (_event: string, session: LocalSession | null) => void,
        ): { data: { subscription: { unsubscribe(): void } } } {
            const listener: AuthListener = (session) =>
                callback(session ? "SIGNED_IN" : "SIGNED_OUT", session);
            listeners.add(listener);
            return {
                data: {
                    subscription: {
                        unsubscribe() {
                            listeners.delete(listener);
                        },
                    },
                },
            };
        },

        async signInWithPassword({
            email,
            password,
        }: {
            email: string;
            password: string;
        }): Promise<{ data: { session: LocalSession | null }; error: { message: string } | null }> {
            try {
                const resp = await fetch(`${API_BASE}/auth/login`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ email, password }),
                });
                if (!resp.ok) {
                    const body = await resp.json().catch(() => ({ detail: "Login failed" }));
                    return { data: { session: null }, error: { message: body.detail ?? "Login failed" } };
                }
                const body = (await resp.json()) as { token: string; user: LocalUser };
                saveSession(body.token, body.user);
                const session: LocalSession = { access_token: body.token, user: body.user };
                notifyListeners(session);
                return { data: { session }, error: null };
            } catch (err) {
                return {
                    data: { session: null },
                    error: { message: err instanceof Error ? err.message : "Login failed" },
                };
            }
        },

        async signUp({
            email,
            password,
        }: {
            email: string;
            password: string;
        }): Promise<{ data: { session: LocalSession | null }; error: { message: string } | null }> {
            try {
                const resp = await fetch(`${API_BASE}/auth/register`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ email, password }),
                });
                if (!resp.ok) {
                    const body = await resp.json().catch(() => ({ detail: "Registration failed" }));
                    return { data: { session: null }, error: { message: body.detail ?? "Registration failed" } };
                }
                const body = (await resp.json()) as { token: string; user: LocalUser };
                saveSession(body.token, body.user);
                const session: LocalSession = { access_token: body.token, user: body.user };
                notifyListeners(session);
                return { data: { session }, error: null };
            } catch (err) {
                return {
                    data: { session: null },
                    error: { message: err instanceof Error ? err.message : "Registration failed" },
                };
            }
        },

        async signOut(): Promise<void> {
            clearSession();
            notifyListeners(null);
        },
    },
};
