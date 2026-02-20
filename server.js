import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import dotenv from "dotenv";
import pg from "pg";

dotenv.config();

const { Pool } = pg;
const DATABASE_URL = process.env.DATABASE_URL;
const PORT = Number(process.env.PORT || 3000);

if (!DATABASE_URL) {
  console.error("Falta DATABASE_URL no .env (ligação Neon).");
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const app = express();
app.use(express.json({ limit: "2mb" }));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const packageJsonPath = path.join(__dirname, "package.json");

function getAppVersion() {
  try {
    const raw = fs.readFileSync(packageJsonPath, "utf-8");
    const parsed = JSON.parse(raw);
    return typeof parsed.version === "string" ? parsed.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function getDayKey(dateLike) {
  const date = new Date(dateLike);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getBreakMs(entry) {
  const breaks = Array.isArray(entry?.breaks) ? entry.breaks : [];
  return breaks.reduce((total, item) => {
    const startMs = new Date(item?.start).getTime();
    const endMs = item?.end ? new Date(item.end).getTime() : startMs;
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return total;
    return total + (endMs - startMs);
  }, 0);
}

function getEntryDurationMs(entry) {
  const startMs = new Date(entry?.checkIn).getTime();
  const endMs = entry?.checkOut ? new Date(entry.checkOut).getTime() : startMs;
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 0;
  return Math.max(0, (endMs - startMs) - getBreakMs(entry));
}

function formatHoursMinutes(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours}h ${String(rest).padStart(2, "0")}m`;
}

function buildDailyRows(entries, summaries) {
  const totalsByDay = {};
  const list = Array.isArray(entries) ? entries : [];
  list.forEach((entry) => {
    const dayKey = getDayKey(entry?.checkIn);
    if (!dayKey) return;
    totalsByDay[dayKey] = (totalsByDay[dayKey] || 0) + getEntryDurationMs(entry);
  });

  const summaryMap = summaries && typeof summaries === "object" ? summaries : {};
  const dayKeys = new Set([
    ...Object.keys(totalsByDay),
    ...Object.keys(summaryMap),
  ]);

  return [...dayKeys]
    .sort()
    .map((dayKey) => {
      const totalMs = totalsByDay[dayKey] || 0;
      const summaryText = typeof summaryMap[dayKey]?.text === "string"
        ? summaryMap[dayKey].text.trim()
        : "";
      return {
        dayKey,
        totalMs,
        totalLabel: formatHoursMinutes(totalMs),
        summaryText: summaryText || null,
      };
    });
}

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_state (
      id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      entries JSONB NOT NULL DEFAULT '[]'::jsonb,
      summaries JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    INSERT INTO app_state (id, entries, summaries)
    VALUES (1, '[]'::jsonb, '{}'::jsonb)
    ON CONFLICT (id) DO NOTHING;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_daily_log (
      day DATE PRIMARY KEY,
      total_ms BIGINT NOT NULL DEFAULT 0,
      total_label TEXT NOT NULL,
      summary_text TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

app.get("/api/state", async (_req, res) => {
  try {
    const result = await pool.query(
      "SELECT entries, summaries, updated_at FROM app_state WHERE id = 1"
    );

    if (!result.rows.length) {
      return res.json({ entries: [], summaries: {} });
    }

    const row = result.rows[0];
    return res.json({
      entries: Array.isArray(row.entries) ? row.entries : [],
      summaries: row.summaries && typeof row.summaries === "object" ? row.summaries : {},
      updatedAt: row.updated_at,
    });
  } catch (error) {
    console.error("GET /api/state erro:", error);
    return res.status(500).json({ error: "Erro a ler dados" });
  }
});

app.put("/api/state", async (req, res) => {
  const client = await pool.connect();
  try {
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const summaries = req.body?.summaries && typeof req.body.summaries === "object"
      ? req.body.summaries
      : {};

    await client.query("BEGIN");

    const result = await client.query(
      `
      INSERT INTO app_state (id, entries, summaries, updated_at)
      VALUES (1, $1::jsonb, $2::jsonb, NOW())
      ON CONFLICT (id)
      DO UPDATE SET
        entries = EXCLUDED.entries,
        summaries = EXCLUDED.summaries,
        updated_at = NOW()
      RETURNING updated_at;
      `,
      [JSON.stringify(entries), JSON.stringify(summaries)]
    );

    const dailyRows = buildDailyRows(entries, summaries);
    await client.query("DELETE FROM app_daily_log");
    for (const row of dailyRows) {
      await client.query(
        `
        INSERT INTO app_daily_log (day, total_ms, total_label, summary_text, updated_at)
        VALUES ($1::date, $2::bigint, $3::text, $4::text, NOW());
        `,
        [row.dayKey, row.totalMs, row.totalLabel, row.summaryText]
      );
    }

    await client.query("COMMIT");
    return res.json({ ok: true, updatedAt: result.rows[0]?.updated_at || null });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("PUT /api/state erro:", error);
    return res.status(500).json({ error: "Erro a guardar dados" });
  } finally {
    client.release();
  }
});

app.get("/api/version", (_req, res) => {
  res.json({ version: getAppVersion() });
});

app.use(express.static(__dirname));

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

async function main() {
  await initDatabase();
  app.listen(PORT, () => {
    console.log(`Ponto Feliz em http://localhost:${PORT}`);
  });
}

main().catch((error) => {
  console.error("Erro ao iniciar servidor:", error);
  process.exit(1);
});
