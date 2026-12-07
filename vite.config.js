import { resolve } from "node:path";
import { defineConfig } from "vite";

const apiTarget = process.env.VITE_API_BASE_URL || "http://localhost:5000";

export default defineConfig({
    root: "frontend",
    server: {
        port: Number(process.env.VITE_PORT) || 5173,
        proxy: {
            "/api": {
                target: apiTarget,
                changeOrigin: true
            }
        }
    },
    preview: {
        proxy: {
            "/api": {
                target: apiTarget,
                changeOrigin: true
            }
        }
    },
    build: {
        outDir: "../dist",
        emptyOutDir: true,
        rollupOptions: {
            input: {
                main: resolve(import.meta.dirname, "frontend/index.html"),
                about: resolve(import.meta.dirname, "frontend/about.html"),
                analysepage: resolve(import.meta.dirname, "frontend/analysepage.html"),
                history: resolve(import.meta.dirname, "frontend/history.html"),
                login: resolve(import.meta.dirname, "frontend/login.html"),
                profile: resolve(import.meta.dirname, "frontend/profile.html"),
                registration: resolve(import.meta.dirname, "frontend/registration.html")
            }
        }
    }
});
