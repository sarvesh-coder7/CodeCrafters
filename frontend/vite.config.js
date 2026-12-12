import { resolve } from "node:path";
import { defineConfig } from "vite";

const HTML_ENTRIES = [
    ["main", "index.html"],
    ["about", "about.html"],
    ["analysepage", "analysepage.html"],
    ["history", "history.html"],
    ["login", "login.html"],
    ["profile", "profile.html"],
    ["registration", "registration.html"]
];

export function createViteConfig({ isRoot = false } = {}) {
    const apiTarget = process.env.VITE_API_BASE_URL || "http://localhost:5000";
    const proxy = {
        "/api": {
            target: apiTarget,
            changeOrigin: true
        }
    };

    const input = Object.fromEntries(
        HTML_ENTRIES.map(([name, file]) => [name, resolve(import.meta.dirname, file)])
    );

    return defineConfig({
        ...(isRoot ? { root: "frontend" } : {}),
        server: {
            port: Number(process.env.VITE_PORT) || 5173,
            proxy
        },
        preview: { proxy },
        build: {
            outDir: isRoot ? "../dist" : "dist",
            emptyOutDir: true,
            rollupOptions: { input }
        }
    });
}

export default createViteConfig({ isRoot: false });
