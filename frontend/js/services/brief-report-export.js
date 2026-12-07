/**
 * BriefReady: mixed narrative + table report renderer and PDF exporter.
 *
 * Install in the frontend/Vite package directory:
 *   npm install jspdf jspdf-autotable
 *
 * Canonical report shape:
 * {
 *   projectTitle: "Project Requirements & Technical Specification",
 *   clientName: "Client / Organization", // optional
 *   generatedAt: "2026-12-07T08:30:00+05:30", // optional
 *   opening: [
 *     { type: "paragraph", text: "A short project explanation..." }
 *   ],
 *   sections: [
 *     {
 *       title: "Project Explanation",
 *       blocks: [
 *         { type: "paragraph", text: "Explain the purpose and context..." },
 *         { type: "table", title: "Project Details", columns: ["Field", "Details"], rows: [["Type", "Website"]] },
 *         { type: "paragraph", text: "Further implementation explanation..." },
 *         { type: "list", ordered: true, items: ["First step", "Second step"] },
 *         { type: "callout", label: "Developer note", text: "Important implementation note..." }
 *       ]
 *     }
 *   ]
 * }
 *
 * Backward compatibility:
 * Existing sections with { description, columns, rows } are supported.
 * The same normalized report object is used for screen rendering and PDF export.
 * The PDF exporter does not call the AI or rewrite/summarize any report content.
 */

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

const PLACEHOLDER_ONLY = /^(?:source\s*:\s*)?(?:unknown|null|undefined|n\/a|not available)$/i;
const VALID_BLOCK_TYPES = new Set(["paragraph", "list", "table", "callout"]);

function cellToText(value) {
    if (value === null || value === undefined) return "";
    if (Array.isArray(value)) return value.map(cellToText).filter(Boolean).join("; ");
    if (typeof value === "object") {
        return Object.entries(value)
            .map(([key, item]) => {
                const text = cellToText(item);
                return text ? `${key}: ${text}` : "";
            })
            .filter(Boolean)
            .join(" | ");
    }
    const text = String(value).trim();
    return PLACEHOLDER_ONLY.test(text) ? "" : text;
}

function normalizeTable(block) {
    const columns = Array.isArray(block.columns) ? block.columns.map(cellToText).filter(Boolean) : [];
    if (!columns.length || !Array.isArray(block.rows)) return null;

    const rows = block.rows
        .map((row) => {
            let cells;
            if (Array.isArray(row)) {
                cells = row.map(cellToText);
            } else if (row && typeof row === "object") {
                const entries = new Map(
                    Object.entries(row).map(([key, value]) => [key.trim().toLowerCase(), value])
                );
                cells = columns.map((column) => cellToText(entries.get(column.trim().toLowerCase())));
            } else {
                cells = [cellToText(row)];
            }
            return columns.map((_, index) => cells[index] ?? "");
        })
        .filter((row) => row.some(Boolean));

    if (!rows.length) return null;
    return {
        type: "table",
        title: cellToText(block.title),
        note: cellToText(block.note),
        columns,
        rows,
    };
}

function normalizeBlock(block) {
    if (!block || typeof block !== "object") return null;
    const type = String(block.type || "").toLowerCase();
    if (!VALID_BLOCK_TYPES.has(type)) return null;

    if (type === "paragraph") {
        const text = cellToText(block.text ?? block.content);
        return text ? { type, text } : null;
    }

    if (type === "list") {
        const items = Array.isArray(block.items) ? block.items.map(cellToText).filter(Boolean) : [];
        const intro = cellToText(block.intro);
        if (!items.length && !intro) return null;
        return { type, intro, ordered: Boolean(block.ordered), items };
    }

    if (type === "callout") {
        const label = cellToText(block.label);
        const text = cellToText(block.text ?? block.content);
        return text ? { type, label, text } : null;
    }

    if (type === "table") return normalizeTable(block);
    return null;
}

