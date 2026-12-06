import net from "node:net";
import { spawn } from "node:child_process";

function isPortInUse(port) {
    return new Promise((resolve) => {
        const tester = net.createServer()
            .once("error", (err) => resolve(err.code === "EADDRINUSE"))
            .once("listening", () => tester.close(() => resolve(false)))
            .listen(port);
    });
}

async function main() {
    const backendPort = Number(process.env.PORT) || 5000;
    const frontendPort = Number(process.env.VITE_PORT) || 5173;

    const backendBusy = await isPortInUse(backendPort);
    const frontendBusy = await isPortInUse(frontendPort);

    const children = [];

    if (backendBusy) {
        console.warn(`[dev] Port ${backendPort} is already in use. Skipping duplicate backend startup.`);
    } else {
        const backend = spawn("npm", ["--prefix", "backend", "run", "dev"], {
            stdio: "inherit",
            shell: true
        });
        children.push(backend);
    }

    if (frontendBusy) {
        console.warn(`[dev] Port ${frontendPort} is already in use. Skipping duplicate frontend startup.`);
    } else {
        const frontend = spawn("npx", ["vite"], {
            stdio: "inherit",
            shell: true
        });
        children.push(frontend);
    }

    if (children.length === 0) {
        console.log("[dev] Both servers are already running.");
        return;
    }

    function shutdown() {
        for (const child of children) {
            if (!child.killed) {
                child.kill("SIGINT");
            }
        }
        process.exit(0);
    }

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}

main();
