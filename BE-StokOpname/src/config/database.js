const mysql = require("mysql2/promise");
const { AsyncLocalStorage } = require("async_hooks");
require("dotenv").config();

/**
 * Routing database multi-cabang.
 *
 * - systemPool  → database sistem (bsm) dari env DB_NAME, hanya untuk baca tcabang.
 * - Pool cabang  → satu pool per nama database (dbase), dibuat lazy & di-cache.
 * - Konteks per-request disimpan via AsyncLocalStorage agar semua db.query() /
 *   db.getConnection() di service/controller otomatis memakai database cabang
 *   yang sedang aktif (diset di middleware verifyToken / saat login).
 */

const als = new AsyncLocalStorage();

// Batas tunggu ambil koneksi dari pool. queueLimit saja tidak cukup: antrean
// yang belum penuh tetap menunggu tanpa batas kalau DB macet.
const ACQUIRE_TIMEOUT_MS =
  Number(process.env.DB_ACQUIRE_TIMEOUT_MS) || 15000;

// Batas koneksi per pool cabang. Sengaja tetap 10 (bukan 20): server DB sudah
// mendekati max_connections (500), dan menaikkan limit justru memicu
// ER_CON_COUNT_ERROR. Naikkan lewat env hanya setelah max_connections dinaikkan.
const CONNECTION_LIMIT = Number(process.env.DB_CONNECTION_LIMIT) || 10;
const QUEUE_LIMIT = Number(process.env.DB_QUEUE_LIMIT) || 100;

// mysql2 menahan koneksi idle sampai connectionLimit kalau maxIdle tidak di-set
// (default-nya = connectionLimit). Tanpa batas ini satu pool bisa menyimpan 10
// koneksi selama wait_timeout server (±2 jam 46 menit), sehingga slot menumpuk.
const MAX_IDLE = Number(process.env.DB_MAX_IDLE) || 2;
const IDLE_TIMEOUT_MS = Number(process.env.DB_IDLE_TIMEOUT_MS) || 60000;

const baseConfig = {
  host: process.env.DB_HOST || "localhost",
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  waitForConnections: true,
  connectionLimit: CONNECTION_LIMIT,
  queueLimit: QUEUE_LIMIT,
  maxIdle: MAX_IDLE,
  idleTimeout: IDLE_TIMEOUT_MS,
  timezone: "+07:00",
};

// Pool sistem: database pusat (bsm) — hanya untuk daftar cabang
const systemPool = mysql.createPool({
  ...baseConfig,
  database: process.env.DB_NAME,
});

// Cache pool per database cabang
const pools = new Map();

function getPool(database) {
  const dbName = database || process.env.DB_NAME;
  if (!pools.has(dbName)) {
    pools.set(dbName, mysql.createPool({ ...baseConfig, database: dbName }));
  }
  return pools.get(dbName);
}

function getCurrentDatabase() {
  const ctx = als.getStore();
  return (ctx && ctx.database) || process.env.DB_NAME;
}

/**
 * Ambil koneksi dari pool dengan batas tunggu.
 *
 * Kalau timeout, koneksi yang menyusul datang tetap di-release supaya pool
 * tidak bocor. Antrean penuh dan server kehabisan koneksi juga diterjemahkan
 * jadi DB_BUSY agar pesannya seragam dengan timeout.
 */
function acquire(pool) {
  let timer;
  const pending = pool.getConnection();
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(
        "Server sedang sibuk: koneksi database tidak tersedia. Coba lagi beberapa saat."
      );
      err.code = "DB_BUSY";
      reject(err);
    }, ACQUIRE_TIMEOUT_MS);
  });

  return Promise.race([pending, timeout])
    .finally(() => clearTimeout(timer))
    .catch((e) => {
      pending.then((conn) => conn.release()).catch(() => {});
      const msg = String(e.message);
      if (
        msg.includes("Queue limit reached") ||
        e.code === "ER_CON_COUNT_ERROR"
      ) {
        const busy = new Error(
          "Server sedang sibuk: koneksi database penuh. Coba lagi beberapa saat."
        );
        busy.code = "DB_BUSY";
        throw busy;
      }
      throw e;
    });
}

async function query(sql, params) {
  const conn = await acquire(getPool(getCurrentDatabase()));
  try {
    return params ? await conn.query(sql, params) : await conn.query(sql);
  } finally {
    conn.release();
  }
}

async function getConnection() {
  return acquire(getPool(getCurrentDatabase()));
}

/**
 * Menjalankan fn dengan konteks database tertentu.
 * Semua query async di dalam fn memakai database ini.
 */
function run(database, fn) {
  return als.run({ database }, fn);
}

// Test koneksi sistem saat startup
systemPool
  .getConnection()
  .then((conn) => {
    console.log("✅ Database connected:", process.env.DB_NAME);
    console.log(
      `   pool: limit=${CONNECTION_LIMIT}/cabang, idle=${MAX_IDLE}, queue=${QUEUE_LIMIT}, acquire timeout=${ACQUIRE_TIMEOUT_MS} ms`
    );
    conn.release();
  })
  .catch((err) => {
    console.error("❌ Database connection failed:", err.message);
  });

module.exports = {
  systemPool,
  baseConfig,
  getPool,
  getCurrentDatabase,
  run,
  query,
  getConnection,
};