function normalizeSection(section) {
    if (!section || typeof section !== "object") return null;
    const title = cellToText(section.title);
    if (!title) return null;

    let blocks = Array.isArray(section.blocks)
        ? section.blocks.map(normalizeBlock).filter(Boolean)
        : [];

    // Keep compatibility with the earlier description + columns + rows format.
    if (!Array.isArray(section.blocks)) {
        const description = cellToText(section.description);
        if (description) blocks.push({ type: "paragraph", text: description });
        if (Array.isArray(section.columns) && Array.isArray(section.rows)) {
            const table = normalizeTable({
                type: "table",
                title: section.tableTitle,
                columns: section.columns,
                rows: section.rows,
            });
            if (table) blocks.push(table);
        }
        if (Array.isArray(section.paragraphs)) {
            for (const paragraph of section.paragraphs) {
                const normalized = normalizeBlock({ type: "paragraph", text: paragraph });
                if (normalized) blocks.push(normalized);
            }
        }
    }

    if (!blocks.length) return null;
    return { title, blocks };
}

/** Normalize and validate the single canonical report used on screen and in PDF. */
export function normalizeBriefReport(input) {
    if (!input || typeof input !== "object") {
        throw new TypeError("A structured BriefReady report object is required.");
    }

    const opening = Array.isArray(input.opening)
        ? input.opening.map(normalizeBlock).filter(Boolean)
        : [];
    const openingText = cellToText(input.projectExplanation || input.introduction);
    if (openingText) opening.unshift({ type: "paragraph", text: openingText });

    const sections = Array.isArray(input.sections)
        ? input.sections.map(normalizeSection).filter(Boolean)
        : [];
    if (!sections.length) {
        throw new Error("The report contains no populated sections to display or export.");
    }

    return {
        projectTitle: cellToText(input.projectTitle || input.title) || "Project Requirements & Technical Specification",
        clientName: cellToText(input.clientName),
        generatedAt: cellToText(input.generatedAt),
        opening,
        sections,
    };
}

function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = text;
    return element;
}

function renderBlock(parent, block) {
    if (block.type === "paragraph") {
        parent.appendChild(createElement("p", "brief-report__paragraph", block.text));
        return;
    }

    if (block.type === "callout") {
        const aside = createElement("aside", "brief-report__callout");
        if (block.label) aside.appendChild(createElement("strong", "brief-report__callout-label", block.label));
        aside.appendChild(createElement("p", "brief-report__paragraph", block.text));
        parent.appendChild(aside);
        return;
    }

    if (block.type === "list") {
        if (block.intro) parent.appendChild(createElement("p", "brief-report__paragraph", block.intro));
        const list = createElement(block.ordered ? "ol" : "ul", "brief-report__list");
        for (const item of block.items) list.appendChild(createElement("li", "", item));
        if (block.items.length) parent.appendChild(list);
        return;
    }

    if (block.type === "table") {
        if (block.title) parent.appendChild(createElement("h3", "brief-report__table-title", block.title));
        if (block.note) parent.appendChild(createElement("p", "brief-report__table-note", block.note));

        const wrapper = createElement("div", "brief-report__table-wrap");
        const table = createElement("table", "brief-report__table");
        const thead = createElement("thead");
        const headerRow = createElement("tr");
        for (const column of block.columns) headerRow.appendChild(createElement("th", "", column));
        thead.appendChild(headerRow);
        table.appendChild(thead);

        const tbody = createElement("tbody");
        for (const row of block.rows) {
            const tr = createElement("tr");
            for (const value of row) tr.appendChild(createElement("td", "", value));
            tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        wrapper.appendChild(table);
        parent.appendChild(wrapper);
    }
}

/**
 * Render a mixed narrative + table report.
 * Kept as renderBriefTables for compatibility with the previous integration example.
 */
export function renderBriefTables(container, reportInput) {
    if (!(container instanceof HTMLElement)) {
        throw new TypeError("renderBriefTables requires a valid HTML container element.");
    }
    const report = normalizeBriefReport(reportInput);
    const root = createElement("article", "brief-report");
    root.appendChild(createElement("h1", "brief-report__title", report.projectTitle));

    const metadata = [
        report.clientName ? `Client: ${report.clientName}` : "",
        report.generatedAt ? `Generated: ${report.generatedAt}` : "",
    ].filter(Boolean);
    if (metadata.length) root.appendChild(createElement("p", "brief-report__metadata", metadata.join("  •  ")));

    for (const block of report.opening) renderBlock(root, block);

    for (const section of report.sections) {
        const sectionElement = createElement("section", "brief-report__section");
        sectionElement.appendChild(createElement("h2", "brief-report__section-title", section.title));
        for (const block of section.blocks) renderBlock(sectionElement, block);
        root.appendChild(sectionElement);
    }

    container.replaceChildren(root);
    return report;
}

// Optional clearer alias for new integrations.
export const renderMixedBriefReport = renderBriefTables;

function safeFilename(value) {
    const base = String(value || "BriefReady-Project-Report")
        .normalize("NFKD")
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80);
    return `${base || "BriefReady-Project-Report"}.pdf`;
}

