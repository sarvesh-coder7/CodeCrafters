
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
            const res = await fetch("/api/auth/me", { credentials: "include" });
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
            const name = getElement("fullName").value.trim();
            const email = getElement("email").value.trim().toLowerCase();
            const phone = getElement("phone").value.trim();
            const password = getElement("password").value;

            if (!name || !email || !phone) {
                message.textContent = "Please fill in all required fields.";
                return;
            }

            if (password.length < 8) {
                message.textContent = "Password must contain at least 8 characters.";
                return;
            }

            const payload = {
                name,
                email,
                phone,
                password
            };

            message.textContent = "Creating account...";

            try {
                const res = await fetch("/api/auth/register", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify(payload)
                });

                const data = await res.json();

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

            if (!email || !password) {

                message.textContent =
                    "Please enter your email and password.";

                return;
            }

            message.textContent = "Logging in...";

            try {
                const res = await fetch("/api/auth/login", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify({ email, password })
                });

                const data = await res.json();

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
                await fetch("/api/auth/logout", {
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

    function renderList(items) {
        if (!Array.isArray(items) || items.length === 0) {
            return "<p class=\"muted\">None specified.</p>";
        }
        return `<ul style="margin: 8px 0 16px 20px; line-height: 1.6;">${items.map(i => `<li>${escapeHTML(i)}</li>`).join("")}</ul>`;
    }

    function renderEvidenceList(items) {
        if (!Array.isArray(items) || items.length === 0) {
            return "<p class=\"muted\">None.</p>";
        }
        return `<ul style="margin: 8px 0 16px 20px; line-height: 1.6;">${items.map(item => `
            <li style="margin-bottom: 8px;">
                <strong>${escapeHTML(item.requirement)}</strong>
                ${item.quote ? `<br><em>"${escapeHTML(item.quote)}"</em>` : ""}
                <br><small class="muted">Source: ${escapeHTML(item.sourceType || "unknown")}${item.sourceFile ? ` (${escapeHTML(item.sourceFile)})` : ""}${item.pageNumber ? `, Page ${escapeHTML(item.pageNumber)}` : ""}</small>
                ${item.confidenceNote ? `<br><small style="color: #f59e0b;">Note: ${escapeHTML(item.confidenceNote)}</small>` : ""}
            </li>
        `).join("")}</ul>`;
    }

    function renderAnalysisResult(data, container) {
        if (!container) return;

        const handoff = data.developerHandoff || {};
        const plainBriefText = [
            `PROJECT: ${data.projectTitle || "Untitled Project"}`,
            `READINESS: ${data.implementationReadiness || "N/A"}`,
            `\nOVERVIEW:\n${data.projectOverview || ""}`,
            `\nOBJECTIVE:\n${data.projectObjective || ""}`,
            `\nFUNCTIONAL REQUIREMENTS:\n${(data.functionalRequirements || []).map(r => `- ${r}`).join("\n")}`,
            `\nPAGES & MODULES:\n${(data.pagesAndModules || []).map(p => `- ${p}`).join("\n")}`,
            `\nCLIENT CLARIFICATION QUESTIONS:\n${(data.clientQuestions || []).map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
            `\nDEVELOPER HANDOFF - SCOPE:\n${handoff.projectScope || ""}`
        ].join("\n");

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
                ${renderEvidenceList(data.confirmed)}

                <h3 style="margin-top: 16px;">Unclear / Contradictory Requirements</h3>
                ${renderEvidenceList(data.unclear)}

                <h3 style="margin-top: 16px;">Missing Information</h3>
                ${renderList(data.missing)}

                <h3 style="margin-top: 16px;">Client Clarification Questions</h3>
                ${renderList(data.clientQuestions)}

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
                const res = await fetch("/api/analyse", {
                    method: "POST",
                    credentials: "include",
                    body: formData
                });

                const data = await res.json();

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
                const res = await fetch("/api/history", { credentials: "include" });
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
                            const detailRes = await fetch(`/api/history/${id}`, { credentials: "include" });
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
                            const delRes = await fetch(`/api/history/${id}`, {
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
