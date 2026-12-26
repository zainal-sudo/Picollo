const express = require("express");
const cors = require("cors");
require("dotenv").config();

const apiRoutes = require("./routes");
const db = require("./config/database");
const { verifyToken } = require("./middleware/authMiddleware");

const app = express();

// ── CORS ──
// Sama seperti BE-BSMCabang: origin dipantulkan. Di produksi PWA dan API
// biasanya satu domain lewat nginx, jadi header ini hanya untuk dev.
app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true);
      callback(null, origin);
    },
    credentials: true,
  }),
);

// Detail hitung stok bisa besar; batasnya disamakan dengan BE-BSMCabang.
app.use(express.json({ limit: "5mb" }));

// ── Semua API route ──
app.use("/api", apiRoutes);

// ── Health check ──
app.get("/api/health", verifyToken, async (req, res) => {
  let database = null;
  try {
    const [rows] = await db.query("SELECT DATABASE() AS nama");
    database = rows[0]?.nama ?? null;
  } catch {
    /* server tetap online walau query gagal */
  }
  res.json({
    success: true,
    message: "BE Stok Opname is running",
    timestamp: new Date(),
    database,
  });
});

app.use((err, req, res, next) => {
  if (err?.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      message: "Data terlalu besar. Kurangi jumlah detail atau hubungi admin.",
    });
  }
  next(err);
});

const PORT = process.env.PORT || 3098;
app.listen(PORT, () => {
  console.log(`BE Stok Opname running on port ${PORT}`);
});

module.exports = app;
