import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET environment variable is not set");
  return secret;
}

export interface JwtPayload {
  sub: string;   // user id
  email: string;
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const auth = req.headers.authorization ?? "";
  if (!auth.startsWith("Bearer ")) {
    res.status(401).json({ detail: "Missing or invalid Authorization header" });
    return;
  }
  const token = auth.slice(7).trim();

  let secret: string;
  try {
    secret = jwtSecret();
  } catch {
    res.status(500).json({ detail: "Server auth is not configured" });
    return;
  }

  try {
    const payload = jwt.verify(token, secret) as JwtPayload;
    res.locals.userId = payload.sub;
    res.locals.userEmail = (payload.email ?? "").toLowerCase();
    res.locals.token = token;
    next();
  } catch {
    res.status(401).json({ detail: "Invalid or expired token" });
  }
}
