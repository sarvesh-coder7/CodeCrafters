const env = require("../config/env");

function formatLog(level, message, meta) {
    const timestamp = new Date().toISOString();
    const base = `[${timestamp}] [${level.toUpperCase()}] ${message}`;
    if (meta !== undefined) {
        return `${base} ${typeof meta === "string" ? meta : JSON.stringify(meta)}`;
    }
    return base;
}

module.exports = {
    info(message, meta) {
        if (env.nodeEnv !== "test") {
            console.log(formatLog("info", message, meta));
        }
    },
    warn(message, meta) {
        console.warn(formatLog("warn", message, meta));
    },
    error(message, meta) {
        console.error(formatLog("error", message, meta));
    }
};
