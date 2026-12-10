import express from "express";
import http from "node:http";
import cors from "cors";
import { Server as SocketServer } from "socket.io";
import { pool, initDb } from "./db.js";

const app = express();
const server = http.createServer(app);
const io = new SocketServer(server, {
  cors: { origin: process.env.CLIENT_ORIGIN?.split(",") || "*", methods: ["GET", "POST"] }
});
app.use(cors({ origin: process.env.CLIENT_ORIGIN?.split(",") || "*" }));
app.use(express.json({ limit: "256kb" }));
app.use(express.static("public"));

const cleanNick = v => String(v ?? "").trim().replace(/[<>]/g, "").slice(0, 24);
const cleanText = v => String(v ?? "").trim().replace(/[<>]/g, "").slice(0, 500);

app.get("/health", (_req, res) => res.json({ ok: true, service: "GAMEVERSE", time: new Date().toISOString() }));

// Temporary guest accounts for development. Replace with verified MAX Mini App auth before public launch.
app.post("/api/players/guest", async (req, res) => {
  try {
    const nickname = cleanNick(req.body.nickname);
    if (nickname.length < 2) return res.status(400).json({ error: "Ник должен содержать минимум 2 символа." });
    const result = await pool.query(
      `INSERT INTO players(nickname) VALUES($1)
       ON CONFLICT(nickname) DO UPDATE SET nickname=EXCLUDED.nickname
       RETURNING id,nickname,coins,xp`, [nickname]
    );
    res.json({ player: result.rows[0], auth: "guest-dev-only" });
  } catch (e) { console.error(e); res.status(500).json({ error: "Ошибка сервера." }); }
});

app.get("/api/players/:id", async (req, res) => {
  try {
    const r = await pool.query("SELECT id,nickname,coins,xp,created_at FROM players WHERE id=$1", [req.params.id]);
    if (!r.rowCount) return res.status(404).json({ error: "Игрок не найден." });
    res.json({ player: r.rows[0] });
  } catch { res.status(400).json({ error: "Некорректный ID." }); }
});

app.get("/api/leaderboard", async (_req, res) => {
  const r = await pool.query("SELECT id,nickname,xp,coins FROM players ORDER BY xp DESC, id ASC LIMIT 100");
  res.json({ players: r.rows });
});

app.get("/api/clans", async (_req, res) => {
  const r = await pool.query(`
    SELECT c.id,c.name,COUNT(cm.player_id)::int AS members
    FROM clans c LEFT JOIN clan_members cm ON cm.clan_id=c.id
    GROUP BY c.id ORDER BY c.created_at DESC
  `);
  res.json({ clans: r.rows });
});

app.post("/api/clans", async (req, res) => {
  try {
    const name = cleanNick(req.body.name);
    const playerId = Number(req.body.playerId);
    if (name.length < 2 || !Number.isInteger(playerId)) return res.status(400).json({ error: "Укажи название и ID игрока." });
    const r = await pool.query(
      "INSERT INTO clans(name,created_by) VALUES($1,$2) RETURNING id,name", [name, playerId]
    );
    await pool.query("INSERT INTO clan_members(clan_id,player_id) VALUES($1,$2)", [r.rows[0].id, playerId]);
    res.status(201).json({ clan: r.rows[0] });
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "Такой клан уже существует." });
    console.error(e); res.status(500).json({ error: "Не удалось создать клан." });
  }
});

app.get("/api/levels", async (req, res) => {
  const r = await pool.query(
    `SELECT l.id,l.title,l.data,l.created_at,p.nickname
     FROM levels l JOIN players p ON p.id=l.player_id
     WHERE l.published=TRUE ORDER BY l.created_at DESC LIMIT 100`
  );
  res.json({ levels: r.rows });
});

app.post("/api/levels", async (req, res) => {
  try {
    const playerId = Number(req.body.playerId);
    const title = String(req.body.title ?? "Мой уровень").trim().slice(0, 60);
    const data = req.body.data;
    if (!Number.isInteger(playerId) || !data || !Array.isArray(data.objects) || data.objects.length > 2000)
      return res.status(400).json({ error: "Некорректные данные уровня." });
    const r = await pool.query(
      "INSERT INTO levels(player_id,title,data,published) VALUES($1,$2,$3,$4) RETURNING id,title,published,created_at",
      [playerId, title, JSON.stringify(data), Boolean(req.body.published)]
    );
    res.status(201).json({ level: r.rows[0] });
  } catch (e) { console.error(e); res.status(500).json({ error: "Не удалось сохранить уровень." }); }
});

app.post("/api/scores", async (req, res) => {
  try {
    const playerId = Number(req.body.playerId), score = Number(req.body.score);
    const gameId = String(req.body.gameId ?? "").slice(0, 60);
    if (!Number.isInteger(playerId) || !Number.isFinite(score) || score < 0 || !gameId)
      return res.status(400).json({ error: "Некорректный результат." });
    await pool.query("INSERT INTO scores(player_id,game_id,score) VALUES($1,$2,$3)", [playerId, gameId, Math.floor(score)]);
    await pool.query("UPDATE players SET xp=xp+$1 WHERE id=$2", [Math.floor(score), playerId]);
    res.status(201).json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: "Не удалось сохранить результат." }); }
});

app.get("/api/chat/:room", async (req, res) => {
  const room = String(req.params.room).slice(0, 40);
  const r = await pool.query(
    "SELECT id,nickname,message,created_at FROM chat_messages WHERE room=$1 ORDER BY id DESC LIMIT 50", [room]
  );
  res.json({ messages: r.rows.reverse() });
});

io.on("connection", socket => {
  socket.on("chat:join", room => {
    if (typeof room === "string" && /^[a-zA-Z0-9_-]{1,40}$/.test(room)) socket.join(room);
  });
  socket.on("chat:send", async payload => {
    try {
      const room = String(payload?.room ?? "");
      const nickname = cleanNick(payload?.nickname);
      const message = cleanText(payload?.message);
      const playerId = Number(payload?.playerId);
      if (!/^[a-zA-Z0-9_-]{1,40}$/.test(room) || !nickname || !message || !Number.isInteger(playerId)) return;
      const r = await pool.query(
        "INSERT INTO chat_messages(room,player_id,nickname,message) VALUES($1,$2,$3,$4) RETURNING id,nickname,message,created_at",
        [room, playerId, nickname, message]
      );
      io.to(room).emit("chat:message", r.rows[0]);
    } catch (e) { console.error("chat error", e); }
  });
});

const port = Number(process.env.PORT || 3000);
initDb().then(() => server.listen(port, "0.0.0.0", () => console.log(`GAMEVERSE listening on ${port}`)))
  .catch(e => { console.error("Database initialization failed:", e); process.exit(1); });
