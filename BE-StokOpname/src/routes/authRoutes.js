const express = require("express");
const router = express.Router();
const controller = require("../controllers/authController");
const { verifyToken } = require("../middleware/authMiddleware");

// Endpoint yang dipakai FE-StokOpname. /client-dn (debug) sengaja tidak
// dibawa; endpoint itu milik BE-BSMCabang.
router.get("/cabang", controller.getCabang);
router.get("/users", controller.getUsers);
router.post("/login", controller.login);
router.get("/me", verifyToken, controller.me);

module.exports = router;
