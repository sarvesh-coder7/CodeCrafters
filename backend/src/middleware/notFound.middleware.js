function notFoundHandler(_req, res) {
    res.status(404).json({
        success: false,
        message: "Endpoint not found.",
        error: "Endpoint not found.",
        errorDetail: {
            code: "NOT_FOUND"
        }
    });
}

module.exports = notFoundHandler;