function addPageIfNeeded(doc, y, neededHeight, margin, pageHeight) {
    if (y + neededHeight <= pageHeight - margin.bottom) return y;
    doc.addPage();
    return margin.top + 3;
}

function writeParagraph(doc, text, options) {
    const { x, y, width, margin, pageHeight, fontSize = 9, lineHeight = 4.6, color = [55, 64, 76], bold = false } = options;
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(fontSize);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(text, width);
    let cursorY = y;
    for (const line of lines) {
        cursorY = addPageIfNeeded(doc, cursorY, lineHeight, margin, pageHeight);
        doc.text(line, x, cursorY);
        cursorY += lineHeight;
    }
    return cursorY + 1.8;
}

function writeCallout(doc, block, options) {
    const { x, y, width, margin, pageHeight } = options;
    const label = block.label ? `${block.label}: ` : "";
    const text = `${label}${block.text}`;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    const lines = doc.splitTextToSize(text, width - 10);
    const boxHeight = Math.max(12, lines.length * 4.7 + 6);
    let cursorY = addPageIfNeeded(doc, y, boxHeight, margin, pageHeight);
    doc.setFillColor(244, 247, 250);
    doc.setDrawColor(210, 218, 228);
    doc.roundedRect(x, cursorY - 4, width, boxHeight, 1.5, 1.5, "FD");
    doc.setTextColor(55, 64, 76);
    doc.text(lines, x + 5, cursorY + 1);
    return cursorY + boxHeight + 4;
}

function writeList(doc, block, options) {
    const { x, y, width, margin, pageHeight } = options;
    let cursorY = y;
    if (block.intro) {
        cursorY = writeParagraph(doc, block.intro, { ...options, y: cursorY });
    }
    for (let index = 0; index < block.items.length; index += 1) {
        const marker = block.ordered ? `${index + 1}.` : "•";
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        const lines = doc.splitTextToSize(block.items[index], width - 12);
        for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
            cursorY = addPageIfNeeded(doc, cursorY, 4.7, margin, pageHeight);
            if (lineIndex === 0) doc.text(marker, x + 2, cursorY);
            doc.text(lines[lineIndex], x + 10, cursorY);
            cursorY += 4.7;
        }
        cursorY += 1.2;
    }
    return cursorY + 1.5;
}

function writeTable(doc, block, options) {
    const { x, y, width, margin, pageHeight } = options;
    let cursorY = y;
    if (block.title) {
        cursorY = addPageIfNeeded(doc, cursorY, 9, margin, pageHeight);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(42, 52, 66);
        doc.text(block.title, x, cursorY);
        cursorY += 5;
    }
    if (block.note) {
        cursorY = writeParagraph(doc, block.note, { ...options, y: cursorY, fontSize: 8, lineHeight: 4, color: [100, 108, 119] });
    }
    cursorY = addPageIfNeeded(doc, cursorY, 14, margin, pageHeight);

    autoTable(doc, {
        startY: cursorY,
        head: [block.columns],
        body: block.rows,
        theme: "grid",
        margin,
        tableWidth: "auto",
        showHead: "everyPage",
        pageBreak: "auto",
        rowPageBreak: "auto",
        styles: {
            font: "helvetica",
            fontSize: 8,
            cellPadding: 2.3,
            overflow: "linebreak",
            valign: "top",
            textColor: [42, 49, 59],
            lineColor: [218, 224, 231],
            lineWidth: 0.15,
        },
        headStyles: {
            fillColor: [35, 48, 66],
            textColor: [255, 255, 255],
            fontStyle: "bold",
            halign: "left",
        },
        alternateRowStyles: { fillColor: [246, 248, 251] },
        columnStyles: { 0: { fontStyle: "bold" } },
    });

    return (doc.lastAutoTable?.finalY || cursorY) + 7;
}

