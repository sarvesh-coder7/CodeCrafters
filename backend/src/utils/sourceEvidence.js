function normalizeWhitespace(text) {
    return String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function verifySourceEvidence(analysis, combinedSourceText) {
    const normalizedSource = normalizeWhitespace(combinedSourceText);
    let unverifiedCount = 0;

    const verifiedEvidence = (analysis.sourceEvidence || []).map(item => {
        if (item.classification === "MISSING" || !item.sourcePhrase) {
            return {
                ...item,
                verified: item.classification === "MISSING"
            };
        }

        const normalizedPhrase = normalizeWhitespace(item.sourcePhrase);
        const exactMatch = normalizedPhrase.length > 0 && normalizedSource.includes(normalizedPhrase);

        let tokenMatch = false;
        if (!exactMatch && normalizedPhrase.length > 12) {
            const words = normalizedPhrase.split(" ").filter(w => w.length > 3);
            if (words.length >= 3) {
                const matchedWords = words.filter(w => normalizedSource.includes(w));
                tokenMatch = matchedWords.length / words.length >= 0.7;
            }
        }

        const verified = exactMatch || tokenMatch;
        if (!verified) {
            unverifiedCount += 1;
        }

        return {
            ...item,
            verified
        };
    });

    const limitations = [...(analysis.limitations || [])];
    if (unverifiedCount > 0) {
        limitations.push(
            `${unverifiedCount} source evidence quote(s) could not be verbatim-matched against the extracted text and should be manually verified.`
        );
    }

    return {
        ...analysis,
        sourceEvidence: verifiedEvidence,
        limitations
    };
}

module.exports = {
    verifySourceEvidence
};
