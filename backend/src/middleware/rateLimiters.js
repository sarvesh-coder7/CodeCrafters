const rateLimit = require("express-rate-limit");
const env = require("../config/env");

const analyseLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: "Too many analysis requests. Please wait a moment and try again."
    }
});

const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.nodeEnv === "test",
    message: {
        success: false,
        error: "Too many API requests. Please slow down and try again."
    }
});

const demoLoginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: "Too many demo login attempts from this IP. Please try again later."
    }
});

module.exports = {
    analyseLimiter,
    apiLimiter,
    demoLoginLimiter
};