function writeBlockToPDF(doc, block, options) {
    if (block.type === "paragraph") return writeParagraph(doc, block.text, options);
    if (block.type === "callout") return writeCallout(doc, block, options);
    if (block.type === "list") return writeList(doc, block, options);
    if (block.type === "table") return writeTable(doc, block, options);
    return options.y;
}

/** Export the exact mixed narrative + table report shown in the browser. */
export function exportBriefPDF(reportInput, filename) {
    const report = normalizeBriefReport(reportInput);
    const tableBlocks = [
        ...report.opening,
        ...report.sections.flatMap((section) => section.blocks),
    ].filter((block) => block.type === "table");
    const maxColumns = Math.max(0, ...tableBlocks.map((table) => table.columns.length));
    const orientation = maxColumns > 3 ? "landscape" : "portrait";
    const doc = new jsPDF({ orientation, unit: "mm", format: "a4", compress: true });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = { left: 14, right: 14, top: 25, bottom: 20 };
    const contentWidth = pageWidth - margin.left - margin.right;
    const baseOptions = { x: margin.left, width: contentWidth, margin, pageHeight };

    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.setTextColor(24, 32, 45);
    const titleLines = doc.splitTextToSize(report.projectTitle, contentWidth);
    let cursorY = 21;
    doc.text(titleLines, margin.left, cursorY);
    cursorY += titleLines.length * 7 + 3;

    const metadata = [
        report.clientName ? `Client: ${report.clientName}` : "",
        report.generatedAt ? `Generated: ${report.generatedAt}` : "",
    ].filter(Boolean).join("  |  ");
    if (metadata) {
        cursorY = writeParagraph(doc, metadata, {
            ...baseOptions,
            y: cursorY,
            fontSize: 8,
            lineHeight: 4,
            color: [105, 113, 124],
        });
    }
    cursorY += 2;

    for (const block of report.opening) {
        cursorY = writeBlockToPDF(doc, block, { ...baseOptions, y: cursorY });
    }

    for (const section of report.sections) {
        cursorY = addPageIfNeeded(doc, cursorY, 13, margin, pageHeight);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(34, 44, 58);
        const headingLines = doc.splitTextToSize(section.title, contentWidth);
        doc.text(headingLines, margin.left, cursorY);
        cursorY += headingLines.length * 5.5 + 2.5;

        for (const block of section.blocks) {
            cursorY = writeBlockToPDF(doc, block, { ...baseOptions, y: cursorY });
        }
        cursorY += 2;
    }

    const pageCount = doc.internal.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
        doc.setPage(page);
        doc.setDrawColor(220, 225, 232);
        doc.setLineWidth(0.2);
        doc.line(margin.left, 17, pageWidth - margin.right, 17);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(115, 123, 133);
        doc.text("BRIEFREADY  |  PROJECT REQUIREMENTS & TECHNICAL SPECIFICATION", margin.left, 13);
        doc.text(`Page ${page} of ${pageCount}`, pageWidth - margin.right, pageHeight - 8, { align: "right" });
    }

    doc.save(filename || safeFilename(report.projectTitle));
}

/** Attach once to an export button; exports the latest successfully generated report. */
export function attachBriefPDFExport(button, getCurrentReport) {
    if (!(button instanceof HTMLElement) || typeof getCurrentReport !== "function") {
        throw new TypeError("attachBriefPDFExport requires a button element and a report getter.");
    }

    if (button.dataset.briefPdfBound === "true") return;
    button.dataset.briefPdfBound = "true";

    button.addEventListener("click", () => {
        try {
            const report = getCurrentReport();
            if (!report) throw new Error("Generate a project brief before exporting the PDF.");
            exportBriefPDF(report);
        } catch (error) {
            console.error("BriefReady PDF export failed:", error);
            window.alert(error instanceof Error ? error.message : "Unable to export the PDF.");
        }
    });
}
