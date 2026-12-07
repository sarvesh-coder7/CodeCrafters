const http = require("http");
const app = require("./app");
const env = require("./config/env");
const logger = require("./utils/logger");
const { verifySmtpConnection } = require("./services/emailService");

let server = null;

function startServer() {
    if (server) {
        return server;
    }

    server = http.createServer(app);

    server.listen(env.port, () => {
        console.log([
            "",
            "BriefReady Backend",
            `Server: http://localhost:${env.port}`,
            `Environment: ${env.nodeEnv}`,
            `Health: http://localhost:${env.port}/api/health`,
            "Status: Running",
            ""
        ].join("\n"));

        verifySmtpConnection().then((status) => {
            if (status.connected) {
                logger.info("Gmail SMTP connection verified.");
            } else {
                logger.warn("SMTP verification failed at startup", status.error);
            }
        });
    });

    server.on("error", (err) => {
        if (err.code === "EADDRINUSE") {
            logger.error(`Port ${env.port} is already in use. Stop the existing process or set a different PORT in .env.`);
            process.exit(1);
        }
        logger.error("Server startup error", err.message);
        process.exit(1);
    });

    return server;
}

function shutdown(signal) {
    logger.info(`Received ${signal}. Shutting down BriefReady backend gracefully...`);
    if (!server) {
        process.exit(0);
    }
    server.close(() => {
        logger.info("HTTP server closed.");
        process.exit(0);
    });
    setTimeout(() => {
        logger.warn("Forced shutdown after timeout.");
        process.exit(1);
    }, 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

if (require.main === module) {
    startServer();
}

module.exports = app;
