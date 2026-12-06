
const API_BASE_URL = window.location.protocol === "file:" ? "http://localhost:5000" : "";

async function parseJsonSafely(res) {
    try {
        return await res.json();
    } catch (_err) {
        return null;
    }
}

document.addEventListener("DOMContentLoaded", async function () {

    const getElement = id => document.getElementById(id);

    let currentUser = null;

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, character => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        }[character]));
    }

    function isLoggedIn() {
        return currentUser !== null;
    }

    async function fetchCurrentUser() {
        try {
            const res = await fetch(`${API_BASE_URL}/api/auth/me`, { credentials: "include" });
            if (!res.ok) {
                currentUser = null;
                return null;
            }
            const data = await res.json();
            currentUser = data.success ? data.user : null;
            return currentUser;
        } catch (err) {
            currentUser = null;
            return null;
        }
    }

    await fetchCurrentUser();

    // =====================================
    // CURRENT PAGE
    // =====================================

    const currentPage = (
        window.location.pathname.split("/").pop() || "index.html"
    ).toLowerCase();

    // =====================================
    // ANALYSE PAGE ACCESS
    // =====================================

    const analysePage = currentPage === "analysepage.html";

    const loginRequired = getElement("loginRequired");
    const analyseContent = getElement("analyseContent");

    function updateAnalyseAccess() {

        if (!analysePage) return;

        if (isLoggedIn()) {

            if (loginRequired) {
                loginRequired.hidden = true;
            }

            if (analyseContent) {
                analyseContent.hidden = false;
            }

        } else {

            if (loginRequired) {
                loginRequired.hidden = false;
            }

            if (analyseContent) {
                analyseContent.hidden = true;
            }
        }
    }

    updateAnalyseAccess();

    // =====================================
    // NAVBAR
    // =====================================

    const navUser = getElement("navUser");

    function updateNavbar() {

        if (!navUser) return;

        const user = currentUser;

        if (user && isLoggedIn()) {

            const photo = user.photo ||
                "https://placehold.co/100x100?text=User";

            navUser.innerHTML = `
                <a href="profile.html"
                   class="nav-profile-link"
                   title="Open Profile">

                    <img
                        src="${escapeHTML(photo)}"
                        class="nav-profile-photo"
                        alt="Profile Photo"
                    >

                </a>
            `;

        } else {

            navUser.innerHTML = `
                <a href="login.html" class="nav-login-button">
                    LOGIN
                </a>
            `;
        }
    }

    updateNavbar();

    // =====================================
    // MOBILE NAVIGATION
    // =====================================

    const menuToggle = getElement("menuToggle");
    const navLinks = getElement("navLinks");

    if (menuToggle && navLinks) {

        menuToggle.addEventListener("click", function () {
            navLinks.classList.toggle("open");
        });

        navLinks.querySelectorAll("a").forEach(link => {

            const href = link.getAttribute("href");

            if (href === currentPage) {
                link.classList.add("active");
            }

            link.addEventListener("click", function () {
                navLinks.classList.remove("open");
            });

        });
    }

    // =====================================
    // ANALYSE NAVIGATION
    // =====================================

    document.querySelectorAll('a[href="analysepage.html"]')
        .forEach(link => {

            link.addEventListener("click", function (event) {

                if (!isLoggedIn()) {

                    // Allow the Analyse page to open.
                    // It will display the login information section.

                    event.preventDefault();

                    window.location.href = "analysepage.html";
                }

            });

        });

    // =====================================
    // REGISTRATION PHOTO PREVIEW
    // =====================================

    let selectedPhoto = "";

    const photoInput = getElement("profilePhoto");
    const photoPreview = getElement("photoPreview");

    if (photoInput) {

        photoInput.addEventListener("change", function () {

            const file = this.files[0];

            if (!file) return;

            const allowedTypes = [
                "image/jpeg",
                "image/png",
                "image/webp"
            ];

            if (!allowedTypes.includes(file.type)) {

                alert("Please select JPG, PNG or WEBP.");

                this.value = "";

                return;
            }

            if (file.size > 500 * 1024) {

                alert("Profile photo must be smaller than 500 KB.");

                this.value = "";

                return;
            }

            const reader = new FileReader();

            reader.onload = function (event) {

                selectedPhoto = event.target.result;

                if (photoPreview) {
                    photoPreview.src = selectedPhoto;
                }

            };

            reader.readAsDataURL(file);

        });
    }

    // =====================================
    // REGISTRATION
    // =====================================

    const registrationForm = getElement("registrationForm");

    if (registrationForm) {

        registrationForm.addEventListener("submit", async function (event) {

            event.preventDefault();

            const message = getElement("registrationMessage");
            const submitBtn = registrationForm.querySelector('button[type="submit"]');
            const name = getElement("fullName").value.trim();
            const email = getElement("email").value.trim().toLowerCase();
            const phone = getElement("phone").value.trim();
            const password = getElement("password").value;

            if (!name || !email || !phone || !password) {
                message.textContent = "Please fill in all required fields.";
                return;
            }

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                message.textContent = "Please enter a valid email address.";
                return;
            }

            const phoneDigits = phone.replace(/\D/g, "");
            if (!/^[+\d\s().-]+$/.test(phone) || phoneDigits.length < 7 || phone.length > 30) {
                message.textContent = "Please enter a valid phone number.";
                return;
            }

            if (password.length < 8) {
                message.textContent = "Password must contain at least 8 characters.";
                return;
            }

            if (!/^(?=.*[A-Za-z])(?=.*\d).+$/.test(password)) {
                message.textContent = "Password must include at least one letter and one number.";
                return;
            }

            const payload = {
                name,
                email,
                phone,
                password
            };

            message.textContent = "Creating account...";
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.dataset.originalText = submitBtn.textContent;
                submitBtn.textContent = "CREATING ACCOUNT...";
            }

            try {
                const res = await fetch(`${API_BASE_URL}/api/auth/register`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify(payload)
                });

                const data = await parseJsonSafely(res);

                if (!data) {
                    message.textContent = res.status >= 500
                        ? "Unable to connect to the backend server. Please make sure it is running on port 5000."
                        : "Unexpected server response. Please try again.";
                    return;
                }

                if (!res.ok || !data.success) {
                    message.textContent = data.error || "Registration failed.";
                    return;
                }

                currentUser = data.user;
                message.textContent = "Account created successfully!";
                updateNavbar();

                setTimeout(function () {
                    window.location.href = "profile.html";
                }, 500);
            } catch (error) {
                message.textContent = "Unable to connect to the server. Please try again.";
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || "CREATE ACCOUNT";
                }
            }

        });
    }

    // =====================================
    // LOGIN
    // =====================================

    const loginForm = getElement("loginForm");

    if (loginForm) {

        loginForm.addEventListener("submit", async function (event) {

            event.preventDefault();

            const email = getElement("loginEmail")
                .value.trim().toLowerCase();

            const password = getElement("loginPassword").value;

            const message = getElement("loginMessage");
            const submitBtn = loginForm.querySelector('button[type="submit"]');

            if (!email || !password) {

                message.textContent =
                    "Please enter your email and password.";

                return;
            }

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                message.textContent = "Please enter a valid email address.";
                return;
            }

            message.textContent = "Logging in...";
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.dataset.originalText = submitBtn.textContent;
                submitBtn.textContent = "LOGGING IN...";
            }

            try {
                const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify({ email, password })
                });

                const data = await parseJsonSafely(res);

                if (!data) {
                    message.textContent = res.status >= 500
                        ? "Unable to connect to the backend server. Please make sure it is running on port 5000."
                        : "Unexpected server response. Please try again.";
                    return;
                }

                if (!res.ok || !data.success) {
                    message.textContent = data.error || "Invalid email or password.";
                    return;
                }

                currentUser = data.user;
                message.textContent = "Login successful! Redirecting...";
                updateNavbar();

                const params = new URLSearchParams(window.location.search);
                const redirectPage = params.get("redirect");
                const destination =
                    redirectPage === "analysepage.html"
                        ? "analysepage.html"
                        : "profile.html";

                setTimeout(function () {
                    window.location.href = destination;
                }, 500);
            } catch (error) {
                message.textContent = "Unable to connect to the server. Please try again.";
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || "LOGIN";
                }
            }

        });
    }

    // =====================================
    // PROFILE DISPLAY
    // =====================================

    const profileDetails = getElement("profileDetails");

    if (profileDetails) {

        const user = currentUser;

        const logoutButton = getElement("logoutButton");

        if (!user || !isLoggedIn()) {

            profileDetails.innerHTML = `
                <p class="muted">
                    Please login to view your profile.
                </p>

                <p class="form-switch">
                    <a href="login.html">LOGIN TO CONTINUE</a>
                </p>
            `;

            if (logoutButton) {
                logoutButton.style.display = "none";
            }

        } else {

            if (logoutButton) {
                logoutButton.textContent = "LOG OUT";
            }

            const photo = user.photo ||
                "https://placehold.co/120x120?text=User";

            const fields = [

                ["Full Name", user.name],
                ["Email Address", user.email],
                ["Phone Number", user.phone],
                ["Date of Birth", user.dob],
                ["Gender", user.gender],
                ["College / Organization", user.college],
                ["Department", user.department],
                ["Year of Study / Role", user.year],
                ["Address", user.address]

            ];

            profileDetails.innerHTML = `

                <img
                    src="${escapeHTML(photo)}"
                    class="profile-photo-large"
                    alt="Profile Photo"
                >

                <div class="profile-details">

                    ${fields.map(function ([label, value]) {

                        return `

                            <div class="profile-item">

                                <label>
                                    ${escapeHTML(label)}
                                </label>

                                <p>
                                    ${escapeHTML(value || "Not provided")}
                                </p>

                            </div>

                        `;

                    }).join("")}

                </div>

            `;
        }
    }

    // =====================================
    // LOGOUT
    // =====================================

    const logoutButton = getElement("logoutButton");

    if (logoutButton) {

        logoutButton.addEventListener("click", async function () {

            try {
                await fetch(`${API_BASE_URL}/api/auth/logout`, {
                    method: "POST",
                    credentials: "include"
                });
            } catch (e) {
                // ignore network error on logout
            }

            currentUser = null;
            window.location.href = "index.html";

        });
    }

    // =====================================
    // ANALYSE UPLOAD MENU
    // =====================================

    const uploadMenuButton = getElement("uploadMenuButton");

    const uploadMenu = getElement("uploadMenu");

    const chooseImage = getElement("chooseImage");

    const chooseDocument = getElement("chooseDocument");

    const imageInput = getElement("imageInput");

    const documentInput = getElement("documentInput");

    const attachmentPreview = getElement("attachmentPreview");

    const analyseMessage = getElement("analyseMessage");

    const analyseForm = getElement("analyseForm");

    let attachments = [];

    // =====================================
    // OPEN AND CLOSE PLUS MENU
    // =====================================

    if (uploadMenuButton && uploadMenu) {

        uploadMenuButton.addEventListener("click", function () {

            const isHidden = uploadMenu.hidden;

            uploadMenu.hidden = !isHidden;

            uploadMenuButton.setAttribute(
                "aria-expanded",
                String(isHidden)
            );

        });

        document.addEventListener("click", function (event) {

            if (
                !uploadMenu.contains(event.target) &&
                !uploadMenuButton.contains(event.target)
            ) {

                uploadMenu.hidden = true;

                uploadMenuButton.setAttribute(
                    "aria-expanded",
                    "false"
                );

            }

        });
    }

    // =====================================
    // CHOOSE IMAGES
    // =====================================

    if (chooseImage && imageInput) {

        chooseImage.addEventListener("click", function () {

            uploadMenu.hidden = true;

            imageInput.click();

        });
    }

    // =====================================
    // CHOOSE DOCUMENTS
    // =====================================

    if (chooseDocument && documentInput) {

        chooseDocument.addEventListener("click", function () {

            uploadMenu.hidden = true;

            documentInput.click();

        });
    }

    // =====================================
    // ADD ATTACHMENTS
    // =====================================

    function addFiles(files, type) {

        const allowedImages = [
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/gif"
        ];

        const allowedDocuments = [
            "application/pdf",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "text/plain"
        ];

        for (const file of files) {

            if (file.size > 10 * 1024 * 1024) {

                if (analyseMessage) {
                    analyseMessage.textContent =
                        file.name + " exceeds the 10 MB limit.";
                }

                continue;
            }

            if (
                type === "image" &&
                !allowedImages.includes(file.type)
            ) {

                if (analyseMessage) {
                    analyseMessage.textContent =
                        "Unsupported image: " + file.name;
                }

                continue;
            }

            if (
                type === "document" &&
                !allowedDocuments.includes(file.type)
            ) {

                if (analyseMessage) {
                    analyseMessage.textContent =
                        "Unsupported document: " + file.name;
                }

                continue;
            }

            const duplicate = attachments.some(item =>
                item.file.name === file.name &&
                item.file.size === file.size &&
                item.file.lastModified === file.lastModified
            );

            if (duplicate) continue;

            const attachment = {

                file: file,

                type: type,

                url: type === "image"
                    ? URL.createObjectURL(file)
                    : null

            };

            attachments.push(attachment);

        }

        renderAttachments();

    }

    if (imageInput) {

        imageInput.addEventListener("change", function () {

            addFiles(Array.from(this.files), "image");

            this.value = "";

        });
    }

    if (documentInput) {

        documentInput.addEventListener("change", function () {

            addFiles(Array.from(this.files), "document");

            this.value = "";

        });
    }

    // =====================================
    // DISPLAY ATTACHMENT PREVIEWS
    // =====================================

    function renderAttachments() {

        if (!attachmentPreview) return;

        attachmentPreview.innerHTML = "";

        attachments.forEach(function (attachment, index) {

            const card = document.createElement("div");

            card.className = "attachment-card";

            let preview = "";

            if (attachment.type === "image") {

                preview = `
                    <img
                        src="${attachment.url}"
                        alt="${escapeHTML(attachment.file.name)}"
                    >
                `;

            } else {

                const extension = attachment.file.name
                    .split(".")
                    .pop()
                    .toUpperCase();

                preview = `
                    <div class="document-preview">
                        <span>▤</span>
                        <span>${escapeHTML(extension)}</span>
                    </div>
                `;

            }

            card.innerHTML = `

                <button
                    type="button"
                    class="remove-attachment"
                    aria-label="Remove attachment"
                    data-index="${index}"
                >×</button>

                ${preview}

                <span class="attachment-name">
                    ${escapeHTML(attachment.file.name)}
                </span>

            `;

            attachmentPreview.appendChild(card);

        });

        attachmentPreview
            .querySelectorAll(".remove-attachment")
            .forEach(function (button) {

                button.addEventListener("click", function () {

                    const index = Number(this.dataset.index);

                    const removed = attachments[index];

                    if (removed && removed.url) {
                        URL.revokeObjectURL(removed.url);
                    }

                    attachments.splice(index, 1);

                    renderAttachments();

                });

            });

    }

    // =====================================
    // RENDER ANALYSIS RESULT
    // =====================================

    function renderList(items, emptyMessage = "None specified.") {
        const cleaned = Array.isArray(items)
            ? items.map(i => (typeof i === "string" ? i.trim() : "")).filter(Boolean)
            : [];
        if (cleaned.length === 0) {
            return `<p class="muted">${escapeHTML(emptyMessage)}</p>`;
        }
        return `<ul style="margin: 8px 0 16px 20px; line-height: 1.6;">${cleaned.map(i => `<li>${escapeHTML(i)}</li>`).join("")}</ul>`;
    }

    function isValidMeta(value) {
        if (value === null || value === undefined) return false;
        const str = String(value).trim();
        return Boolean(str) && !/^(unknown|null|undefined|n\/a|none)$/i.test(str);
    }

    function formatSourceAttribution(evidence) {
        if (!evidence || typeof evidence !== "object") return "";
        const type = String(evidence.sourceType || "").trim().toLowerCase();
        const file = isValidMeta(evidence.filename || evidence.sourceFile)
            ? String(evidence.filename || evidence.sourceFile).trim()
            : "";
        const page = isValidMeta(evidence.pageNumber)
            ? String(evidence.pageNumber).trim()
            : "";

        if (type === "conversation") {
            return "Client-provided brief";
        }
        if (type === "document") {
            if (file && page) return `${file}, Page ${page}`;
            if (file) return file;
            return page ? `Uploaded document, Page ${page}` : "Uploaded document";
        }
        if (type === "image") {
            return file || "Uploaded image";
        }
        return "";
    }

    function findMatchingEvidence(requirementText, sourceEvidence, classification) {
        if (!Array.isArray(sourceEvidence) || sourceEvidence.length === 0) return null;
        const target = String(requirementText || "").trim().toLowerCase();
        if (!target) return null;

        const scoped = classification
            ? sourceEvidence.filter(e => String(e.classification || "").toUpperCase() === classification)
            : sourceEvidence;

        const exact = scoped.find(e => String(e.requirement || "").trim().toLowerCase() === target);
        if (exact) return exact;

        return scoped.find(e => {
            const req = String(e.requirement || "").trim().toLowerCase();
            return req && (req.includes(target) || target.includes(req));
        }) || null;
    }

    function renderEvidenceList(items, sourceEvidence = [], classification = "", emptyMessage = "None.") {
        const rawList = Array.isArray(items) ? items : [];
        const normalizedItems = rawList
            .map(item => {
                if (typeof item === "string") {
                    const text = item.trim();
                    if (!text) return null;
                    const ev = findMatchingEvidence(text, sourceEvidence, classification);
                    return {
                        requirement: text,
                        quote: ev ? (ev.sourcePhrase || "") : "",
                        sourceLabel: formatSourceAttribution(ev),
                        confidenceNote: ev ? (ev.confidenceNote || "") : ""
                    };
                }
                if (item && typeof item === "object") {
                    const text = String(item.requirement || item.text || "").trim();
                    if (!text) return null;
                    return {
                        requirement: text,
                        quote: String(item.sourcePhrase || item.quote || "").trim(),
                        sourceLabel: formatSourceAttribution(item),
                        confidenceNote: String(item.confidenceNote || "").trim()
                    };
                }
                return null;
            })
            .filter(Boolean);

        if (normalizedItems.length === 0) {
            return `<p class="muted">${escapeHTML(emptyMessage)}</p>`;
        }

        return `<ul style="margin: 8px 0 16px 20px; line-height: 1.6;">${normalizedItems.map(item => `
            <li style="margin-bottom: 8px;">
                <strong>${escapeHTML(item.requirement)}</strong>
                ${item.quote ? `<br><em>"${escapeHTML(item.quote)}"</em>` : ""}
                ${item.sourceLabel ? `<br><small class="muted">Source: ${escapeHTML(item.sourceLabel)}</small>` : ""}
                ${item.confidenceNote ? `<br><small style="color: #f59e0b;">Note: ${escapeHTML(item.confidenceNote)}</small>` : ""}
            </li>
        `).join("")}</ul>`;
    }

    function renderSectionDetails(id, number, title, contentHtml, openByDefault = false) {
        return `
            <details id="${escapeHTML(id)}" ${openByDefault ? "open" : ""} style="margin-bottom: 14px; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; padding: 14px 16px; background: rgba(255,255,255,0.03);">
                <summary style="cursor: pointer; font-weight: 700; font-size: 1.05rem; list-style: none; display: flex; justify-content: space-between; align-items: center;">
                    <span>SECTION ${escapeHTML(number)} – ${escapeHTML(title)}</span>
                    <span class="muted" style="font-size: 0.8rem; font-weight: 500;">Toggle</span>
                </summary>
                <div style="margin-top: 12px; line-height: 1.65;">
                    ${contentHtml}
                </div>
            </details>
        `;
    }

    function renderAnalysisResult(data, container) {
        if (!container) return;

        const handoff = data.developerHandoff || {};
        const bp = data.blueprint || {};
        const hasBlueprint = Boolean(bp && bp.projectOverview && (bp.projectOverview.detailedExplanation || (bp.featuresAndModules && Array.isArray(bp.featuresAndModules.modules) && bp.featuresAndModules.modules.length > 0)));

        const plainBriefText = [
            `PROJECT: ${data.projectTitle || "Untitled Project"}`,
            `READINESS: ${data.implementationReadiness || "N/A"}`,
            `\nOVERVIEW:\n${(bp.projectOverview && bp.projectOverview.detailedExplanation) || data.projectOverview || ""}`,
            `\nOBJECTIVE:\n${data.projectObjective || ""}`,
            `\nFUNCTIONAL REQUIREMENTS:\n${(data.functionalRequirements || []).map(r => `- ${r}`).join("\n")}`,
            `\nPAGES & MODULES:\n${(data.pagesAndModules || []).map(p => `- ${p}`).join("\n")}`,
            `\nCLIENT CLARIFICATION QUESTIONS:\n${(data.clientQuestions || []).map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
            `\nDEVELOPER HANDOFF - SCOPE:\n${handoff.projectScope || ""}`
        ].join("\n");

        if (!hasBlueprint) {
            container.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 18px;">
                    <div>
                        <p class="eyebrow">STRUCTURED PROJECT BRIEF</p>
                        <h2 style="margin: 4px 0;">${escapeHTML(data.projectTitle || "Untitled Project")}</h2>
                        <small class="muted">Readiness: <strong>${escapeHTML(data.implementationReadiness || "Requires clarification")}</strong>${data.providerUsed ? ` • Provider: ${escapeHTML(data.providerUsed)}` : ""}</small>
                    </div>
                    <button type="button" id="copyBriefBtn" class="secondary-btn">Copy Brief</button>
                </div>

                <div id="editableBrief" contenteditable="true" style="outline: none; line-height: 1.6;">
                    <h3>Project Overview</h3>
                    <p>${escapeHTML(data.projectOverview || "Not provided.")}</p>

                    <h3 style="margin-top: 16px;">Business Objective</h3>
                    <p>${escapeHTML(data.projectObjective || "Not provided.")}</p>

                    <h3 style="margin-top: 16px;">Confirmed Requirements (With Evidence)</h3>
                    ${renderEvidenceList(data.confirmed, data.sourceEvidence, "CONFIRMED", "No explicit client requirements identified.")}

                    <h3 style="margin-top: 16px;">Unclear / Contradictory Requirements</h3>
                    ${renderEvidenceList(data.unclear, data.sourceEvidence, "UNCLEAR", "No clear contradictions identified.")}

                    <h3 style="margin-top: 16px;">Missing Information</h3>
                    ${renderList(data.missing, "No missing information identified.")}

                    <h3 style="margin-top: 16px;">Client Clarification Questions</h3>
                    ${renderList(data.clientQuestions, "No additional clarification required.")}

                    <h3 style="margin-top: 16px;">Developer Handoff</h3>
                    <p><strong>Scope:</strong> ${escapeHTML(handoff.projectScope || "Not specified.")}</p>
                    <p><strong>User Workflow:</strong> ${escapeHTML(handoff.userWorkflow || "Not specified.")}</p>
                    <p><strong>Functional Requirements:</strong></p>
                    ${renderList(data.functionalRequirements)}
                    <p><strong>Pages & Modules:</strong></p>
                    ${renderList(data.pagesAndModules)}
                    <p><strong>Deliverables:</strong></p>
                    ${renderList(data.deliverables)}
                    <p><strong>Constraints & Timeline:</strong> ${escapeHTML(data.timeline || "Not specified.")}</p>
                    ${renderList(data.constraints)}

                    <h3 style="margin-top: 16px;">AI Suggestions (Not Client-Confirmed)</h3>
                    ${renderList(data.suggestionsNotConfirmed)}

                    ${Array.isArray(data.limitations) && data.limitations.length > 0 ? `
                        <h3 style="margin-top: 16px;">Processing Warnings & Limitations</h3>
                        ${renderList(data.limitations)}
                    ` : ""}
                </div>
            `;
        } else {
            const ov = bp.projectOverview || {};
            const wf = bp.projectWorkflow || {};
            const roles = Array.isArray(bp.userRoles) ? bp.userRoles : [];
            const fm = bp.featuresAndModules || {};
            const fmModules = Array.isArray(fm.modules) ? fm.modules : [];
            const fmCats = fm.featureCategories || {};
            const tech = bp.technologyStack || {};
            const recStack = tech.recommendedStack || {};
            const dbDesign = bp.databaseDesign || {};
            const uiux = bp.uiUxStructure || {};
            const backend = bp.backendAndApis || {};
            const journeys = Array.isArray(bp.userJourneys) ? bp.userJourneys : [];
            const integrations = bp.integrations || {};
            const sec = bp.security || {};
            const roadmap = Array.isArray(bp.developmentRoadmap) ? bp.developmentRoadmap : [];
            const testing = Array.isArray(bp.testing) ? bp.testing : [];
            const risks = Array.isArray(bp.risks) ? bp.risks : [];
            const cq = bp.clientQuestionsGrouped || {};
            const summary = bp.finalSummary || {};

            const navItems = [
                ["sec-1", "1. Overview"],
                ["sec-2", "2. Workflow"],
                ["sec-3", "3. Roles"],
                ["sec-4", "4. Features"],
                ["sec-5", "5. Tech Stack"],
                ["sec-6", "6. Database"],
                ["sec-7", "7. UI/UX"],
                ["sec-8", "8. Backend/API"],
                ["sec-9", "9. Journeys"],
                ["sec-10", "10. Integrations"],
                ["sec-11", "11. Security"],
                ["sec-12", "12. Roadmap"],
                ["sec-13", "13. Testing"],
                ["sec-14", "14. Risks"],
                ["sec-15", "15. Questions"],
                ["sec-16", "16. Summary"]
            ];

            const sec1Html = `
                <p><strong>Project Name:</strong> ${escapeHTML(ov.projectName || data.projectTitle || "Untitled")}</p>
                <p><strong>Type / Category:</strong> ${escapeHTML(ov.projectType || "Software")} • ${escapeHTML(ov.projectCategory || "Custom")}</p>
                <p><strong>Summary:</strong> ${escapeHTML(ov.oneLineDescription || data.projectOverview || "")}</p>
                <p style="margin-top: 8px;">${escapeHTML(ov.detailedExplanation || data.projectOverview || "")}</p>
                <p style="margin-top: 8px;"><strong>Problem Statement:</strong> ${escapeHTML(ov.problemStatement || "Not specified.")}</p>
                <p><strong>Proposed Solution:</strong> ${escapeHTML(ov.proposedSolution || data.projectObjective || "Not specified.")}</p>
                <p><strong>Business Value:</strong> ${escapeHTML(ov.businessValue || "Not specified.")}</p>
                <p style="margin-top: 8px;"><strong>Objectives:</strong></p>
                ${renderList(ov.objectives)}
                <p><strong>Target Audience:</strong></p>
                ${renderList(ov.targetAudience && ov.targetAudience.length ? ov.targetAudience : data.targetUsers)}
            `;

            const sec2Html = `
                <p>${escapeHTML(wf.summary || handoff.userWorkflow || "End-to-end application workflow.")}</p>
                ${Array.isArray(wf.steps) && wf.steps.length ? `
                    <ol style="margin: 10px 0 14px 20px;">
                        ${wf.steps.map(s => `<li><strong>${escapeHTML(s.actor)}:</strong> ${escapeHTML(s.action)} → <em>${escapeHTML(s.systemResponse)}</em></li>`).join("")}
                    </ol>
                ` : ""}
                ${Array.isArray(wf.roleWorkflows) && wf.roleWorkflows.length ? wf.roleWorkflows.map(rw => `
                    <p><strong>${escapeHTML(rw.role)} Workflow:</strong></p>
                    ${renderList(rw.steps)}
                `).join("") : ""}
            `;

            const sec3Html = roles.length ? roles.map(r => `
                <div style="margin-bottom: 12px; padding: 10px; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
                    <strong>${escapeHTML(r.role)}</strong> — <small class="muted">Dashboard: ${escapeHTML(r.dashboardAccess || "Standard")}</small>
                    <p style="margin-top: 6px;"><strong>Data Permissions:</strong> ${escapeHTML(r.dataPermissions || "Role-scoped")}</p>
                    <p><strong>Responsibilities:</strong></p>${renderList(r.responsibilities)}
                    <p><strong>Allowed Actions:</strong></p>${renderList(r.availableActions)}
                    <p><strong>Restricted Actions:</strong></p>${renderList(r.restrictedActions)}
                </div>
            `).join("") : `<p class="muted">No specific roles identified.</p>`;

            const sec4Html = `
                ${fmModules.length ? `
                    <div style="overflow-x: auto; margin-bottom: 12px;">
                        <table style="width: 100%; border-collapse: collapse; font-size: 0.9rem;">
                            <thead>
                                <tr style="border-bottom: 1px solid rgba(255,255,255,0.2); text-align: left;">
                                    <th style="padding: 8px;">Module</th>
                                    <th style="padding: 8px;">Feature</th>
                                    <th style="padding: 8px;">User</th>
                                    <th style="padding: 8px;">Priority</th>
                                    <th style="padding: 8px;">Classification</th>
                                    <th style="padding: 8px;">Phase</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${fmModules.map(m => `
                                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.08);">
                                        <td style="padding: 8px;">${escapeHTML(m.module)}</td>
                                        <td style="padding: 8px;"><strong>${escapeHTML(m.feature)}</strong><br><small class="muted">${escapeHTML(m.explanation)}</small></td>
                                        <td style="padding: 8px;">${escapeHTML(m.user)}</td>
                                        <td style="padding: 8px;">${escapeHTML(m.priority)}</td>
                                        <td style="padding: 8px;">${escapeHTML(m.classification)}</td>
                                        <td style="padding: 8px;">${escapeHTML(m.developmentPhase)}</td>
                                    </tr>
                                `).join("")}
                            </tbody>
                        </table>
                    </div>
                ` : ""}
                <p><strong>Core Features:</strong></p>${renderList(fmCats.core)}
                <p><strong>Supporting Features:</strong></p>${renderList(fmCats.supporting)}
                <p><strong>AI Recommended Features:</strong></p>${renderList(fmCats.recommended)}
                <p><strong>Advanced / Future Enhancements:</strong></p>${renderList([...(fmCats.advanced || []), ...(fmCats.futureEnhancements || [])])}
            `;

            const sec5Html = `
                <p>${escapeHTML(tech.rationale || "")}</p>
                <ul style="margin: 10px 0 14px 20px;">
                    <li><strong>Frontend:</strong> ${escapeHTML(recStack.frontend || "N/A")}</li>
                    <li><strong>Backend:</strong> ${escapeHTML(recStack.backend || "N/A")}</li>
                    <li><strong>Database:</strong> ${escapeHTML(recStack.database || "N/A")}</li>
                    <li><strong>Authentication:</strong> ${escapeHTML(recStack.authentication || "N/A")}</li>
                    <li><strong>Storage:</strong> ${escapeHTML(recStack.storage || "N/A")}</li>
                    <li><strong>Additional Tools:</strong> ${escapeHTML(recStack.additionalTools || "N/A")}</li>
                    <li><strong>Deployment:</strong> ${escapeHTML(recStack.deployment || "N/A")}</li>
                </ul>
                ${Array.isArray(tech.stackDetails) && tech.stackDetails.length ? tech.stackDetails.map(sd => `
                    <div style="margin-bottom: 10px; padding: 10px; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
                        <strong>${escapeHTML(sd.layer)}: ${escapeHTML(sd.technology)}</strong>
                        <p>${escapeHTML(sd.whatItIs)} — ${escapeHTML(sd.whyRecommended)}</p>
                        <small class="muted">Usage: ${escapeHTML(sd.howUsed)} | Trade-offs: ${escapeHTML(sd.tradeoffs)}</small>
                    </div>
                `).join("") : ""}
                <p><strong>Alternatives:</strong></p>${renderList(tech.alternatives)}
            `;

            const sec6Html = `
                <p>${escapeHTML(dbDesign.approach || "")}</p>
                ${Array.isArray(dbDesign.tables) && dbDesign.tables.length ? dbDesign.tables.map(t => `
                    <div style="margin: 10px 0; padding: 10px; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
                        <strong>${escapeHTML(t.tableName)}</strong> — <small class="muted">${escapeHTML(t.purpose)}</small>
                        <p style="margin-top: 4px;"><small>PK: ${escapeHTML(t.primaryKey)} | Relationships: ${escapeHTML(t.relationships)}</small></p>
                        ${renderList(t.columns)}
                    </div>
                `).join("") : ""}
                <p><strong>Relationships:</strong></p>${renderList(dbDesign.relationshipSummary)}
                <p><strong>Security & Integrity:</strong></p>${renderList(dbDesign.securityAndIntegrity)}
            `;

            const sec7Html = `
                <p><strong>Design Principles:</strong></p>${renderList(uiux.designPrinciples)}
                ${Array.isArray(uiux.pages) && uiux.pages.length ? uiux.pages.map(p => `
                    <div style="margin: 10px 0; padding: 10px; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
                        <strong>${escapeHTML(p.pageName)}</strong> <small class="muted">(Access: ${escapeHTML(p.accessibleBy)})</small>
                        <p>${escapeHTML(p.purpose)}</p>
                        <small class="muted">Flow: ${escapeHTML(p.navigationFlow)}</small>
                        ${renderList(p.components)}
                    </div>
                `).join("") : ""}
            `;

            const sec8Html = `
                <p>${escapeHTML(backend.architectureOverview || "")}</p>
                <p><strong>Auth & Authorization:</strong> ${escapeHTML(backend.authAndAuthorization || "")}</p>
                <p><strong>File Handling:</strong> ${escapeHTML(backend.fileHandling || "")}</p>
                ${Array.isArray(backend.endpoints) && backend.endpoints.length ? `
                    <div style="overflow-x: auto; margin-top: 10px;">
                        <table style="width: 100%; border-collapse: collapse; font-size: 0.9rem;">
                            <thead>
                                <tr style="border-bottom: 1px solid rgba(255,255,255,0.2); text-align: left;">
                                    <th style="padding: 8px;">Method</th>
                                    <th style="padding: 8px;">Endpoint</th>
                                    <th style="padding: 8px;">Purpose</th>
                                    <th style="padding: 8px;">Auth</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${backend.endpoints.map(ep => `
                                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.08);">
                                        <td style="padding: 8px;"><code>${escapeHTML(ep.method)}</code></td>
                                        <td style="padding: 8px;"><code>${escapeHTML(ep.endpoint)}</code></td>
                                        <td style="padding: 8px;">${escapeHTML(ep.purpose)}</td>
                                        <td style="padding: 8px;">${escapeHTML(String(ep.authRequired))}</td>
                                    </tr>
                                `).join("")}
                            </tbody>
                        </table>
                    </div>
                ` : ""}
            `;

            const sec9Html = journeys.length ? journeys.map(j => `
                <p><strong>${escapeHTML(j.title)}</strong> (${escapeHTML(j.role)})</p>
                ${renderList(j.steps)}
            `).join("") : `<p class="muted">No specific user journeys provided.</p>`;

            const sec10Html = `
                <p><strong>Essential Integrations:</strong></p>
                ${renderList((integrations.essential || []).map(i => `${i.service}: ${i.purpose} (${i.functionality})`))}
                <p><strong>Optional Integrations:</strong></p>
                ${renderList((integrations.optional || []).map(i => `${i.service}: ${i.purpose} (${i.functionality})`))}
            `;

            const sec11Html = `
                <ul style="margin: 8px 0 16px 20px;">
                    <li><strong>Authentication:</strong> ${escapeHTML(sec.authentication || "Standard secure auth")}</li>
                    <li><strong>Authorization:</strong> ${escapeHTML(sec.authorization || "Role-based access control")}</li>
                    <li><strong>Data Protection:</strong> ${escapeHTML(sec.dataProtection || "TLS + encrypted storage")}</li>
                    <li><strong>File Upload Security:</strong> ${escapeHTML(sec.fileUploadSecurity || "MIME & size validation")}</li>
                    <li><strong>API Security:</strong> ${escapeHTML(sec.apiSecurity || "Input validation & CORS")}</li>
                    <li><strong>Rate Limiting & Errors:</strong> ${escapeHTML(sec.rateLimitingAndErrors || "Rate limiting + centralized error handler")}</li>
                    <li><strong>Performance & Scalability:</strong> ${escapeHTML(sec.performanceAndScalability || "Indexed queries & caching")}</li>
                    <li><strong>Privacy & Backup:</strong> ${escapeHTML(sec.privacyAndBackup || "Automated backups")}</li>
                </ul>
            `;

            const sec12Html = roadmap.length ? roadmap.map(rm => `
                <div style="margin: 10px 0; padding: 10px; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
                    <strong>${escapeHTML(rm.phase)} – ${escapeHTML(rm.title)}</strong> <small class="muted">(${escapeHTML(rm.priority)} • ${escapeHTML(rm.estimatedDuration)})</small>
                    <p style="margin-top: 6px;"><strong>Tasks:</strong></p>${renderList(rm.tasks)}
                    <p><strong>Deliverables:</strong></p>${renderList(rm.deliverables)}
                </div>
            `).join("") : `<p class="muted">No roadmap phases generated.</p>`;

            const sec13Html = testing.length ? testing.map(t => `
                <p><strong>${escapeHTML(t.category)}</strong></p>
                ${renderList(t.scenarios)}
            `).join("") : `<p class="muted">Standard functional, security, and responsive testing recommended.</p>`;

            const sec14Html = risks.length ? renderList(risks.map(r => `[${r.impact}] ${r.risk} (${r.category}) — Mitigation: ${r.mitigation}`)) : `<p class="muted">No major risks flagged.</p>`;

            const hasGroupedQuestions = [
                ...(cq.business || []),
                ...(cq.functional || []),
                ...(cq.technical || []),
                ...(cq.design || []),
                ...(cq.budgetAndDeployment || [])
            ].some(q => typeof q === "string" && q.trim());

            const sec15Html = hasGroupedQuestions ? `
                ${(cq.business || []).length ? `<p><strong>Business Questions:</strong></p>${renderList(cq.business)}` : ""}
                ${(cq.functional || []).length ? `<p><strong>Functional Questions:</strong></p>${renderList(cq.functional)}` : ""}
                ${(cq.technical || []).length ? `<p><strong>Technical Questions:</strong></p>${renderList(cq.technical)}` : ""}
                ${(cq.design || []).length ? `<p><strong>Design Questions:</strong></p>${renderList(cq.design)}` : ""}
                ${(cq.budgetAndDeployment || []).length ? `<p><strong>Budget & Deployment Questions:</strong></p>${renderList(cq.budgetAndDeployment)}` : ""}
                ${Array.isArray(data.clientQuestions) && data.clientQuestions.length ? `<p><strong>Prioritized Client Questions:</strong></p>${renderList(data.clientQuestions)}` : ""}
            ` : renderList(data.clientQuestions, "No additional clarification required.");

            const sec16Html = `
                <p><strong>What Needs To Be Developed:</strong> ${escapeHTML(summary.whatNeedsToBeDeveloped || "")}</p>
                <p><strong>Recommended Stack:</strong> ${escapeHTML(summary.recommendedStackSummary || "")}</p>
                <p><strong>Database Approach:</strong> ${escapeHTML(summary.databaseApproach || "")}</p>
                <p><strong>MVP Recommendation:</strong> ${escapeHTML(summary.mvpRecommendation || "")}</p>
                <p style="margin-top: 8px;"><strong>Essential Modules:</strong></p>${renderList(summary.essentialModules)}
                <p><strong>Key Decisions Before Development:</strong></p>${renderList(summary.keyDecisions)}
            `;

            const evidenceHtml = `
                <p><strong>Confirmed Requirements (With Source Evidence):</strong></p>
                ${renderEvidenceList(data.confirmed, data.sourceEvidence, "CONFIRMED", "No explicit client requirements identified.")}
                <p><strong>Unclear / Contradictory Requirements:</strong></p>
                ${renderEvidenceList(data.unclear, data.sourceEvidence, "UNCLEAR", "No clear contradictions identified.")}
                <p><strong>Missing Information:</strong></p>
                ${renderList(data.missing, "No missing information identified.")}
                ${Array.isArray(data.limitations) && data.limitations.length ? `<p><strong>Processing Warnings & Limitations:</strong></p>${renderList(data.limitations)}` : ""}
            `;

            container.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 14px;">
                    <div>
                        <p class="eyebrow">BRIEFREADY DEVELOPMENT BLUEPRINT</p>
                        <h2 style="margin: 4px 0;">${escapeHTML(data.projectTitle || ov.projectName || "Untitled Project")}</h2>
                        <small class="muted">Readiness: <strong>${escapeHTML(data.implementationReadiness || "Requires clarification")}</strong>${data.providerUsed ? ` • Provider: ${escapeHTML(data.providerUsed)}` : ""}</small>
                    </div>
                    <button type="button" id="copyBriefBtn" class="secondary-btn">Copy Brief</button>
                </div>

                <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px;">
                    ${navItems.map(([id, label]) => `<a href="#${id}" class="secondary-btn" style="padding: 4px 10px; font-size: 0.78rem; text-decoration: none;">${escapeHTML(label)}</a>`).join("")}
                </div>

                <div id="editableBrief" style="outline: none;">
                    ${renderSectionDetails("sec-1", "1", "PROJECT OVERVIEW", sec1Html, true)}
                    ${renderSectionDetails("sec-ev", "EVIDENCE", "SOURCE EVIDENCE & CLARITY", evidenceHtml, false)}
                    ${renderSectionDetails("sec-2", "2", "HOW THE PROJECT WORKS", sec2Html, false)}
                    ${renderSectionDetails("sec-3", "3", "USER ROLES AND PERMISSIONS", sec3Html, false)}
                    ${renderSectionDetails("sec-4", "4", "COMPLETE FEATURE BREAKDOWN", sec4Html, false)}
                    ${renderSectionDetails("sec-5", "5", "RECOMMENDED TECHNOLOGY STACK", sec5Html, false)}
                    ${renderSectionDetails("sec-6", "6", "DATABASE DESIGN", sec6Html, false)}
                    ${renderSectionDetails("sec-7", "7", "FRONTEND PAGES AND UI/UX REQUIREMENTS", sec7Html, false)}
                    ${renderSectionDetails("sec-8", "8", "BACKEND ARCHITECTURE AND API REQUIREMENTS", sec8Html, false)}
                    ${renderSectionDetails("sec-9", "9", "COMPLETE USER JOURNEYS", sec9Html, false)}
                    ${renderSectionDetails("sec-10", "10", "INTEGRATIONS AND EXTERNAL SERVICES", sec10Html, false)}
                    ${renderSectionDetails("sec-11", "11", "SECURITY AND NON-FUNCTIONAL REQUIREMENTS", sec11Html, false)}
                    ${renderSectionDetails("sec-12", "12", "DEVELOPMENT ROADMAP", sec12Html, false)}
                    ${renderSectionDetails("sec-13", "13", "TESTING REQUIREMENTS", sec13Html, false)}
                    ${renderSectionDetails("sec-14", "14", "POTENTIAL RISKS AND CHALLENGES", sec14Html, false)}
                    ${renderSectionDetails("sec-15", "15", "MISSING INFORMATION AND CLIENT QUESTIONS", sec15Html, false)}
                    ${renderSectionDetails("sec-16", "16", "FINAL PROJECT SUMMARY", sec16Html, false)}
                </div>
            `;
        }

        container.hidden = false;

        const copyBtn = getElement("copyBriefBtn");
        if (copyBtn) {
            copyBtn.addEventListener("click", async function () {
                const editable = getElement("editableBrief");
                const textToCopy = editable ? editable.innerText : plainBriefText;
                try {
                    await navigator.clipboard.writeText(textToCopy);
                    copyBtn.textContent = "Copied!";
                    setTimeout(() => { copyBtn.textContent = "Copy Brief"; }, 2000);
                } catch (err) {
                    copyBtn.textContent = "Copy failed";
                }
            });
        }
    }

    // =====================================
    // PREPARE BRIEF
    // =====================================

    if (analyseForm) {

        analyseForm.addEventListener("submit", async function (event) {

            event.preventDefault();

            if (!isLoggedIn()) {

                updateAnalyseAccess();

                return;
            }

            const conversationElement = getElement("conversation");

            const conversation = conversationElement
                ? conversationElement.value.trim()
                : "";

            if (!conversation && attachments.length === 0) {

                if (analyseMessage) {
                    analyseMessage.textContent =
                        "Please enter a conversation or attach a file.";
                }

                return;
            }

            const formData = new FormData();
            formData.append("conversation", conversation);
            attachments.forEach(function (attachment) {
                formData.append("files", attachment.file);
            });

            const sendButton = getElement("sendButton");
            const resultSection = getElement("analysisResultSection");

            if (sendButton) {
                sendButton.disabled = true;
                sendButton.querySelector("span").textContent = "Preparing...";
            }

            if (analyseMessage) {
                analyseMessage.textContent = "Analysing requirements and attachments...";
            }

            try {
                const res = await fetch(`${API_BASE_URL}/api/analyse`, {
                    method: "POST",
                    credentials: "include",
                    body: formData
                });

                const data = await parseJsonSafely(res);

                if (!data) {
                    if (analyseMessage) {
                        analyseMessage.textContent = "Unexpected server response. Please try again.";
                    }
                    return;
                }

                if (!res.ok || !data.success) {
                    if (analyseMessage) {
                        analyseMessage.textContent = data.error || "Analysis failed. Please try again.";
                    }
                    return;
                }

                if (analyseMessage) {
                    analyseMessage.textContent = "Project brief generated and saved to your history.";
                }

                renderAnalysisResult(data, resultSection);

                // Clear input text and uploaded attachments only after a successful response
                if (conversationElement) {
                    conversationElement.value = "";
                }
                attachments.forEach(function (attachment) {
                    if (attachment.url) {
                        URL.revokeObjectURL(attachment.url);
                    }
                });
                attachments = [];
                renderAttachments();

                if (resultSection) {
                    resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
                }
            } catch (error) {
                if (analyseMessage) {
                    analyseMessage.textContent = "Network error while contacting the analysis server.";
                }
            } finally {
                if (sendButton) {
                    sendButton.disabled = false;
                    sendButton.querySelector("span").textContent = "Prepare Brief";
                }
            }

        });
    }

    // =====================================
    // HISTORY PAGE
    // =====================================

    const historyContainer = getElement("historyContainer");

    if (historyContainer) {
        if (!isLoggedIn()) {
            historyContainer.innerHTML = `
                <p class="muted">Please log in to view your analysis history.</p>
                <p class="form-switch"><a href="login.html">LOGIN TO CONTINUE</a></p>
            `;
        } else {
            try {
                const res = await fetch(`${API_BASE_URL}/api/history`, { credentials: "include" });
                const data = await res.json();

                if (!res.ok || !data.success) {
                    historyContainer.innerHTML = `<p class="muted">${escapeHTML(data.error || "Unable to load history.")}</p>`;
                } else if (!data.items || data.items.length === 0) {
                    historyContainer.innerHTML = `<p class="muted">No analyses saved yet. Start your first analysis!</p>`;
                } else {
                    historyContainer.innerHTML = data.items.map(item => `
                        <div class="profile-item" style="margin-bottom: 14px; padding: 14px; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px;">
                            <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;">
                                <div>
                                    <strong>${escapeHTML(item.projectTitle)}</strong>
                                    <br><small class="muted">${escapeHTML(item.createdAt)} • Provider: ${escapeHTML(item.providerUsed || "N/A")}</small>
                                </div>
                                <div style="display: flex; gap: 8px;">
                                    <button type="button" class="secondary-btn view-history-btn" data-id="${item.id}">View</button>
                                    <button type="button" class="secondary-btn delete-history-btn" data-id="${item.id}">Delete</button>
                                </div>
                            </div>
                        </div>
                    `).join("") + `<div id="historyDetailSection" class="glass-card" hidden style="margin-top: 20px; padding: 20px;"></div>`;

                    historyContainer.querySelectorAll(".view-history-btn").forEach(btn => {
                        btn.addEventListener("click", async function () {
                            const id = this.dataset.id;
                            const detailRes = await fetch(`${API_BASE_URL}/api/history/${id}`, { credentials: "include" });
                            const detailData = await detailRes.json();
                            if (detailRes.ok && detailData.success) {
                                const detailSection = getElement("historyDetailSection");
                                renderAnalysisResult({ ...detailData.item.result, providerUsed: detailData.item.providerUsed }, detailSection);
                                detailSection.scrollIntoView({ behavior: "smooth", block: "start" });
                            }
                        });
                    });

                    historyContainer.querySelectorAll(".delete-history-btn").forEach(btn => {
                        btn.addEventListener("click", async function () {
                            const id = this.dataset.id;
                            const delRes = await fetch(`${API_BASE_URL}/api/history/${id}`, {
                                method: "DELETE",
                                credentials: "include"
                            });
                            if (delRes.ok) {
                                this.closest(".profile-item").remove();
                            }
                        });
                    });
                }
            } catch (err) {
                historyContainer.innerHTML = `<p class="muted">Unable to load history from server.</p>`;
            }
        }
    }

    // =====================================
    // RELEASE TEMPORARY IMAGE PREVIEWS
    // =====================================

    window.addEventListener("beforeunload", function () {

        attachments.forEach(function (attachment) {

            if (attachment.url) {
                URL.revokeObjectURL(attachment.url);
            }

        });

    });

});
