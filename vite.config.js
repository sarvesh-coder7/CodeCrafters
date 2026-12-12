import { createViteConfig } from "./frontend/vite.config.js";

// Shared multi-page Vite configuration anchored in frontend/vite.config.js
export default createViteConfig({ isRoot: true });
