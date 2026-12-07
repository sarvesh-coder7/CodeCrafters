import { resolve } from "node:path";
import { defineConfig } from "vite";

const apiTarget = process.env.VITE_API_BASE_URL || "http://localhost:5000";

export default defineConfig({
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
        outDir: "dist",
        emptyOutDir: true,
        rollupOptions: {
            input: {
                main: resolve(import.meta.dirname, "index.html"),
                about: resolve(import.meta.dirname, "about.html"),
                analysepage: resolve(import.meta.dirname, "analysepage.html"),
                history: resolve(import.meta.dirname, "history.html"),
                login: resolve(import.meta.dirname, "login.html"),
                profile: resolve(import.meta.dirname, "profile.html"),
                registration: resolve(import.meta.dirname, "registration.html")
            }
        }
    }
});
