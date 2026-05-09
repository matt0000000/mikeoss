import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import { getDb } from "../lib/db";
import { jwtSecret } from "../middleware/auth";

export const authRouter = Router();

const SALT_ROUNDS = 12;
const TOKEN_EXPIRY = "30d";

function makeToken(userId: string, email: string): string {
  return jwt.sign({ sub: userId, email }, jwtSecret(), { expiresIn: TOKEN_EXPIRY });
}

function ensureUserProfile(userId: string): void {
  const db = getDb();
  const existing = db.prepare(`SELECT id FROM user_profiles WHERE user_id = ?`).get(userId);
  if (!existing) {
    const resetDate = new Date();
    resetDate.setDate(resetDate.getDate() + 30);
    db.prepare(
      `INSERT OR IGNORE INTO user_profiles (id, user_id, credits_reset_date) VALUES (?, ?, ?)`,
    ).run(crypto.randomUUID(), userId, resetDate.toISOString());
  }
}

// POST /auth/register
authRouter.post("/register", async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };

  if (!email?.trim() || !password) {
    return void res.status(400).json({ detail: "email and password are required" });
  }
  if (password.length < 6) {
    return void res.status(400).json({ detail: "password must be at least 6 characters" });
  }

  const db = getDb();
  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email.toLowerCase().trim());
  if (existing) {
    return void res.status(409).json({ detail: "Email already registered" });
  }

  try {
    const hashed = await bcrypt.hash(password, SALT_ROUNDS);
    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, email, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    ).run(userId, email.toLowerCase().trim(), hashed, now, now);

    ensureUserProfile(userId);

    const token = makeToken(userId, email.toLowerCase().trim());
    res.status(201).json({ token, user: { id: userId, email: email.toLowerCase().trim() } });
  } catch (err) {
    console.error("[auth/register]", err);
    res.status(500).json({ detail: "Registration failed" });
  }
});

// POST /auth/login
authRouter.post("/login", async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };

  if (!email?.trim() || !password) {
    return void res.status(400).json({ detail: "email and password are required" });
  }

  const db = getDb();
  const user = db.prepare(`SELECT id, email, password FROM users WHERE email = ?`).get(
    email.toLowerCase().trim(),
  ) as { id: string; email: string; password: string } | undefined;

  if (!user) {
    return void res.status(401).json({ detail: "Invalid email or password" });
  }

  try {
    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return void res.status(401).json({ detail: "Invalid email or password" });
    }

    ensureUserProfile(user.id);

    const token = makeToken(user.id, user.email);
    res.json({ token, user: { id: user.id, email: user.email } });
  } catch (err) {
    console.error("[auth/login]", err);
    res.status(500).json({ detail: "Login failed" });
  }
});
