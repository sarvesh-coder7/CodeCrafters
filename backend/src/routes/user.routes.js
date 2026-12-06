const express = require("express");
const { authenticate } = require("../middleware/auth.middleware");
const userController = require("../controllers/user.controller");

const router = express.Router();

router.get("/me", authenticate, userController.getMyProfile);
router.patch("/me", authenticate, userController.updateMyProfile);
router.delete("/me", authenticate, userController.deleteMyAccount);

module.exports = router;
