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
        emptyOutDir: true
    }
});
