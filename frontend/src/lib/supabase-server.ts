/**
 * Server-side auth helpers — replaces the Supabase server client.
 * JWT verification is done locally using jose.
 */
import { jwtVerify } from "jose";

export async function getUserIdFromRequest(req: Request): Promise<string> {
    const auth = req.headers.get("authorization") ?? "";
    if (!auth.startsWith("Bearer ")) {
        throw new Response("Missing or invalid Authorization header", { status: 401 });
    }
    const token = auth.slice(7).trim();

    const secret = process.env.JWT_SECRET;
    if (!secret) {
        throw new Response("Server auth is not configured", { status: 500 });
    }

    try {
        const { payload } = await jwtVerify(token, new TextEncoder().encode(secret));
        const id = payload.sub as string | undefined;
        if (!id) throw new Error("No sub in token");
        return id;
    } catch {
        throw new Response("Invalid or expired token", { status: 401 });
    }
}
