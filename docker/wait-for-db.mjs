#!/usr/bin/env node
/**
 * Minimal dependency-free TCP readiness probe for Postgres.
 *
 * Uses only Node built-ins so it works before `npm ci` artifacts exist and in
 * distroless-adjacent images. Waits for the host/port derived from
 * DATABASE_URL.
 *
 * Env:
 *   DATABASE_URL                    required, e.g. postgresql://u:p@postgres:5432/db
 *   DATABASE_WAIT_TIMEOUT_SECONDS    default 60
 *   WAIT_INTERVAL_MS                 default 1000
 *
 * Exit codes: 0 ready, 1 timeout, 2 configuration error.
 */
import net from "node:net";

const rawUrl = process.env.DATABASE_URL;
if (!rawUrl) {
  console.error("[wait-for-db] DATABASE_URL is not set");
  process.exit(2);
}

let target;
try {
  target = new URL(rawUrl);
} catch {
  console.error("[wait-for-db] DATABASE_URL is not a valid URL");
  process.exit(2);
}

const host = target.hostname || "localhost";
const port = Number(target.port || 5432);
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(`[wait-for-db] invalid port in DATABASE_URL: ${target.port}`);
  process.exit(2);
}

const timeoutMs = Number(process.env.DATABASE_WAIT_TIMEOUT_SECONDS || 60) * 1000;
const intervalMs = Number(process.env.WAIT_INTERVAL_MS || 1000);
const deadline = Date.now() + timeoutMs;

function probe() {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(2000, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

let attempts = 0;
for (;;) {
  attempts += 1;
  if (await probe()) {
    console.log(`[wait-for-db] ${host}:${port} is accepting connections (attempt ${attempts})`);
    process.exit(0);
  }
  if (Date.now() > deadline) {
    console.error(
      `[wait-for-db] timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${host}:${port}`,
    );
    process.exit(1);
  }
  console.log(`[wait-for-db] waiting for ${host}:${port} (attempt ${attempts})`);
  await new Promise((resolve) => setTimeout(resolve, intervalMs));
}
