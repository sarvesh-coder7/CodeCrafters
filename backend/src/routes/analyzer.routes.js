const { createAnalysisRouter } = require("./analysis.routes");

// Compatibility alias preserving POST /api/analyzer/analyze without duplicating middleware or controller logic
module.exports = createAnalysisRouter("/analyze");
