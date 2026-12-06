function sendSuccess(res, { status = 200, message = "Success", data = undefined, extra = {} } = {}) {
    const payload = {
        success: true,
        message,
        ...extra
    };

    if (data !== undefined) {
        payload.data = data;
    }

    return res.status(status).json(payload);
}

function sendError(res, { status = 500, message = "An error occurred.", code = "INTERNAL_ERROR" } = {}) {
    return res.status(status).json({
        success: false,
        message,
        error: message,
        errorDetail: {
            code
        }
    });
}

module.exports = {
    sendSuccess,
    sendError
};
