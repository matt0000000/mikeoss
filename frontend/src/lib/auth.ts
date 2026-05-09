import { NextRequest } from "next/server";
import { jwtVerify } from "jose";

/**
 * Extract and validate the local JWT from the Authorization header.
 * Returns user info if valid, null if invalid or missing.
 */
export async function getUserFromRequest(request: NextRequest): Promise<{
    email: string;
    id: string;
} | null> {
    try {
        const authHeader = request.headers.get("Authorization");
        if (!authHeader?.startsWith("Bearer ")) return null;

        const token = authHeader.substring(7);
        if (!token) return null;

        const secret = process.env.JWT_SECRET;
        if (!secret) {
            console.warn("[Auth] JWT_SECRET is not configured");
            return null;
        }

        const { payload } = await jwtVerify(
            token,
            new TextEncoder().encode(secret),
        );

        const id = payload.sub as string | undefined;
        const email = payload.email as string | undefined;

        if (!id || !email) return null;
        return { id, email };
    } catch (error) {
        console.warn("[Auth] Invalid or expired token:", error);
        return null;
    }
}
