const express = require("express");
const { authenticate } = require("../middleware/auth.middleware");
const chatController = require("../controllers/chat.controller");

const router = express.Router();

router.get("/", authenticate, chatController.listChats);
router.post("/", authenticate, chatController.createChat);
router.get("/:id", authenticate, chatController.getChat);
router.patch("/:id", authenticate, chatController.renameChat);
router.delete("/:id", authenticate, chatController.deleteChat);

module.exports = router;
