import pg from "pg";
const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("localhost")
    ? false
    : { rejectUnauthorized: false }
});

export async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS players (
      id BIGSERIAL PRIMARY KEY,
      nickname VARCHAR(24) NOT NULL UNIQUE,
      coins INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
      xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS clans (
      id BIGSERIAL PRIMARY KEY,
      name VARCHAR(32) NOT NULL UNIQUE,
      created_by BIGINT REFERENCES players(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS clan_members (
      clan_id BIGINT REFERENCES clans(id) ON DELETE CASCADE,
      player_id BIGINT REFERENCES players(id) ON DELETE CASCADE,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (clan_id, player_id)
    );
    CREATE TABLE IF NOT EXISTS levels (
      id BIGSERIAL PRIMARY KEY,
      player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      title VARCHAR(60) NOT NULL,
      data JSONB NOT NULL,
      published BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS scores (
      id BIGSERIAL PRIMARY KEY,
      player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      game_id VARCHAR(60) NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id BIGSERIAL PRIMARY KEY,
      room VARCHAR(40) NOT NULL,
      player_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
      nickname VARCHAR(24) NOT NULL,
      message VARCHAR(500) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}