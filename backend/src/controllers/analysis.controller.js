const env = require("../config/env");
const { cleanupUploadedFiles } = require("../middleware/upload.middleware");
const { validateUploadedFile } = require("../utils/fileValidation");
const { processDocument } = require("../services/documentProcessor");
const { processImage } = require("../services/imageProcessor");
const { analyzeRequirements } = require("../services/requirementAnalyzer");
const { saveAnalysis } = require("../services/developerBriefService");

async function analyse(req, res, next) {
    const files = req.files || [];
    try {
        const conversation = typeof req.body.conversation === "string" ? req.body.conversation.trim() : "";

        if (!conversation && files.length === 0) {
            return res.status(400).json({
                success: false,
                error: "Please enter a client conversation or attach at least one supported file."
            });
        }

        const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);
        if (totalSize > env.upload.maxTotalSizeBytes) {
            return res.status(400).json({
                success: false,
                error: "Total attachment size exceeds the 30 MB request limit."
            });
        }

        const documents = [];
        const images = [];
        const attachmentNames = [];

        for (const file of files) {
            const check = validateUploadedFile(file.path, file.mimetype, file.originalname);
            if (!check.valid) {
                return res.status(400).json({
                    success: false,
                    error: `Rejected file "${file.originalname}": ${check.reason}`
                });
            }

            attachmentNames.push(file.originalname);

            if (check.kind === "document") {
                const docResult = await processDocument(file.path, file.originalname, check.format);
                documents.push(docResult);
            } else if (check.kind === "image") {
                const imgResult = await processImage(file.path, file.originalname, check.mime);
                images.push(imgResult);
            }
        }

        const { providerUsed, analysis } = await analyzeRequirements({
            conversation,
            documents,
            images
        });

        const analysisId = saveAnalysis({
            userId: req.user.id,
            conversation,
            attachmentNames,
            analysis,
            providerUsed
        });

        return res.json({
            success: true,
            analysisId,
            providerUsed,
            ...analysis
        });
    } catch (err) {
        next(err);
    } finally {
        cleanupUploadedFiles(files);
    }
}

module.exports = {
    analyse
};
