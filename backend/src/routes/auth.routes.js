const express = require("express");
const rateLimit = require("express-rate-limit");
const authController = require("../controllers/auth.controller");
const { authenticate } = require("../middleware/auth.middleware");
const { demoLoginLimiter } = require("../middleware/rateLimiters");

const router = express.Router();

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: "Too many authentication attempts. Please try again later."
    }
});

const otpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: "Too many verification attempts. Please wait and try again."
    }
});

router.post("/register", authLimiter, authController.register);
router.post("/verify-registration-otp", otpLimiter, authController.verifyRegistrationOtp);
router.post("/resend-registration-otp", otpLimiter, authController.resendRegistrationOtp);

router.post("/login", authLimiter, authController.login);
router.post("/verify-login-otp", otpLimiter, authController.verifyLoginOtp);
router.post("/resend-login-otp", otpLimiter, authController.resendLoginOtp);

router.get("/demo-config", authLimiter, authController.getDemoConfig);
router.post("/demo-login", demoLoginLimiter, authController.demoLogin);
router.post("/demo-reset", authenticate, authLimiter, authController.resetDemoWorkspace);

router.get("/me", authenticate, authController.me);
router.post("/logout", authController.logout);

module.exports = router;
