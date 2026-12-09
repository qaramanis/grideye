// ADMIN_TOKEN check for Bull Board and the admin actions (CLAUDE.md §4).
// Accepts `Authorization: Bearer <token>`, or HTTP Basic auth with the token as the password
// (any user name), so that a browser can open Bull Board.
import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function tokenFromHeader(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, value] = header.split(" ", 2);
  if (!value) return null;
  if (scheme?.toLowerCase() === "bearer") return value;
  if (scheme?.toLowerCase() === "basic") {
    const decoded = Buffer.from(value, "base64").toString("utf8");
    const colon = decoded.indexOf(":");
    return colon >= 0 ? decoded.slice(colon + 1) : null;
  }
  return null;
}

export function requireAdmin(adminToken: string): RequestHandler {
  return (req, res, next) => {
    const token = tokenFromHeader(req.headers.authorization);
    if (token !== null && safeEqual(token, adminToken)) {
      next();
      return;
    }
    res.setHeader("WWW-Authenticate", 'Basic realm="grideye-worker"');
    res.status(401).json({ error: "unauthorized" });
  };
}
