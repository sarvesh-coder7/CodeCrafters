
let briefExportModulePromise = null;
function loadBriefExportModule() {
    if (!briefExportModulePromise) {
        briefExportModulePromise = import("./services/brief-report-export.js");
    }
    return briefExportModulePromise;
}

const envApiBaseUrl = (import.meta.env && import.meta.env.VITE_API_BASE_URL ? import.meta.env.VITE_API_BASE_URL : "")
    .trim()
    .replace(/\/+$/, "");

const API_BASE_URL = envApiBaseUrl || (window.location.protocol === "file:" ? "http://localhost:5000" : "");

async function parseJsonSafely(res) {
    try {
        return await res.json();
    } catch (_err) {
        return null;
    }
}

function getConnectionErrorMessage() {
    const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1" || window.location.protocol === "file:";
    return isLocal
        ? "Unable to connect to the backend server. Please make sure it is running on port 5000."
        : "Unable to reach the BriefReady server right now. Please try again in a moment.";
}

function getApiErrorMessage(res, data, fallbackMessage) {
    if (!data) {
        if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 500) {
            return getConnectionErrorMessage();
        }
        return `Unexpected server response (HTTP ${res.status}). Please try again.`;
    }
    return data.error || data.message || fallbackMessage;
}

document.addEventListener("DOMContentLoaded", async function () {

    const getElement = id => document.getElementById(id);

    let currentUser = null;
    let currentReport = null;
    let currentHistoryReport = null;

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, character => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        }[character]));
    }

    let authStatus = "unknown";

    function isLoggedIn() {
        return currentUser !== null;
    }

    async function fetchCurrentUser() {
        try {
            const res = await fetch(`${API_BASE_URL}/api/auth/me`, { credentials: "include" });
            if (res.status === 401) {
                currentUser = null;
                authStatus = "expired";
                return null;
            }
            if (!res.ok) {
                currentUser = null;
                authStatus = res.status >= 500 ? "unavailable" : "unauthenticated";
                return null;
            }
            const data = await parseJsonSafely(res);
            currentUser = data && data.success ? data.user : null;
            authStatus = currentUser ? "authenticated" : "unauthenticated";
            return currentUser;
        } catch (err) {
            currentUser = null;
            authStatus = "unavailable";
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
                const heading = loginRequired.querySelector("h1");
                const desc = loginRequired.querySelector("p:not(.eyebrow)");
                if (authStatus === "expired") {
                    if (heading) heading.textContent = "Session Expired";
                    if (desc) desc.textContent = "Your login session has expired or is no longer valid. Please log in again to restore your workspace and continue analyzing briefs.";
                } else if (authStatus === "unavailable") {
                    if (heading) heading.textContent = "Service Temporarily Unavailable";
                    if (desc) desc.textContent = "We could not reach the BriefReady server to verify your session. Please wait a moment and refresh the page, or log in again.";
                } else {
                    if (heading) heading.textContent = "Login Required";
                }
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

    const DEFAULT_AVATAR_URI = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='50' fill='%23f5ebd6'/%3E%3Ccircle cx='50' cy='38' r='16' fill='%238f6720'/%3E%3Cpath d='M22 84c4-16 16-24 28-24s24 8 28 24' fill='%238f6720'/%3E%3C/svg%3E";

    async function performLogout() {
        try {
            await fetch(`${API_BASE_URL}/api/auth/logout`, {
                method: "POST",
                credentials: "include"
            });
        } catch (_err) {
            // ignore network error on logout
        }
        currentUser = null;
        window.location.href = "index.html";
    }

    function updateNavbar() {

        if (!navUser) return;

        const user = currentUser;

        if (user && isLoggedIn()) {

            const photo = user.photo || DEFAULT_AVATAR_URI;
            const displayName = (user.name || user.email || "Profile").split(/\s+/)[0];

            navUser.innerHTML = `
                <a href="profile.html"
                   class="nav-profile-link"
                   title="Open Profile (${escapeHTML(user.name || user.email || "Account")})">
                    <img
                        src="${escapeHTML(photo)}"
                        class="nav-profile-photo"
                        alt="Profile photo"
                    >
                    <span class="nav-profile-label">${escapeHTML(displayName)}</span>
                </a>
                <button type="button" class="nav-logout-button" id="navLogoutBtn" aria-label="Log out">
                    Logout
                </button>
            `;

            const navLogoutBtn = getElement("navLogoutBtn");
            if (navLogoutBtn) {
                navLogoutBtn.addEventListener("click", performLogout);
            }

        } else {

            navUser.innerHTML = `
                <a href="login.html" class="nav-login-button">
                    Login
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
        let navBackdrop = getElement("navBackdrop");
        if (!navBackdrop) {
            navBackdrop = document.createElement("div");
            navBackdrop.id = "navBackdrop";
            navBackdrop.className = "nav-backdrop";
            navBackdrop.setAttribute("aria-hidden", "true");
            const navbar = menuToggle.closest(".navbar");
            if (navbar && navbar.parentNode) {
                navbar.parentNode.insertBefore(navBackdrop, navbar.nextSibling);
            } else {
                document.body.appendChild(navBackdrop);
            }
        }

        function setMobileMenuOpen(isOpen) {
            const nextState = Boolean(isOpen);
            navLinks.classList.toggle("open", nextState);
            navBackdrop.classList.toggle("open", nextState);
            document.documentElement.classList.toggle("nav-menu-open", nextState);
            document.body.classList.toggle("nav-menu-open", nextState);
            menuToggle.setAttribute("aria-expanded", nextState ? "true" : "false");
            menuToggle.setAttribute("aria-label", nextState ? "Close navigation" : "Toggle navigation");
            menuToggle.textContent = nextState ? "✕" : "☰";
        }

        menuToggle.setAttribute("aria-controls", "navLinks");
        setMobileMenuOpen(false);

        menuToggle.addEventListener("click", function () {
            setMobileMenuOpen(!navLinks.classList.contains("open"));
        });

        navBackdrop.addEventListener("click", function () {
            setMobileMenuOpen(false);
        });

        navLinks.querySelectorAll("a").forEach(link => {

            const href = link.getAttribute("href");

            if (href === currentPage) {
                link.classList.add("active");
                link.setAttribute("aria-current", "page");
            } else {
                link.classList.remove("active");
                link.removeAttribute("aria-current");
            }

            link.addEventListener("click", function () {
                setMobileMenuOpen(false);
            });

        });

        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && navLinks.classList.contains("open")) {
                setMobileMenuOpen(false);
                menuToggle.focus();
            }
        });

        window.addEventListener("resize", function () {
            if (window.innerWidth > 840 && navLinks.classList.contains("open")) {
                setMobileMenuOpen(false);
            }
        });
    }

    // =====================================
    // ANALYSE NAVIGATION
    // =====================================

    document.querySelectorAll('a[href="analysepage.html"]')
        .forEach(link => {

            link.addEventListener("click", function (event) {

                if (!isLoggedIn()) {

                    event.preventDefault();

                    window.location.href = "login.html?redirect=analysepage.html";
                }

            });

        });

    function resolveLoginRedirectDestination() {
        const params = new URLSearchParams(window.location.search);
        const redirectPage = String(params.get("redirect") || "").trim();
        const allowedTargets = ["analysepage.html", "history.html", "profile.html"];
        return allowedTargets.includes(redirectPage) ? redirectPage : "profile.html";
    }

    // =====================================
    // OTP HELPERS (REGISTRATION & LOGIN)
    // =====================================

    function setupOtpInputs(container, onSubmitTrigger) {
        if (!container) {
            return {
                getValue: () => "",
                clear: () => {},
                focusFirst: () => {}
            };
        }

        const inputs = Array.from(container.querySelectorAll(".otp-digit"));

        inputs.forEach((input, idx) => {
            input.addEventListener("input", () => {
                const digit = input.value.replace(/\D/g, "").slice(-1);
                input.value = digit;
                if (digit && idx < inputs.length - 1) {
                    inputs[idx + 1].focus();
                }
            });

            input.addEventListener("keydown", (event) => {
                if (event.key === "Backspace" && !input.value && idx > 0) {
                    inputs[idx - 1].value = "";
                    inputs[idx - 1].focus();
                    event.preventDefault();
                } else if (event.key === "ArrowLeft" && idx > 0) {
                    inputs[idx - 1].focus();
                    event.preventDefault();
                } else if (event.key === "ArrowRight" && idx < inputs.length - 1) {
                    inputs[idx + 1].focus();
                    event.preventDefault();
                } else if (event.key === "Enter" && typeof onSubmitTrigger === "function") {
                    const code = inputs.map(i => i.value).join("");
                    if (code.length === 6) {
                        onSubmitTrigger();
                    }
                }
            });

            input.addEventListener("paste", (event) => {
                const pasted = (event.clipboardData || window.clipboardData)?.getData("text") || "";
                const digits = pasted.replace(/\D/g, "").slice(0, inputs.length);
                if (!digits) return;
                event.preventDefault();
                inputs.forEach((box, boxIdx) => {
                    box.value = digits[boxIdx] || "";
                });
                const nextIdx = Math.min(digits.length, inputs.length - 1);
                inputs[nextIdx].focus();
            });
        });

        return {
            getValue: () => inputs.map(i => i.value.trim()).join(""),
            clear: () => inputs.forEach(i => { i.value = ""; }),
            focusFirst: () => { if (inputs[0]) inputs[0].focus(); }
        };
    }

    function createOtpTimerController(timerEl, resendBtn, onExpire) {
        let expiryInterval = null;
        let cooldownInterval = null;

        function formatSeconds(total) {
            const mins = String(Math.floor(total / 60)).padStart(2, "0");
            const secs = String(total % 60).padStart(2, "0");
            return `${mins}:${secs}`;
        }

        function stop() {
            if (expiryInterval) clearInterval(expiryInterval);
            if (cooldownInterval) clearInterval(cooldownInterval);
            expiryInterval = null;
            cooldownInterval = null;
        }

        function start(expiresInSeconds = 300, resendCooldownSeconds = 60) {
            stop();
            let remainingExpiry = Math.max(0, Number(expiresInSeconds) || 300);
            let remainingCooldown = Math.max(0, Number(resendCooldownSeconds) || 60);

            const renderExpiry = () => {
                if (!timerEl) return;
                if (remainingExpiry <= 0) {
                    timerEl.textContent = "Verification code expired. Please resend OTP.";
                    if (typeof onExpire === "function") onExpire();
                } else {
                    timerEl.textContent = `Code expires in ${formatSeconds(remainingExpiry)}`;
                }
            };

            const renderCooldown = () => {
                if (!resendBtn) return;
                if (remainingCooldown <= 0) {
                    resendBtn.disabled = false;
                    resendBtn.textContent = "Resend OTP";
                } else {
                    resendBtn.disabled = true;
                    resendBtn.textContent = `Resend OTP (${remainingCooldown}s)`;
                }
            };

            renderExpiry();
            renderCooldown();

            expiryInterval = setInterval(() => {
                remainingExpiry -= 1;
                renderExpiry();
                if (remainingExpiry <= 0) {
                    clearInterval(expiryInterval);
                    expiryInterval = null;
                }
            }, 1000);

            if (remainingCooldown > 0) {
                cooldownInterval = setInterval(() => {
                    remainingCooldown -= 1;
                    renderCooldown();
                    if (remainingCooldown <= 0) {
                        clearInterval(cooldownInterval);
                        cooldownInterval = null;
                    }
                }, 1000);
            }
        }

        return { start, stop };
    }

    // =====================================
    // REGISTRATION
    // =====================================

    const registrationForm = getElement("registrationForm");
    const registrationOtpSection = getElement("registrationOtpSection");

    if (registrationForm) {

        let pendingRegState = { challengeId: "", email: "" };
        let isSubmittingReg = false;
        let isVerifyingRegOtp = false;
        const verifyRegBtn = getElement("verifyRegOtpBtn");
        const resendRegBtn = getElement("resendRegOtpBtn");
        const changeRegBtn = getElement("changeRegEmailBtn");
        const regOtpMessage = getElement("regOtpMessage");
        const regOtpEmailDisplay = getElement("regOtpEmailDisplay");
        const regOtpTimerEl = getElement("regOtpTimer");

        const regOtpInputs = setupOtpInputs(getElement("regOtpInputs"), () => {
            if (verifyRegBtn && !verifyRegBtn.disabled) verifyRegBtn.click();
        });

        const regTimers = createOtpTimerController(regOtpTimerEl, resendRegBtn);

        registrationForm.addEventListener("submit", async function (event) {

            event.preventDefault();
            if (isSubmittingReg) return;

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

            message.textContent = "Sending verification code...";
            isSubmittingReg = true;
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.dataset.originalText = submitBtn.textContent;
                submitBtn.textContent = "SENDING OTP...";
            }

            try {
                const res = await fetch(`${API_BASE_URL}/api/auth/register`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify(payload)
                });

                const data = await parseJsonSafely(res);

                if (!data || !res.ok || !data.success) {
                    message.textContent = getApiErrorMessage(res, data, "Registration failed.");
                    return;
                }

                if (data.requiresOtp && registrationOtpSection) {
                    const otpData = data.data || {};
                    pendingRegState = {
                        challengeId: otpData.challengeId || "",
                        email: otpData.email || email
                    };
                    if (regOtpEmailDisplay) regOtpEmailDisplay.textContent = pendingRegState.email;
                    if (regOtpMessage) regOtpMessage.textContent = "";
                    regOtpInputs.clear();
                    registrationForm.hidden = true;
                    registrationOtpSection.hidden = false;
                    regTimers.start(otpData.expiresInSeconds, otpData.resendCooldownSeconds);
                    regOtpInputs.focusFirst();
                    return;
                }

                message.textContent = "Your account has been created successfully!";
                setTimeout(function () {
                    window.location.href = "login.html";
                }, 800);
            } catch (error) {
                message.textContent = getConnectionErrorMessage();
            } finally {
                isSubmittingReg = false;
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || "CREATE ACCOUNT";
                }
            }

        });

        if (verifyRegBtn) {
            verifyRegBtn.addEventListener("click", async function () {
                if (isVerifyingRegOtp) return;
                const otp = regOtpInputs.getValue();
                if (!/^\d{6}$/.test(otp)) {
                    if (regOtpMessage) regOtpMessage.textContent = "Please enter the 6-digit verification code.";
                    return;
                }

                isVerifyingRegOtp = true;
                verifyRegBtn.disabled = true;
                verifyRegBtn.textContent = "VERIFYING...";
                if (regOtpMessage) regOtpMessage.textContent = "Verifying your email...";

                try {
                    const res = await fetch(`${API_BASE_URL}/api/auth/verify-registration-otp`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify({
                            challengeId: pendingRegState.challengeId,
                            email: pendingRegState.email,
                            otp
                        })
                    });

                    const data = await parseJsonSafely(res);
                    if (!data || !res.ok || !data.success) {
                        if (regOtpMessage) regOtpMessage.textContent = getApiErrorMessage(res, data, "Verification failed.");
                        return;
                    }

                    regTimers.stop();
                    currentUser = data.user || (data.data && data.data.user) || null;
                    updateNavbar();
                    if (regOtpMessage) regOtpMessage.textContent = "Your account has been created! Opening dashboard...";
                    setTimeout(function () {
                        window.location.href = "analysepage.html";
                    }, 900);
                } catch (_err) {
                    if (regOtpMessage) regOtpMessage.textContent = getConnectionErrorMessage();
                } finally {
                    isVerifyingRegOtp = false;
                    verifyRegBtn.disabled = false;
                    verifyRegBtn.textContent = "VERIFY EMAIL";
                }
            });
        }

        if (resendRegBtn) {
            resendRegBtn.addEventListener("click", async function () {
                resendRegBtn.disabled = true;
                if (regOtpMessage) regOtpMessage.textContent = "Sending a new verification code...";

                try {
                    const res = await fetch(`${API_BASE_URL}/api/auth/resend-registration-otp`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify({
                            challengeId: pendingRegState.challengeId,
                            email: pendingRegState.email
                        })
                    });

                    const data = await parseJsonSafely(res);
                    if (!data || !res.ok || !data.success) {
                        if (regOtpMessage) regOtpMessage.textContent = (data && (data.error || data.message)) || "Could not resend verification code.";
                        resendRegBtn.disabled = false;
                        return;
                    }

                    const otpData = data.data || {};
                    pendingRegState.challengeId = otpData.challengeId || pendingRegState.challengeId;
                    regOtpInputs.clear();
                    regOtpInputs.focusFirst();
                    regTimers.start(otpData.expiresInSeconds, otpData.resendCooldownSeconds);
                    if (regOtpMessage) regOtpMessage.textContent = "A new 6-digit verification code has been sent.";
                } catch (_err) {
                    if (regOtpMessage) regOtpMessage.textContent = getConnectionErrorMessage();
                    resendRegBtn.disabled = false;
                }
            });
        }

        if (changeRegBtn) {
            changeRegBtn.addEventListener("click", function () {
                regTimers.stop();
                regOtpInputs.clear();
                if (regOtpMessage) regOtpMessage.textContent = "";
                if (registrationOtpSection) registrationOtpSection.hidden = true;
                registrationForm.hidden = false;
                const emailInput = getElement("email");
                if (emailInput) emailInput.focus();
            });
        }
    }

    // =====================================
    // LOGIN
    // =====================================

    const loginForm = getElement("loginForm");
    const loginOtpSection = getElement("loginOtpSection");

    if (loginForm) {

        let pendingLoginState = { challengeId: "", email: "" };
        let isSubmittingLogin = false;
        let isVerifyingLoginOtp = false;
        const verifyLoginBtn = getElement("verifyLoginOtpBtn");
        const resendLoginBtn = getElement("resendLoginOtpBtn");
        const changeLoginBtn = getElement("changeLoginAccountBtn");
        const loginOtpMessage = getElement("loginOtpMessage");
        const loginOtpEmailDisplay = getElement("loginOtpEmailDisplay");
        const loginOtpTimerEl = getElement("loginOtpTimer");

        const loginOtpInputs = setupOtpInputs(getElement("loginOtpInputs"), () => {
            if (verifyLoginBtn && !verifyLoginBtn.disabled) verifyLoginBtn.click();
        });

        const loginTimers = createOtpTimerController(loginOtpTimerEl, resendLoginBtn);

        loginForm.addEventListener("submit", async function (event) {

            event.preventDefault();
            if (isSubmittingLogin) return;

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

            message.textContent = "Verifying credentials & sending code...";
            isSubmittingLogin = true;
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.dataset.originalText = submitBtn.textContent;
                submitBtn.textContent = "VERIFYING...";
            }

            try {
                const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify({ email, password })
                });

                const data = await parseJsonSafely(res);

                if (!data || !res.ok || !data.success) {
                    message.textContent = getApiErrorMessage(res, data, "Invalid email or password.");
                    return;
                }

                if (data.requiresOtp && loginOtpSection) {
                    const otpData = data.data || {};
                    pendingLoginState = {
                        challengeId: otpData.challengeId || "",
                        email: otpData.email || email
                    };
                    if (loginOtpEmailDisplay) loginOtpEmailDisplay.textContent = pendingLoginState.email;
                    if (loginOtpMessage) loginOtpMessage.textContent = "";
                    loginOtpInputs.clear();
                    loginForm.hidden = true;
                    loginOtpSection.hidden = false;
                    loginTimers.start(otpData.expiresInSeconds, otpData.resendCooldownSeconds);
                    loginOtpInputs.focusFirst();
                    return;
                }

                currentUser = data.user;
                message.textContent = "Login successful! Redirecting...";
                updateNavbar();

                const destination = resolveLoginRedirectDestination();

                setTimeout(function () {
                    window.location.href = destination;
                }, 500);
            } catch (error) {
                message.textContent = getConnectionErrorMessage();
            } finally {
                isSubmittingLogin = false;
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || "LOGIN";
                }
            }

        });

        if (verifyLoginBtn) {
            verifyLoginBtn.addEventListener("click", async function () {
                if (isVerifyingLoginOtp) return;
                const otp = loginOtpInputs.getValue();
                if (!/^\d{6}$/.test(otp)) {
                    if (loginOtpMessage) loginOtpMessage.textContent = "Please enter the 6-digit login verification code.";
                    return;
                }

                isVerifyingLoginOtp = true;
                verifyLoginBtn.disabled = true;
                verifyLoginBtn.textContent = "VERIFYING...";
                if (loginOtpMessage) loginOtpMessage.textContent = "Completing sign-in...";

                try {
                    const res = await fetch(`${API_BASE_URL}/api/auth/verify-login-otp`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify({
                            challengeId: pendingLoginState.challengeId,
                            email: pendingLoginState.email,
                            otp
                        })
                    });

                    const data = await parseJsonSafely(res);
                    if (!data || !res.ok || !data.success) {
                        if (loginOtpMessage) loginOtpMessage.textContent = getApiErrorMessage(res, data, "Verification failed.");
                        return;
                    }

                    loginTimers.stop();
                    currentUser = data.user || (data.data && data.data.user);
                    if (loginOtpMessage) loginOtpMessage.textContent = "Login successful! Redirecting...";
                    updateNavbar();

                    const destination = resolveLoginRedirectDestination();

                    setTimeout(function () {
                        window.location.href = destination;
                    }, 600);
                } catch (_err) {
                    if (loginOtpMessage) loginOtpMessage.textContent = "Unable to connect to the server. Please try again.";
                } finally {
                    isVerifyingLoginOtp = false;
                    verifyLoginBtn.disabled = false;
                    verifyLoginBtn.textContent = "VERIFY & LOGIN";
                }
            });
        }

        if (resendLoginBtn) {
            resendLoginBtn.addEventListener("click", async function () {
                resendLoginBtn.disabled = true;
                if (loginOtpMessage) loginOtpMessage.textContent = "Sending a new login verification code...";

                try {
                    const res = await fetch(`${API_BASE_URL}/api/auth/resend-login-otp`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify({
                            challengeId: pendingLoginState.challengeId,
                            email: pendingLoginState.email
                        })
                    });

                    const data = await parseJsonSafely(res);
                    if (!data || !res.ok || !data.success) {
                        if (loginOtpMessage) loginOtpMessage.textContent = (data && (data.error || data.message)) || "Could not resend login verification code.";
                        resendLoginBtn.disabled = false;
                        return;
                    }

                    const otpData = data.data || {};
                    pendingLoginState.challengeId = otpData.challengeId || pendingLoginState.challengeId;
                    loginOtpInputs.clear();
                    loginOtpInputs.focusFirst();
                    loginTimers.start(otpData.expiresInSeconds, otpData.resendCooldownSeconds);
                    if (loginOtpMessage) loginOtpMessage.textContent = "A new 6-digit login verification code has been sent.";
                } catch (_err) {
                    if (loginOtpMessage) loginOtpMessage.textContent = "Unable to connect to the server. Please try again.";
                    resendLoginBtn.disabled = false;
                }
            });
        }

        if (changeLoginBtn) {
            changeLoginBtn.addEventListener("click", function () {
                loginTimers.stop();
                loginOtpInputs.clear();
                if (loginOtpMessage) loginOtpMessage.textContent = "";
                if (loginOtpSection) loginOtpSection.hidden = true;
                loginForm.hidden = false;
                const emailInput = getElement("loginEmail");
                if (emailInput) emailInput.focus();
            });
        }

        const judgeDemoPanel = getElement("judgeDemoPanel");
        const demoEmailValue = getElement("demoAccountEmailValue");
        const demoPasswordValue = getElement("demoAccountPasswordValue");
        const copyDemoEmailBtn = getElement("copyDemoEmailBtn");
        const copyDemoPasswordBtn = getElement("copyDemoPasswordBtn");
        const copyDemoCredsBtn = getElement("copyDemoCredentialsBtn");
        const tryDemoBtn = getElement("tryDemoBtn");
        const judgeDemoMessage = getElement("judgeDemoMessage");

        async function copyDemoField(text, triggerBtn, originalLabel, feedbackMsg) {
            if (!text) return;
            try {
                const mod = await loadBriefExportModule();
                await mod.copyTextWithFallback(text);
            } catch (_err) {
                if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                    await navigator.clipboard.writeText(text);
                } else {
                    const ta = document.createElement("textarea");
                    ta.value = text;
                    ta.setAttribute("readonly", "");
                    ta.style.position = "fixed";
                    ta.style.opacity = "0";
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand("copy");
                    document.body.removeChild(ta);
                }
            }
            if (judgeDemoMessage) judgeDemoMessage.textContent = feedbackMsg;
            if (triggerBtn) {
                triggerBtn.textContent = "Copied!";
                setTimeout(() => { triggerBtn.textContent = originalLabel; }, 1800);
            }
        }

        if (judgeDemoPanel) {
            (async () => {
                try {
                    const cfgRes = await fetch(`${API_BASE_URL}/api/auth/demo-config`, { credentials: "include" });
                    const cfgData = await parseJsonSafely(cfgRes);
                    if (!cfgRes.ok || !cfgData?.success || !cfgData.enabled || !cfgData.email || !cfgData.password) {
                        judgeDemoPanel.hidden = true;
                        return;
                    }

                    const demoEmail = cfgData.email;
                    const demoPassword = cfgData.password;
                    if (demoEmailValue) demoEmailValue.textContent = demoEmail;
                    if (demoPasswordValue) demoPasswordValue.textContent = demoPassword;
                    judgeDemoPanel.hidden = false;

                    copyDemoEmailBtn?.addEventListener("click", () => {
                        copyDemoField(demoEmail, copyDemoEmailBtn, "Copy", "Demo email copied to clipboard.").catch(() => {});
                    });
                    copyDemoPasswordBtn?.addEventListener("click", () => {
                        copyDemoField(demoPassword, copyDemoPasswordBtn, "Copy", "Demo password copied to clipboard.").catch(() => {});
                    });
                    copyDemoCredsBtn?.addEventListener("click", () => {
                        copyDemoField(`Email: ${demoEmail}\nPassword: ${demoPassword}`, copyDemoCredsBtn, "Copy Demo Credentials", "Demo email and password copied to clipboard.").catch(() => {});
                    });

                    let isDemoLoggingIn = false;
                    tryDemoBtn?.addEventListener("click", async () => {
                        if (isDemoLoggingIn) return;
                        isDemoLoggingIn = true;
                        tryDemoBtn.disabled = true;
                        tryDemoBtn.textContent = "SIGNING IN TO DEMO...";
                        if (judgeDemoMessage) judgeDemoMessage.textContent = "Signing into isolated Judge Demo workspace...";

                        try {
                            const demoRes = await fetch(`${API_BASE_URL}/api/auth/demo-login`, {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                credentials: "include",
                                body: JSON.stringify({ email: demoEmail, password: demoPassword })
                            });
                            const demoData = await parseJsonSafely(demoRes);
                            if (!demoRes.ok || !demoData?.success || !demoData.user) {
                                if (judgeDemoMessage) {
                                    judgeDemoMessage.textContent = getApiErrorMessage(demoRes, demoData, "Unable to sign in with the Judge Demo account.");
                                }
                                return;
                            }

                            currentUser = demoData.user;
                            updateNavbar();
                            if (judgeDemoMessage) judgeDemoMessage.textContent = "Demo account ready! Redirecting to workspace...";

                            const explicitRedirect = new URLSearchParams(window.location.search).get("redirect");
                            let destination = explicitRedirect ? resolveLoginRedirectDestination() : "analysepage.html";
                            const convId = demoData.demo?.conversationId;
                            if (convId && destination.endsWith("analysepage.html")) {
                                destination = `${destination}?chat=${encodeURIComponent(convId)}`;
                            }
                            setTimeout(() => {
                                window.location.href = destination;
                            }, 350);
                        } catch (_err) {
                            if (judgeDemoMessage) judgeDemoMessage.textContent = getConnectionErrorMessage();
                        } finally {
                            isDemoLoggingIn = false;
                            tryDemoBtn.disabled = false;
                            tryDemoBtn.textContent = "Try Demo Account";
                        }
                    });
                } catch (_err) {
                    judgeDemoPanel.hidden = true;
                }
            })();
        }
    }

    // =====================================
    // PROFILE DISPLAY, EDIT & ACCOUNT DELETE
    // =====================================

    const profileDetails = getElement("profileDetails");

    if (profileDetails) {
        const profileStatus = getElement("profileStatus");
        const profileEditForm = getElement("profileEditForm");
        const editProfileBtn = getElement("editProfileBtn");
        const cancelProfileEditBtn = getElement("cancelProfileEditBtn");
        const saveProfileBtn = getElement("saveProfileBtn");
        const logoutButton = getElement("logoutButton");
        const deleteAccountBtn = getElement("deleteAccountBtn");
        const deleteAccountConfirmPanel = getElement("deleteAccountConfirmPanel");
        const confirmDeleteAccountBtn = getElement("confirmDeleteAccountBtn");
        const cancelDeleteAccountBtn = getElement("cancelDeleteAccountBtn");

        const setProfileStatus = (msg = "") => {
            if (!profileStatus) return;
            profileStatus.textContent = msg;
            profileStatus.hidden = !msg;
        };

        const renderProfileView = (profileUser) => {
            const photo = profileUser.photo || DEFAULT_AVATAR_URI;
            const fields = [
                ["Full Name", profileUser.name || profileUser.full_name],
                ["Email Address", profileUser.email],
                ["Phone Number", profileUser.phone],
                ["Date of Birth", profileUser.dob],
                ["Gender", profileUser.gender],
                ["College / Organization", profileUser.college],
                ["Department", profileUser.department],
                ["Year of Study / Role", profileUser.year],
                ["Address", profileUser.address]
            ];

            profileDetails.innerHTML = `
                <img
                    src="${escapeHTML(photo)}"
                    class="profile-photo-large"
                    alt="Profile Photo"
                >
                <div class="profile-details">
                    ${fields.map(([label, value]) => `
                        <div class="profile-item">
                            <label>${escapeHTML(label)}</label>
                            <p>${escapeHTML(value || "Not provided")}</p>
                        </div>
                    `).join("")}
                </div>
            `;
        };

        if (!isLoggedIn()) {
            if (authStatus === "unavailable") {
                profileDetails.innerHTML = `
                    <p class="muted">We could not reach the BriefReady server to verify your session. Please wait a moment and reload the page.</p>
                    <p class="form-switch"><a href="profile.html">RETRY PROFILE</a></p>
                `;
            } else {
                const headingNote = authStatus === "expired"
                    ? "Your session has expired. Please log in again to view your profile."
                    : "Please login to view your profile.";
                profileDetails.innerHTML = `
                    <p class="muted">${escapeHTML(headingNote)}</p>
                    <p class="form-switch"><a href="login.html?redirect=profile.html">LOGIN TO CONTINUE</a></p>
                `;
            }
            if (logoutButton) logoutButton.hidden = true;
            if (editProfileBtn) editProfileBtn.hidden = true;
            if (deleteAccountBtn) deleteAccountBtn.hidden = true;
        } else {
            let activeProfile = currentUser;
            renderProfileView(activeProfile);
            if (logoutButton) {
                logoutButton.hidden = false;
                logoutButton.textContent = "Log Out";
            }
            const applyDemoProfileLock = (profileObj) => {
                const demoLocked = Boolean(profileObj?.isDemo);
                if (editProfileBtn) editProfileBtn.hidden = demoLocked;
                if (deleteAccountBtn) deleteAccountBtn.hidden = demoLocked;
                if (demoLocked) {
                    setProfileStatus("Judge Demo Account (Read-Only Identity): profile editing, password changes, and account deletion are disabled for shared evaluation safety.");
                }
            };
            applyDemoProfileLock(activeProfile);

            // Load authoritative profile from backend database (/api/users/me)
            try {
                const pRes = await fetch(`${API_BASE_URL}/api/users/me`, { credentials: "include" });
                const pData = await parseJsonSafely(pRes);
                if (pRes.ok && pData?.success && pData.user) {
                    activeProfile = pData.user;
                    currentUser = { ...currentUser, ...activeProfile };
                    updateNavbar();
                    renderProfileView(activeProfile);
                    applyDemoProfileLock(activeProfile);
                } else if (pRes.status === 503) {
                    setProfileStatus(pData?.error || pData?.message || "Database temporarily unavailable while loading full profile.");
                }
            } catch (_err) {
                setProfileStatus("Showing cached session info; server could not be reached for latest profile updates.");
            }

            if (editProfileBtn && profileEditForm) {
                editProfileBtn.addEventListener("click", () => {
                    setProfileStatus("");
                    if (deleteAccountConfirmPanel) deleteAccountConfirmPanel.hidden = true;
                    getElement("profileEditName").value = activeProfile.name || activeProfile.full_name || "";
                    getElement("profileEditPhone").value = activeProfile.phone || "";
                    getElement("profileEditDob").value = activeProfile.dob || "";
                    getElement("profileEditGender").value = activeProfile.gender || "";
                    getElement("profileEditCollege").value = activeProfile.college || "";
                    getElement("profileEditDepartment").value = activeProfile.department || "";
                    getElement("profileEditYear").value = activeProfile.year || "";
                    getElement("profileEditAddress").value = activeProfile.address || "";
                    profileDetails.hidden = true;
                    profileEditForm.hidden = false;
                    editProfileBtn.hidden = true;
                    getElement("profileEditName").focus();
                });
            }

            if (cancelProfileEditBtn && profileEditForm) {
                cancelProfileEditBtn.addEventListener("click", () => {
                    profileEditForm.hidden = true;
                    profileDetails.hidden = false;
                    if (editProfileBtn) editProfileBtn.hidden = false;
                    setProfileStatus("");
                });
            }

            let isSavingProfile = false;
            if (profileEditForm) {
                profileEditForm.addEventListener("submit", async (e) => {
                    e.preventDefault();
                    if (isSavingProfile) return;

                    const nameVal = getElement("profileEditName").value.trim();
                    const phoneVal = getElement("profileEditPhone").value.trim();
                    if (!nameVal) {
                        setProfileStatus("Full name cannot be empty.");
                        return;
                    }
                    if (phoneVal && (!/^[+\d\s().-]+$/.test(phoneVal) || phoneVal.replace(/\D/g, "").length < 7)) {
                        setProfileStatus("Please enter a valid phone number.");
                        return;
                    }

                    isSavingProfile = true;
                    if (saveProfileBtn) {
                        saveProfileBtn.disabled = true;
                        saveProfileBtn.textContent = "Saving...";
                    }
                    setProfileStatus("Saving profile changes...");

                    try {
                        const res = await fetch(`${API_BASE_URL}/api/users/me`, {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify({
                                full_name: nameVal,
                                phone: phoneVal,
                                dob: getElement("profileEditDob").value.trim(),
                                gender: getElement("profileEditGender").value.trim(),
                                college: getElement("profileEditCollege").value.trim(),
                                department: getElement("profileEditDepartment").value.trim(),
                                year: getElement("profileEditYear").value.trim(),
                                address: getElement("profileEditAddress").value.trim()
                            })
                        });
                        const data = await parseJsonSafely(res);
                        if (!res.ok || !data?.success || !data.user) {
                            setProfileStatus(getApiErrorMessage(res, data, "Unable to save profile updates."));
                            return;
                        }
                        activeProfile = data.user;
                        currentUser = { ...currentUser, ...activeProfile };
                        updateNavbar();
                        renderProfileView(activeProfile);
                        profileEditForm.hidden = true;
                        profileDetails.hidden = false;
                        if (editProfileBtn) editProfileBtn.hidden = false;
                        setProfileStatus("Profile updated successfully.");
                    } catch (_err) {
                        setProfileStatus(getConnectionErrorMessage());
                    } finally {
                        isSavingProfile = false;
                        if (saveProfileBtn) {
                            saveProfileBtn.disabled = false;
                            saveProfileBtn.textContent = "Save Profile";
                        }
                    }
                });
            }

            if (deleteAccountBtn && deleteAccountConfirmPanel) {
                deleteAccountBtn.addEventListener("click", () => {
                    deleteAccountConfirmPanel.hidden = false;
                    setProfileStatus("");
                });
            }

            if (cancelDeleteAccountBtn && deleteAccountConfirmPanel) {
                cancelDeleteAccountBtn.addEventListener("click", () => {
                    deleteAccountConfirmPanel.hidden = true;
                });
            }

            let isDeletingAccount = false;
            if (confirmDeleteAccountBtn) {
                confirmDeleteAccountBtn.addEventListener("click", async () => {
                    if (isDeletingAccount) return;
                    isDeletingAccount = true;
                    confirmDeleteAccountBtn.disabled = true;
                    confirmDeleteAccountBtn.textContent = "Deleting...";
                    setProfileStatus("Deleting your account and all saved records...");
                    try {
                        const res = await fetch(`${API_BASE_URL}/api/users/me`, {
                            method: "DELETE",
                            credentials: "include"
                        });
                        const data = await parseJsonSafely(res);
                        if (!res.ok || !data?.success) {
                            setProfileStatus(getApiErrorMessage(res, data, "Unable to delete account."));
                            confirmDeleteAccountBtn.disabled = false;
                            confirmDeleteAccountBtn.textContent = "Confirm Permanent Delete";
                            return;
                        }
                        currentUser = null;
                        window.location.href = "index.html";
                    } catch (_err) {
                        setProfileStatus(getConnectionErrorMessage());
                        confirmDeleteAccountBtn.disabled = false;
                        confirmDeleteAccountBtn.textContent = "Confirm Permanent Delete";
                    } finally {
                        isDeletingAccount = false;
                    }
                });
            }
        }
    }

    // =====================================
    // LOGOUT
    // =====================================

    const logoutButton = getElement("logoutButton");

    if (logoutButton) {

        logoutButton.addEventListener("click", performLogout);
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
    // ADD ATTACHMENTS (MATCHING BACKEND LIMITS)
    // =====================================

    const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
    const MAX_FILES_COUNT = 10;
    const MAX_TOTAL_UPLOAD_BYTES = 30 * 1024 * 1024; // 30 MB

    function formatFileSize(bytes) {
        const size = Number(bytes) || 0;
        if (size < 1024) return `${size} B`;
        if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
        return `${(size / (1024 * 1024)).toFixed(2)} MB`;
    }

    function getFileExtension(name) {
        const idx = String(name || "").lastIndexOf(".");
        return idx >= 0 ? String(name).slice(idx).toLowerCase() : "";
    }

    function isSupportedImageFile(file) {
        const allowedMimes = ["image/jpeg", "image/png", "image/webp"];
        const allowedExts = [".jpg", ".jpeg", ".png", ".webp"];
        const mime = String(file.type || "").toLowerCase().split(";")[0];
        const ext = getFileExtension(file.name);
        if (ext === ".gif" || mime === "image/gif") return false;
        if (mime && mime !== "application/octet-stream") {
            return allowedMimes.includes(mime) && (!ext || allowedExts.includes(ext));
        }
        return allowedExts.includes(ext);
    }

    function isSupportedDocumentFile(file) {
        const allowedMimes = [
            "application/pdf",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "text/plain"
        ];
        const allowedExts = [".pdf", ".docx", ".txt"];
        const mime = String(file.type || "").toLowerCase().split(";")[0];
        const ext = getFileExtension(file.name);
        if (ext === ".doc" || mime === "application/msword") return false;
        if (mime && mime !== "application/octet-stream") {
            return allowedMimes.includes(mime) && (!ext || allowedExts.includes(ext));
        }
        return allowedExts.includes(ext);
    }

    function addFiles(files, type) {
        const warnings = [];
        let addedCount = 0;

        for (const file of files) {
            const safeLabel = file.name || "file";
            const ext = getFileExtension(safeLabel);
            const mime = String(file.type || "").toLowerCase();

            if (attachments.length >= MAX_FILES_COUNT) {
                warnings.push(`Maximum ${MAX_FILES_COUNT} attachments allowed per request (skipped "${safeLabel}").`);
                break;
            }

            if (file.size === 0) {
                warnings.push(`"${safeLabel}" is empty (0 bytes) and was skipped.`);
                continue;
            }

            if (file.size > MAX_FILE_SIZE_BYTES) {
                warnings.push(`"${safeLabel}" (${formatFileSize(file.size)}) exceeds the 10 MB per-file limit.`);
                continue;
            }

            const totalCurrentSize = attachments.reduce((sum, item) => sum + (item.file?.size || 0), 0);
            if (totalCurrentSize + file.size > MAX_TOTAL_UPLOAD_BYTES) {
                warnings.push(`Adding "${safeLabel}" would exceed the 30 MB total upload limit.`);
                continue;
            }

            if (type === "document" && (mime === "application/msword" || ext === ".doc")) {
                warnings.push(`Legacy .doc file "${safeLabel}" is not supported. Convert to .docx or .pdf.`);
                continue;
            }

            if (type === "image" && (mime === "image/gif" || ext === ".gif")) {
                warnings.push(`GIF image "${safeLabel}" is not supported reliably. Convert to PNG, JPG, or WEBP.`);
                continue;
            }

            if (type === "image" && !isSupportedImageFile(file)) {
                warnings.push(`Unsupported image format: "${safeLabel}". Use JPG, PNG, or WEBP.`);
                continue;
            }

            if (type === "document" && !isSupportedDocumentFile(file)) {
                warnings.push(`Unsupported document format: "${safeLabel}". Use PDF, DOCX, or TXT.`);
                continue;
            }

            const duplicate = attachments.some((item) =>
                item.file.name === file.name &&
                item.file.size === file.size &&
                item.file.lastModified === file.lastModified
            );
            if (duplicate) {
                warnings.push(`Skipped duplicate attachment "${safeLabel}".`);
                continue;
            }

            attachments.push({
                file,
                type,
                url: type === "image" ? URL.createObjectURL(file) : null
            });
            addedCount += 1;
        }

        if (analyseMessage) {
            if (warnings.length > 0) {
                analyseMessage.textContent = addedCount > 0
                    ? `Attached ${addedCount} valid file(s). Note: ${warnings.join(" ")}`
                    : warnings.join(" ");
            } else if (addedCount > 0) {
                analyseMessage.textContent = `Attached ${addedCount} file(s). Ready to prepare brief.`;
            }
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

        if (attachments.length === 0) {
            attachmentPreview.innerHTML = `<p class="attachment-empty muted">No files attached yet. Optional: attach PDF, DOCX, TXT, PNG, JPG/JPEG, or WEBP files (up to 10 MB each, 30 MB total).</p>`;
            return;
        }

        const totalBytes = attachments.reduce((sum, item) => sum + (item.file?.size || 0), 0);
        const summaryEl = document.createElement("p");
        summaryEl.className = "attachment-summary";
        summaryEl.textContent = `${attachments.length} ${attachments.length === 1 ? "file" : "files"} selected (${formatFileSize(totalBytes)} total)`;
        attachmentPreview.appendChild(summaryEl);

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
                    aria-label="Remove ${escapeHTML(attachment.file.name)}"
                    title="Remove ${escapeHTML(attachment.file.name)}"
                    data-index="${index}"
                >×</button>

                ${preview}

                <span class="attachment-name" title="${escapeHTML(attachment.file.name)}">
                    ${escapeHTML(attachment.file.name)}
                </span>
                <span class="attachment-size">
                    ${escapeHTML(formatFileSize(attachment.file.size))}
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

    function buildLegacyMixedReport(data) {
        const handoff = data.developerHandoff || {};
        const confirmedRaw = Array.isArray(data.confirmed) ? data.confirmed.filter(Boolean) : [];
        const confirmedObjects = confirmedRaw
            .map((item) => {
                if (typeof item === "string") return { text: item.trim(), quote: "" };
                if (item && typeof item === "object") {
                    return {
                        text: String(item.text || item.requirement || "").trim(),
                        quote: String(item.quote || item.sourcePhrase || "").trim()
                    };
                }
                return null;
            })
            .filter((item) => item && item.text);
        const hasStructuredConfirmed = confirmedObjects.some((item) => Boolean(item.quote));
        const unclear = Array.isArray(data.unclear) ? data.unclear.filter(Boolean) : [];
        const missing = Array.isArray(data.missing) ? data.missing.filter(Boolean) : [];
        const checklist = Array.isArray(data.checklist) ? data.checklist.filter(Boolean) : [];
        const questions = Array.isArray(data.questions)
            ? data.questions.filter(Boolean)
            : (Array.isArray(data.clientQuestions) ? data.clientQuestions.filter(Boolean) : []);
        const functional = Array.isArray(data.functionalRequirements) ? data.functionalRequirements.filter(Boolean) : [];
        const pages = Array.isArray(data.pagesAndModules) ? data.pagesAndModules.filter(Boolean) : [];
        const deliverables = Array.isArray(data.deliverables) ? data.deliverables.filter(Boolean) : [];
        const suggestions = Array.isArray(data.suggestionsNotConfirmed) ? data.suggestionsNotConfirmed.filter(Boolean) : [];

        const overviewText = data.brief?.overview || data.projectOverview || "Project requirement specification generated from client input.";
        const objectiveText = data.brief?.objective || data.projectObjective || "";

        if (data.brief && !data.developerHandoff && !functional.length && !pages.length) {
            return {
                projectTitle: data.projectTitle || "Project Requirement Review",
                generatedAt: new Date().toISOString(),
                opening: [],
                sections: [
                    {
                        title: "1. Project Brief",
                        blocks: [
                            { type: "paragraph", text: overviewText },
                            ...(objectiveText ? [{ type: "paragraph", text: `Objective & Expected Outcome: ${objectiveText}` }] : [])
                        ]
                    },
                    {
                        title: "2. Confirmed Requirements",
                        blocks: [
                            confirmedObjects.length
                                ? (hasStructuredConfirmed
                                    ? {
                                        type: "table",
                                        title: "Confirmed Requirements & Source Quotes",
                                        columns: ["Requirement", "Client Source Quote"],
                                        rows: confirmedObjects.map((item) => [item.text, item.quote ? `"${item.quote}"` : ""])
                                    }
                                    : { type: "list", ordered: true, items: confirmedObjects.map((item) => item.text) })
                                : { type: "paragraph", text: "No confirmed requirements with direct source quotes were found in the provided source material." }
                        ]
                    },
                    {
                        title: "3. Unclear Requirements",
                        blocks: [
                            unclear.length
                                ? { type: "list", ordered: false, items: unclear }
                                : { type: "paragraph", text: "No ambiguous or conflicting requirements were identified." }
                        ]
                    },
                    {
                        title: "4. Missing Requirements",
                        blocks: [
                            missing.length
                                ? { type: "list", ordered: false, items: missing }
                                : { type: "paragraph", text: "No critical missing requirements were identified." }
                        ]
                    },
                    {
                        title: "5. Development Checklist",
                        blocks: [
                            checklist.length
                                ? { type: "list", ordered: true, items: checklist }
                                : { type: "paragraph", text: "No pre-development checklist items are pending." }
                        ]
                    },
                    {
                        title: "6. Client Questions",
                        blocks: [
                            questions.length
                                ? { type: "list", ordered: true, items: questions }
                                : { type: "paragraph", text: "No additional client questions are required." }
                        ]
                    }
                ]
            };
        }

        const sections = [
            {
                title: "1. Project Explanation",
                blocks: [
                    { type: "paragraph", text: overviewText },
                    {
                        type: "table",
                        title: "Project Overview Details",
                        columns: ["Field", "Details"],
                        rows: [
                            ["Project Title", data.projectTitle || "Untitled Project"],
                            ["Objective", objectiveText || "Not specified"],
                            ["Implementation Readiness", data.implementationReadiness || "Requires clarification"]
                        ]
                    }
                ]
            }
        ];

        if (confirmedObjects.length) {
            sections.push({
                title: "2. Project Objectives and Scope",
                blocks: [
                    { type: "paragraph", text: handoff.projectScope || "Confirmed scope items extracted from client-provided information." },
                    hasStructuredConfirmed
                        ? {
                            type: "table",
                            columns: ["Requirement", "Client Source Quote"],
                            rows: confirmedObjects.map((item) => [item.text, item.quote ? `"${item.quote}"` : ""])
                        }
                        : { type: "list", ordered: false, items: confirmedObjects.map((item) => item.text) }
                ]
            });
        }
        if (functional.length) {
            sections.push({
                title: "3. Functional Requirements",
                blocks: [{ type: "list", ordered: true, items: functional }]
            });
        }
        if (pages.length) {
            sections.push({
                title: "4. Pages and Modules",
                blocks: [{ type: "list", ordered: true, items: pages }]
            });
        }
        if (missing.length) {
            sections.push({
                title: "14. Missing Information",
                blocks: [{
                    type: "table",
                    columns: ["Missing Item", "Status"],
                    rows: missing.map(m => [m, "Requires client confirmation"])
                }]
            });
        }
        if (unclear.length) {
            sections.push({
                title: "15. Unclear and Contradictory Requirements",
                blocks: [{ type: "list", ordered: false, items: unclear }]
            });
        }
        if (questions.length) {
            sections.push({
                title: "16. Client Clarification Questions",
                blocks: [{
                    type: "table",
                    columns: ["Question", "Purpose"],
                    rows: questions.map(q => [q, "Clarify open requirement"])
                }]
            });
        }
        if (deliverables.length) {
            sections.push({
                title: "18. Deliverables",
                blocks: [{ type: "list", ordered: false, items: deliverables }]
            });
        }
        if (suggestions.length) {
            sections.push({
                title: "19. AI-Generated Technical Recommendations",
                blocks: [{ type: "list", ordered: false, items: suggestions }]
            });
        }

        return {
            projectTitle: data.projectTitle || "Project Requirements & Technical Specification",
            generatedAt: new Date().toISOString(),
            opening: [],
            sections
        };
    }

    async function renderAnalysisResult(data, container) {
        if (!container) return;

        const {
            isRequirementReviewFormat,
            normalizeBriefReview,
            renderRequirementReview,
            formatCopyBriefText,
            copyTextWithFallback,
            normalizeBriefReport,
            renderMixedBriefReport,
            attachBriefPDFExport
        } = await loadBriefExportModule();

        const isHistory = container.id === "historyDetailSection";
        const useReviewFormat = isRequirementReviewFormat(data);
        const canonicalModel = useReviewFormat
            ? normalizeBriefReview(data)
            : normalizeBriefReport(
                data.report && Array.isArray(data.report.sections) && data.report.sections.length > 0
                    ? data.report
                    : buildLegacyMixedReport(data)
            );

        if (isHistory) {
            currentHistoryReport = canonicalModel;
        } else {
            currentReport = canonicalModel;
        }

        const eyebrowLabel = useReviewFormat ? "BRIEFREADY REQUIREMENT REVIEW" : "BRIEFREADY TECHNICAL SPECIFICATION";
        const providerBadgeText = data.providerUsed
            ? `Provider: ${escapeHTML(data.providerUsed)}${data.usedFallback ? " (Fallback)" : ""}`
            : "Evidence-Grounded Requirement Review";
        const subLabel = useReviewFormat
            ? providerBadgeText
            : `${data.implementationReadiness ? `Readiness: <strong>${escapeHTML(data.implementationReadiness)}</strong>` : "Project Specification"}${data.providerUsed ? ` • Provider: ${escapeHTML(data.providerUsed)}` : ""}`;

        container.innerHTML = `
            <div class="brief-report__toolbar">
                <div>
                    <p class="eyebrow">${eyebrowLabel}</p>
                    <small class="muted">${subLabel}</small>
                </div>
                <div class="brief-report__actions">
                    <button type="button" class="main-btn brief-export-pdf-btn">Export Project Report PDF</button>
                    <button type="button" class="secondary-btn brief-copy-btn">Copy Brief</button>
                </div>
                <p class="brief-export-status muted" role="status" aria-live="polite" hidden></p>
            </div>
            <div class="brief-report-host"></div>
        `;

        const host = container.querySelector(".brief-report-host");
        if (useReviewFormat) {
            const isEmptyReview = !canonicalModel.brief.overview
                && !canonicalModel.brief.objective
                && !canonicalModel.brief.problemStatement
                && !canonicalModel.brief.proposedSolution
                && canonicalModel.brief.objectives.length === 0
                && canonicalModel.confirmed.length === 0
                && canonicalModel.unclear.length === 0
                && canonicalModel.missing.length === 0
                && canonicalModel.checklist.length === 0
                && canonicalModel.questions.length === 0;
            const analysisId = canonicalModel.analysisId || data.analysisId || data.id || "";
            renderRequirementReview(host, canonicalModel, {
                onReviewUpdated: (updatedReview) => {
                    if (isHistory) {
                        currentHistoryReport = updatedReview;
                    } else {
                        currentReport = updatedReview;
                    }
                },
                onSaveBrief: async (updates) => {
                    if (!analysisId) {
                        return { ...updates, editedAt: new Date().toISOString() };
                    }
                    const patchRes = await fetch(`${API_BASE_URL}/api/history/${encodeURIComponent(analysisId)}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify(updates)
                    });
                    const patchData = await parseJsonSafely(patchRes);
                    if (!patchRes.ok || !patchData?.success || !patchData.item) {
                        throw new Error(getApiErrorMessage(patchRes, patchData, "Unable to save project brief edits."));
                    }
                    const savedAnalysis = patchData.item.analysis || {};
                    if (isHistory) {
                        const card = historyContainer?.querySelector(`.view-history-btn[data-id="${CSS.escape(String(analysisId))}"]`)?.closest(".history-card");
                        const titleEl = card?.querySelector(".history-card__title");
                        if (titleEl && patchData.item.projectTitle) {
                            titleEl.textContent = patchData.item.projectTitle;
                        }
                    }
                    return {
                        ...savedAnalysis,
                        analysisId: patchData.item.id,
                        providerUsed: patchData.item.providerUsed || canonicalModel.providerUsed
                    };
                },
                onAddChecklistItem: async (taskPayload, reviewState) => {
                    if (!analysisId) {
                        const nextId = `chk-local-${Date.now()}`;
                        return [...(reviewState.checklist || []), { ...taskPayload, id: nextId, isManual: true }];
                    }
                    const addRes = await fetch(`${API_BASE_URL}/api/history/${encodeURIComponent(analysisId)}/checklist`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify(taskPayload)
                    });
                    const addData = await parseJsonSafely(addRes);
                    if (!addRes.ok || !addData?.success || !addData.item) {
                        throw new Error(getApiErrorMessage(addRes, addData, "Unable to add checklist task."));
                    }
                    return addData.item.analysis?.checklist || [];
                },
                onUpdateChecklistItem: async (itemId, updates, reviewState) => {
                    if (!analysisId) {
                        return (reviewState.checklist || []).map((it) => (it.id === itemId ? { ...it, ...updates } : it));
                    }
                    const updRes = await fetch(`${API_BASE_URL}/api/history/${encodeURIComponent(analysisId)}/checklist/${encodeURIComponent(itemId)}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify(updates)
                    });
                    const updData = await parseJsonSafely(updRes);
                    if (!updRes.ok || !updData?.success || !updData.item) {
                        throw new Error(getApiErrorMessage(updRes, updData, "Unable to update checklist task."));
                    }
                    return updData.item.analysis?.checklist || [];
                },
                onDeleteChecklistItem: async (itemId, reviewState) => {
                    if (!analysisId) {
                        return (reviewState.checklist || []).filter((it) => it.id !== itemId);
                    }
                    const delRes = await fetch(`${API_BASE_URL}/api/history/${encodeURIComponent(analysisId)}/checklist/${encodeURIComponent(itemId)}`, {
                        method: "DELETE",
                        credentials: "include"
                    });
                    const delData = await parseJsonSafely(delRes);
                    if (!delRes.ok || !delData?.success || !delData.item) {
                        throw new Error(getApiErrorMessage(delRes, delData, "Unable to delete checklist task."));
                    }
                    return delData.item.analysis?.checklist || [];
                },
                onAddRequirementItem: async (reqPayload, reviewState) => {
                    if (!analysisId) {
                        return [...(reviewState.confirmed || []), { ...reqPayload, id: `req-local-${Date.now()}`, isManual: true, verificationStatus: "unverified" }];
                    }
                    const addRes = await fetch(`${API_BASE_URL}/api/history/${encodeURIComponent(analysisId)}/requirements`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify(reqPayload)
                    });
                    const addData = await parseJsonSafely(addRes);
                    if (!addRes.ok || !addData?.success || !addData.item) {
                        throw new Error(getApiErrorMessage(addRes, addData, "Unable to add requirement."));
                    }
                    return addData.item.analysis?.confirmed || [];
                },
                onUpdateRequirementItem: async (reqId, updates, reviewState) => {
                    if (!analysisId) {
                        return (reviewState.confirmed || []).map((it) => (it.id === reqId ? { ...it, ...updates, userEdited: true, needsReverification: true, verificationStatus: "needs_reverification" } : it));
                    }
                    const updRes = await fetch(`${API_BASE_URL}/api/history/${encodeURIComponent(analysisId)}/requirements/${encodeURIComponent(reqId)}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify(updates)
                    });
                    const updData = await parseJsonSafely(updRes);
                    if (!updRes.ok || !updData?.success || !updData.item) {
                        throw new Error(getApiErrorMessage(updRes, updData, "Unable to update requirement."));
                    }
                    return updData.item.analysis?.confirmed || [];
                },
                onDeleteRequirementItem: async (reqId, reviewState) => {
                    if (!analysisId) {
                        return (reviewState.confirmed || []).filter((it) => it.id !== reqId);
                    }
                    const delRes = await fetch(`${API_BASE_URL}/api/history/${encodeURIComponent(analysisId)}/requirements/${encodeURIComponent(reqId)}`, {
                        method: "DELETE",
                        credentials: "include"
                    });
                    const delData = await parseJsonSafely(delRes);
                    if (!delRes.ok || !delData?.success || !delData.item) {
                        throw new Error(getApiErrorMessage(delRes, delData, "Unable to remove requirement."));
                    }
                    return delData.item.analysis?.confirmed || [];
                }
            });
            if (isEmptyReview && host) {
                const emptyBanner = document.createElement("p");
                emptyBanner.className = "brief-empty-state";
                emptyBanner.textContent = "This analysis returned no extractable requirements. Add more project context or supporting documents and try again.";
                host.prepend(emptyBanner);
            }
        } else {
            renderMixedBriefReport(host, canonicalModel);
        }
        container.hidden = false;

        const exportBtn = container.querySelector(".brief-export-pdf-btn");
        const exportStatus = container.querySelector(".brief-export-status");
        if (exportBtn) {
            attachBriefPDFExport(
                exportBtn,
                () => (isHistory ? currentHistoryReport : currentReport),
                {
                    onSuccess: () => {
                        if (exportStatus) {
                            exportStatus.textContent = "";
                            exportStatus.hidden = true;
                        }
                    },
                    onError: (message) => {
                        if (exportStatus) {
                            exportStatus.textContent = `PDF export failed: ${message} You can still use "Copy Brief" to copy the report text.`;
                            exportStatus.hidden = false;
                        }
                    }
                }
            );
        }

        const copyBtn = container.querySelector(".brief-copy-btn");
        if (copyBtn) {
            copyBtn.addEventListener("click", async function () {
                const latestModel = isHistory ? currentHistoryReport : currentReport;
                const textToCopy = useReviewFormat
                    ? formatCopyBriefText(latestModel || canonicalModel)
                    : (host ? host.innerText : canonicalModel.projectTitle);
                try {
                    await copyTextWithFallback(textToCopy);
                    copyBtn.textContent = "Copied!";
                    setTimeout(() => { copyBtn.textContent = "Copy Brief"; }, 2000);
                } catch (_err) {
                    copyBtn.textContent = "Copy failed";
                    setTimeout(() => { copyBtn.textContent = "Copy Brief"; }, 2000);
                }
            });
        }
    }

    // =====================================
    // PERSISTENT AI CHAT HISTORY (SUPABASE)
    // =====================================

    const chatSidebar = getElement("chatSidebar");
    const chatSidebarBackdrop = getElement("chatSidebarBackdrop");
    const toggleSidebarBtn = getElement("toggleSidebarBtn");
    const closeSidebarBtn = getElement("closeSidebarBtn");
    const newChatBtn = getElement("newChatBtn");
    const chatSearchInput = getElement("chatSearchInput");
    const chatHistoryList = getElement("chatHistoryList");
    const chatSidebarStatus = getElement("chatSidebarStatus");
    const chatThread = getElement("chatThread");

    let activeConversationId = new URLSearchParams(window.location.search).get("chat") || null;
    let chatConversations = [];
    let renamingChatId = null;
    let confirmDeleteChatId = null;

    function syncChatUrl(conversationId) {
        const url = new URL(window.location.href);
        if (conversationId) {
            url.searchParams.set("chat", conversationId);
        } else {
            url.searchParams.delete("chat");
        }
        window.history.replaceState({}, "", url.toString());
    }

    function openMobileSidebar() {
        if (chatSidebar) chatSidebar.classList.add("open");
        if (chatSidebarBackdrop) chatSidebarBackdrop.hidden = false;
    }

    function closeMobileSidebar() {
        if (chatSidebar) chatSidebar.classList.remove("open");
        if (chatSidebarBackdrop) chatSidebarBackdrop.hidden = true;
    }

    if (toggleSidebarBtn) {
        toggleSidebarBtn.addEventListener("click", openMobileSidebar);
    }
    if (closeSidebarBtn) {
        closeSidebarBtn.addEventListener("click", closeMobileSidebar);
    }
    if (chatSidebarBackdrop) {
        chatSidebarBackdrop.addEventListener("click", closeMobileSidebar);
    }

    function setSidebarStatus(text = "") {
        if (!chatSidebarStatus) return;
        chatSidebarStatus.textContent = text;
        chatSidebarStatus.hidden = !text;
    }

    function parseAssistantMessage(rawContent) {
        if (!rawContent) return null;
        if (typeof rawContent === "object") return rawContent;
        try {
            const parsed = JSON.parse(rawContent);
            return parsed && typeof parsed === "object" ? parsed : null;
        } catch (_err) {
            return null;
        }
    }

    function renderChatThread(messages, resultSection) {
        if (!chatThread) return;
        if (!Array.isArray(messages) || messages.length === 0) {
            chatThread.innerHTML = "";
            chatThread.hidden = true;
            return;
        }

        const parsedAssistantIndices = [];
        messages.forEach((m, idx) => {
            if (m.role === "assistant") parsedAssistantIndices.push(idx);
        });
        const latestAssistantIdx = parsedAssistantIndices.length ? parsedAssistantIndices[parsedAssistantIndices.length - 1] : -1;

        chatThread.innerHTML = messages.map((msg, idx) => {
            const isUser = msg.role === "user";
            const parsed = !isUser ? parseAssistantMessage(msg.content) : null;
            const timeStr = msg.created_at ? new Date(msg.created_at).toLocaleString() : "";

            if (isUser) {
                return `
                    <article class="chat-turn chat-turn--user">
                        <div class="chat-turn__meta">
                            <span>You</span>
                            <span>${escapeHTML(timeStr)}</span>
                        </div>
                        <div class="chat-turn__body">${escapeHTML(msg.content)}</div>
                    </article>
                `;
            }

            const overviewSnippet = parsed ? (parsed.brief?.overview || parsed.projectOverview || "") : "";
            const hasContentText = Boolean(String(msg.content || "").trim());
            const summaryText = parsed
                ? `${parsed.projectTitle || "Project Brief"}${overviewSnippet ? ` — ${overviewSnippet.slice(0, 180)}${overviewSnippet.length > 180 ? "..." : ""}` : ""}`
                : (hasContentText ? String(msg.content) : "No structured analysis data was saved for this message.");

            return `
                <article class="chat-turn chat-turn--assistant">
                    <div class="chat-turn__meta">
                        <span>BriefReady AI${parsed?.providerUsed ? ` • ${escapeHTML(parsed.providerUsed)}` : ""}</span>
                        <span>${escapeHTML(timeStr)}</span>
                    </div>
                    <div class="chat-turn__body">${escapeHTML(summaryText)}</div>
                    ${parsed ? `<button type="button" class="secondary-btn chat-turn__load-btn" data-msg-index="${idx}">View Full Report</button>` : ""}
                </article>
            `;
        }).join("");

        chatThread.hidden = false;

        chatThread.querySelectorAll(".chat-turn__load-btn").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const idx = Number(btn.dataset.msgIndex);
                const msg = messages[idx];
                const parsed = msg ? parseAssistantMessage(msg.content) : null;
                if (parsed && resultSection) {
                    await renderAnalysisResult({
                        ...parsed,
                        generatedAt: parsed.generatedAt || parsed.report?.generatedAt || msg.created_at || ""
                    }, resultSection);
                    resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
                }
            });
        });

        if (latestAssistantIdx !== -1 && resultSection) {
            const latestMsg = messages[latestAssistantIdx];
            const latestParsed = parseAssistantMessage(latestMsg.content);
            if (latestParsed) {
                renderAnalysisResult({
                    ...latestParsed,
                    generatedAt: latestParsed.generatedAt || latestParsed.report?.generatedAt || latestMsg.created_at || ""
                }, resultSection);
            }
        }
    }

    function renderChatSidebar() {
        if (!chatHistoryList) return;
        const query = (chatSearchInput ? chatSearchInput.value : "").trim().toLowerCase();
        const filtered = query
            ? chatConversations.filter((c) => String(c.title || "").toLowerCase().includes(query))
            : chatConversations;

        if (chatConversations.length === 0) {
            chatHistoryList.innerHTML = `<p class="muted chat-empty-text">No previous chats yet. Paste client notes below to start your first brief.</p>`;
            return;
        }

        if (filtered.length === 0) {
            chatHistoryList.innerHTML = `<p class="muted chat-empty-text">No matching conversations.</p>`;
            return;
        }

        chatHistoryList.innerHTML = filtered.map((conv) => {
            const isActive = conv.id === activeConversationId;
            if (renamingChatId === conv.id) {
                return `
                    <form class="chat-history-item chat-rename-form" data-id="${escapeHTML(conv.id)}">
                        <label class="sr-only" for="renameChatInput">Rename conversation</label>
                        <input id="renameChatInput" class="chat-rename-input" type="text" maxlength="120" value="${escapeHTML(conv.title || "")}" required>
                        <button type="submit" class="secondary-btn chat-rename-save-btn">Save</button>
                        <button type="button" class="secondary-btn chat-rename-cancel-btn">Cancel</button>
                    </form>
                `;
            }
            if (confirmDeleteChatId === conv.id) {
                return `
                    <div class="chat-history-item chat-delete-confirm" data-id="${escapeHTML(conv.id)}">
                        <span class="chat-history-select">Delete "${escapeHTML(conv.title || "Chat")}"?</span>
                        <button type="button" class="danger-btn chat-delete-confirm-btn">Delete</button>
                        <button type="button" class="secondary-btn chat-delete-cancel-btn">Keep</button>
                    </div>
                `;
            }
            return `
                <div class="chat-history-item${isActive ? " active" : ""}" data-id="${escapeHTML(conv.id)}">
                    <button type="button" class="chat-history-select" title="${escapeHTML(conv.title || "New Chat")}">
                        ${escapeHTML(conv.title || "New Chat")}
                    </button>
                    <button type="button" class="chat-history-action rename-chat-btn" aria-label="Rename conversation" title="Rename">✎</button>
                    <button type="button" class="chat-history-action delete-chat-btn" aria-label="Delete conversation" title="Delete">×</button>
                </div>
            `;
        }).join("");

        const activeRenameInput = chatHistoryList.querySelector(".chat-rename-input");
        if (activeRenameInput) {
            activeRenameInput.focus();
            activeRenameInput.select?.();
        }

        chatHistoryList.querySelectorAll(".chat-rename-form").forEach((form) => {
            const id = form.dataset.id;
            const cancelBtn = form.querySelector(".chat-rename-cancel-btn");
            const saveBtn = form.querySelector(".chat-rename-save-btn");
            const input = form.querySelector(".chat-rename-input");

            cancelBtn?.addEventListener("click", () => {
                renamingChatId = null;
                renderChatSidebar();
            });
            input?.addEventListener("keydown", (ev) => {
                if (ev.key === "Escape") {
                    renamingChatId = null;
                    renderChatSidebar();
                }
            });
            form.addEventListener("submit", async (e) => {
                e.preventDefault();
                const trimmed = (input?.value || "").trim();
                if (!trimmed) {
                    setSidebarStatus("Conversation title cannot be empty.");
                    return;
                }
                if (saveBtn) {
                    saveBtn.disabled = true;
                    saveBtn.textContent = "Saving...";
                }
                setSidebarStatus("");
                try {
                    const res = await fetch(`${API_BASE_URL}/api/chats/${encodeURIComponent(id)}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify({ title: trimmed })
                    });
                    const data = await parseJsonSafely(res);
                    if (!res.ok || !data?.success) {
                        setSidebarStatus(getApiErrorMessage(res, data, "Unable to rename conversation."));
                        if (saveBtn) {
                            saveBtn.disabled = false;
                            saveBtn.textContent = "Save";
                        }
                        return;
                    }
                    const updated = data.conversation || data.data?.conversation;
                    renamingChatId = null;
                    if (updated) {
                        chatConversations = chatConversations.map((c) => (c.id === id ? updated : c));
                    }
                    renderChatSidebar();
                } catch (_err) {
                    setSidebarStatus("Network error while renaming conversation.");
                    if (saveBtn) {
                        saveBtn.disabled = false;
                        saveBtn.textContent = "Save";
                    }
                }
            });
        });

        chatHistoryList.querySelectorAll(".chat-delete-confirm").forEach((box) => {
            const id = box.dataset.id;
            const confirmBtn = box.querySelector(".chat-delete-confirm-btn");
            const cancelBtn = box.querySelector(".chat-delete-cancel-btn");

            cancelBtn?.addEventListener("click", () => {
                confirmDeleteChatId = null;
                renderChatSidebar();
            });
            confirmBtn?.addEventListener("click", async () => {
                confirmBtn.disabled = true;
                confirmBtn.textContent = "Deleting...";
                setSidebarStatus("");
                try {
                    const res = await fetch(`${API_BASE_URL}/api/chats/${encodeURIComponent(id)}`, {
                        method: "DELETE",
                        credentials: "include"
                    });
                    const data = await parseJsonSafely(res);
                    if (!res.ok || !data?.success) {
                        setSidebarStatus(getApiErrorMessage(res, data, "Unable to delete conversation."));
                        confirmBtn.disabled = false;
                        confirmBtn.textContent = "Delete";
                        return;
                    }
                    confirmDeleteChatId = null;
                    chatConversations = chatConversations.filter((c) => c.id !== id);
                    if (activeConversationId === id) {
                        startNewChat();
                    } else {
                        renderChatSidebar();
                    }
                } catch (_err) {
                    setSidebarStatus("Network error while deleting conversation.");
                    confirmBtn.disabled = false;
                    confirmBtn.textContent = "Delete";
                }
            });
        });

        chatHistoryList.querySelectorAll(".chat-history-item:not(.chat-rename-form):not(.chat-delete-confirm)").forEach((row) => {
            const id = row.dataset.id;

            row.querySelector(".chat-history-select")?.addEventListener("click", () => {
                openConversation(id);
            });

            row.querySelector(".rename-chat-btn")?.addEventListener("click", (e) => {
                e.stopPropagation();
                renamingChatId = id;
                confirmDeleteChatId = null;
                renderChatSidebar();
            });

            row.querySelector(".delete-chat-btn")?.addEventListener("click", (e) => {
                e.stopPropagation();
                confirmDeleteChatId = id;
                renamingChatId = null;
                renderChatSidebar();
            });
        });
    }

    async function openConversation(conversationId, options = {}) {
        if (!conversationId) return;
        const resultSection = getElement("analysisResultSection");
        setSidebarStatus("");
        if (!options.skipThreadRender && chatThread) {
            chatThread.setAttribute("aria-busy", "true");
            chatThread.innerHTML = `<p class="muted chat-thread-empty">Loading conversation messages and saved brief...</p>`;
            chatThread.hidden = false;
        }

        try {
            const res = await fetch(`${API_BASE_URL}/api/chats/${encodeURIComponent(conversationId)}`, {
                credentials: "include"
            });
            const data = await parseJsonSafely(res);
            if (!res.ok || !data?.success) {
                if (res.status === 401) {
                    currentUser = null;
                    authStatus = "expired";
                    updateNavbar();
                    setSidebarStatus("Your session has expired. Please log in again.");
                    return;
                }
                if (res.status === 400 || res.status === 404) {
                    activeConversationId = null;
                    syncChatUrl(null);
                    renderChatSidebar();
                    setSidebarStatus("The selected conversation could not be found or its ID is invalid.");
                    if (chatThread) {
                        chatThread.innerHTML = `<p class="muted chat-thread-empty">The selected conversation could not be loaded. Select another conversation or start a new one below.</p>`;
                        chatThread.hidden = false;
                    }
                    return;
                }
                const errMsg = getApiErrorMessage(res, data, "Unable to load conversation.");
                setSidebarStatus(errMsg);
                if (chatThread) {
                    chatThread.innerHTML = `<p class="muted chat-thread-empty">${escapeHTML(errMsg)}</p>`;
                    chatThread.hidden = false;
                }
                return;
            }

            const payload = data.data || data;
            activeConversationId = conversationId;
            syncChatUrl(conversationId);
            renderChatSidebar();
            closeMobileSidebar();

            if (!options.skipThreadRender) {
                renderChatThread(payload.messages || [], resultSection);
            }
            if (analyseMessage) {
                analyseMessage.textContent = "";
            }
        } catch (_err) {
            setSidebarStatus("Network error while loading conversation.");
            if (chatThread) {
                chatThread.innerHTML = `<p class="muted chat-thread-empty">Network error while loading conversation. Click the conversation to retry.</p>`;
                chatThread.hidden = false;
            }
        } finally {
            if (chatThread) {
                chatThread.removeAttribute("aria-busy");
            }
        }
    }

    function startNewChat() {
        const resultSection = getElement("analysisResultSection");
        const conversationElement = getElement("conversation");
        activeConversationId = null;
        currentReport = null;
        syncChatUrl(null);
        if (chatThread) {
            chatThread.innerHTML = "";
            chatThread.hidden = true;
        }
        if (resultSection) {
            resultSection.innerHTML = "";
            resultSection.hidden = true;
        }
        if (analyseMessage) {
            analyseMessage.textContent = "";
        }
        renderChatSidebar();
        closeMobileSidebar();
        if (conversationElement) conversationElement.focus();
    }

    async function loadChatHistory() {
        if (!chatHistoryList || !analysePage || !isLoggedIn()) return;
        chatHistoryList.innerHTML = `<p class="muted chat-empty-text">Loading conversations...</p>`;
        setSidebarStatus("");

        try {
            const res = await fetch(`${API_BASE_URL}/api/chats`, {
                credentials: "include"
            });
            const data = await parseJsonSafely(res);
            if (!res.ok || !data?.success) {
                chatHistoryList.innerHTML = `<p class="muted chat-empty-text">${escapeHTML(data?.error || data?.message || "Unable to load chat history.")}</p>`;
                return;
            }

            chatConversations = (data.data && data.data.conversations) || data.conversations || [];
            renderChatSidebar();

            if (activeConversationId) {
                const exists = chatConversations.some((c) => c.id === activeConversationId);
                if (exists) {
                    await openConversation(activeConversationId);
                } else {
                    activeConversationId = null;
                    syncChatUrl(null);
                    setSidebarStatus("Saved conversation from URL could not be found.");
                }
            } else if (currentUser?.isDemo && chatConversations.length > 0) {
                await openConversation(chatConversations[0].id);
            } else if (chatThread && !chatThread.innerHTML.trim()) {
                chatThread.innerHTML = `<p class="muted chat-thread-empty">Select a conversation from the sidebar or submit a client conversation below to prepare your brief.</p>`;
                chatThread.hidden = false;
            }
        } catch (_err) {
            chatHistoryList.innerHTML = `<p class="muted chat-empty-text">Unable to reach server to load chat history.</p>`;
        }
    }

    const demoWorkspaceBanner = getElement("demoWorkspaceBanner");
    const demoResetBtn = getElement("demoResetBtn");
    const demoResetStatus = getElement("demoResetStatus");
    if (demoWorkspaceBanner && isLoggedIn() && currentUser?.isDemo) {
        demoWorkspaceBanner.hidden = false;
        let isResettingDemo = false;
        demoResetBtn?.addEventListener("click", async () => {
            if (isResettingDemo) return;
            isResettingDemo = true;
            demoResetBtn.disabled = true;
            demoResetBtn.textContent = "Restoring...";
            if (demoResetStatus) {
                demoResetStatus.textContent = "Restoring original sample project brief and checklist...";
                demoResetStatus.hidden = false;
            }
            try {
                const res = await fetch(`${API_BASE_URL}/api/auth/demo-reset`, {
                    method: "POST",
                    credentials: "include"
                });
                const data = await parseJsonSafely(res);
                if (!res.ok || !data?.success) {
                    if (demoResetStatus) {
                        demoResetStatus.textContent = getApiErrorMessage(res, data, "Unable to restore sample demonstration data.");
                    }
                    return;
                }
                const restoredConvId = data.conversation?.id || data.data?.conversation?.id || null;
                activeConversationId = restoredConvId;
                syncChatUrl(restoredConvId);
                await loadChatHistory();
                if (demoResetStatus) {
                    demoResetStatus.textContent = "Original sample demonstration workspace restored.";
                }
            } catch (_err) {
                if (demoResetStatus) {
                    demoResetStatus.textContent = getConnectionErrorMessage();
                }
            } finally {
                isResettingDemo = false;
                demoResetBtn.disabled = false;
                demoResetBtn.textContent = "Restore Sample Data";
            }
        });
    }

    if (newChatBtn) {
        newChatBtn.addEventListener("click", startNewChat);
    }

    if (chatSearchInput) {
        chatSearchInput.addEventListener("input", renderChatSidebar);
    }

    renderAttachments();

    if (analysePage && isLoggedIn()) {
        loadChatHistory();
    }

    // =====================================
    // PREPARE BRIEF
    // =====================================

    let isSubmittingAnalysis = false;
    let pendingIdempotencyKey = null;
    let pendingSubmissionSignature = "";

    function generateClientIdempotencyKey() {
        if (window.crypto && typeof window.crypto.randomUUID === "function") {
            return window.crypto.randomUUID();
        }
        return `br-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    }

    function buildSubmissionSignature(conversationText, filesList, convId) {
        const fileMeta = filesList.map((att) => `${att.file.name}:${att.file.size}:${att.file.lastModified}`).join("|");
        return `${convId || "new"}::${conversationText}::${fileMeta}`;
    }

    function renderAnalysisFailureState(resultSection, titleText, detailText) {
        if (!resultSection || currentReport) return;
        resultSection.innerHTML = `
            <div class="analysis-failure-state" role="alert">
                <p class="eyebrow">ANALYSIS INCOMPLETE</p>
                <h3>${escapeHTML(titleText)}</h3>
                <p class="muted">${escapeHTML(detailText)}</p>
            </div>
        `;
        resultSection.hidden = false;
    }

    function showExpiredDraftMessage() {
        if (!analyseMessage) return;
        analyseMessage.textContent = "Your login session has expired. Your draft and attachments have been preserved — please ";
        const link = document.createElement("a");
        link.href = "login.html?redirect=analysepage.html";
        link.textContent = "log in again";
        analyseMessage.appendChild(link);
        analyseMessage.appendChild(document.createTextNode(" and click Prepare Brief to retry."));
    }

    const loadExampleBriefBtn = getElement("loadExampleBriefBtn");
    const clearBriefBtn = getElement("clearBriefBtn");

    const SAMPLE_CLIENT_REQUIREMENT = [
        "Client Email — Northstar Dental Clinic Booking Portal",
        "",
        "Hi team, we want to replace phone-only appointment booking with a patient web portal.",
        "Confirmed from our call today: New patients must be able to register with their email and book a dentist slot online.",
        "Returning patients should receive automatic email appointment reminders 24 hours before their visit.",
        "Clinic staff need an admin schedule view showing daily confirmed bookings and patient contact phone numbers.",
        "",
        "Still undecided / to clarify:",
        "- We might want online card deposits for first-time visits, or keep payment in-clinic only.",
        "- Possibly integrate with Google Calendar later, depending on effort."
    ].join("\n");

    if (loadExampleBriefBtn) {
        loadExampleBriefBtn.addEventListener("click", function () {
            const conversationElement = getElement("conversation");
            if (!conversationElement) return;
            conversationElement.value = SAMPLE_CLIENT_REQUIREMENT;
            conversationElement.focus();
            conversationElement.setSelectionRange?.(0, 0);
            conversationElement.scrollTop = 0;
            pendingIdempotencyKey = null;
            pendingSubmissionSignature = "";
            if (analyseMessage) {
                analyseMessage.textContent = "Example client requirement loaded. Review or edit it, then click Prepare Brief.";
            }
            conversationElement.focus();
        });
    }

    if (clearBriefBtn) {
        clearBriefBtn.addEventListener("click", function () {
            const conversationElement = getElement("conversation");
            if (conversationElement) {
                conversationElement.value = "";
                conversationElement.focus();
            }
            attachments.forEach(function (attachment) {
                if (attachment.url) {
                    URL.revokeObjectURL(attachment.url);
                }
            });
            attachments = [];
            renderAttachments();
            pendingIdempotencyKey = null;
            pendingSubmissionSignature = "";
            if (analyseMessage) {
                analyseMessage.textContent = "";
            }
        });
    }

    if (analyseForm) {
        const STAGE_ORDER = ["uploading", "extracting", "analyzing", "validating", "checklist", "saving"];
        const progressBox = getElement("analysisProgressBox");
        const progressLabel = getElement("analysisProgressLabel");
        const progressStagesEl = getElement("analysisProgressStages");

        function updateProgressStage(stageName, labelText) {
            if (!progressBox) return;
            progressBox.hidden = false;
            if (progressLabel && labelText) {
                progressLabel.textContent = labelText;
            }
            if (!progressStagesEl) return;
            const activeIdx = STAGE_ORDER.indexOf(stageName);
            progressStagesEl.querySelectorAll("li").forEach((li) => {
                const liStage = li.dataset.stage || "";
                const idx = STAGE_ORDER.indexOf(liStage);
                li.classList.remove("is-active", "is-done");
                if (stageName === "complete" || (activeIdx !== -1 && idx !== -1 && idx < activeIdx)) {
                    li.classList.add("is-done");
                } else if (activeIdx !== -1 && idx === activeIdx) {
                    li.classList.add("is-active");
                }
            });
        }

        function hideProgressBox() {
            if (progressBox) progressBox.hidden = true;
            if (progressStagesEl) {
                progressStagesEl.querySelectorAll("li").forEach((li) => {
                    li.classList.remove("is-active", "is-done");
                });
            }
        }

        analyseForm.addEventListener("submit", async function (event) {
            event.preventDefault();
            if (isSubmittingAnalysis) return;

            if (!isLoggedIn()) {
                showExpiredDraftMessage();
                return;
            }

            const conversationElement = getElement("conversation");
            const conversation = conversationElement ? conversationElement.value.trim() : "";

            if (!conversation && attachments.length === 0) {
                if (analyseMessage) {
                    analyseMessage.textContent = "Please enter a client conversation or attach a supported file (PDF, DOCX, TXT, PNG, JPG, or WEBP).";
                }
                conversationElement?.focus();
                return;
            }

            const currentSignature = buildSubmissionSignature(conversation, attachments, activeConversationId);
            if (!pendingIdempotencyKey || pendingSubmissionSignature !== currentSignature) {
                pendingIdempotencyKey = generateClientIdempotencyKey();
                pendingSubmissionSignature = currentSignature;
            }

            const formData = new FormData();
            formData.append("conversation", conversation);
            if (activeConversationId) {
                formData.append("conversationId", activeConversationId);
            }
            attachments.forEach((attachment) => {
                formData.append("files", attachment.file);
            });

            const sendButton = getElement("sendButton");
            const resultSection = getElement("analysisResultSection");

            isSubmittingAnalysis = true;
            analyseForm.setAttribute("aria-busy", "true");
            if (sendButton) {
                sendButton.disabled = true;
                sendButton.querySelector("span").textContent = "Preparing...";
            }

            const totalBytes = attachments.reduce((sum, item) => sum + (item.file?.size || 0), 0);
            const startLabel = attachments.length > 0
                ? `Uploading ${attachments.length} attachment(s) (${formatFileSize(totalBytes)})...`
                : "Sending client notes to BriefReady AI...";
            if (analyseMessage) {
                analyseMessage.textContent = startLabel;
            }
            updateProgressStage("uploading", startLabel);

            const controller = new AbortController();
            const timeoutHandle = setTimeout(() => controller.abort(), 65000);

            try {
                const res = await fetch(`${API_BASE_URL}/api/analyse`, {
                    method: "POST",
                    headers: {
                        "X-Idempotency-Key": pendingIdempotencyKey,
                        Accept: "application/x-ndjson, application/json"
                    },
                    credentials: "include",
                    signal: controller.signal,
                    body: formData
                });

                if (res.status === 401) {
                    currentUser = null;
                    authStatus = "expired";
                    updateNavbar();
                    showExpiredDraftMessage();
                    return;
                }

                let finalHttpStatus = res.status;
                let data = null;
                const contentType = String(res.headers.get("content-type") || "").toLowerCase();

                if (contentType.includes("application/x-ndjson") && res.body && typeof res.body.getReader === "function") {
                    const reader = res.body.getReader();
                    const decoder = new TextDecoder();
                    let buffer = "";
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        buffer += decoder.decode(value, { stream: true });
                        const lines = buffer.split("\n");
                        buffer = lines.pop() || "";
                        for (const line of lines) {
                            const clean = line.trim();
                            if (!clean) continue;
                            try {
                                const evt = JSON.parse(clean);
                                if (evt.type === "stage") {
                                    updateProgressStage(evt.stage, evt.label);
                                    if (analyseMessage && evt.label) analyseMessage.textContent = evt.label;
                                } else if (evt.type === "result") {
                                    data = evt.data;
                                } else if (evt.type === "error") {
                                    finalHttpStatus = evt.status || 500;
                                    data = { success: false, code: evt.code, error: evt.error };
                                }
                            } catch (_parseErr) {}
                        }
                    }
                    if (buffer.trim()) {
                        try {
                            const evt = JSON.parse(buffer.trim());
                            if (evt.type === "result") data = evt.data;
                            else if (evt.type === "error") {
                                finalHttpStatus = evt.status || 500;
                                data = { success: false, code: evt.code, error: evt.error };
                            }
                        } catch (_parseErr) {}
                    }
                } else {
                    data = await parseJsonSafely(res);
                }

                if (!data) {
                    const msg = "Unexpected response from server. Your input has been preserved — click Prepare Brief to retry.";
                    if (analyseMessage) analyseMessage.textContent = msg;
                    renderAnalysisFailureState(resultSection, "Server Response Unavailable", msg);
                    return;
                }

                if (finalHttpStatus >= 400 || !res.ok || !data.success) {
                    if (finalHttpStatus === 422) {
                        pendingIdempotencyKey = generateClientIdempotencyKey();
                    }
                    const errorText = data.error || "Analysis could not be completed. Your draft has been kept — please try again.";
                    const retryHint = finalHttpStatus === 409
                        ? "This request is still finishing. Wait a few seconds and retry."
                        : "Your input and attachments were preserved so you can retry safely.";
                    if (analyseMessage) {
                        analyseMessage.textContent = `${errorText} (${retryHint})`;
                    }
                    renderAnalysisFailureState(resultSection, "Analysis Could Not Be Completed", `${errorText} ${retryHint}`);
                    return;
                }

                updateProgressStage("complete", "Project brief ready and saved.");
                pendingIdempotencyKey = null;
                pendingSubmissionSignature = "";

                if (analyseMessage) {
                    const baseStatus = data.idempotentReplay
                        ? "Recovered your completed project brief without duplicating records."
                        : "Project brief generated and saved to your history.";
                    const warnNote = Array.isArray(data.attachmentWarnings) && data.attachmentWarnings.length
                        ? ` Notes: ${data.attachmentWarnings.join(" ")}`
                        : "";
                    analyseMessage.textContent = `${baseStatus}${warnNote}`;
                }

                if (data.conversationId) {
                    activeConversationId = data.conversationId;
                    syncChatUrl(activeConversationId);
                }

                await renderAnalysisResult(data, resultSection);

                // Clear composer inputs and attachments strictly after verified backend save
                if (conversationElement) {
                    conversationElement.value = "";
                }
                attachments.forEach((attachment) => {
                    if (attachment.url) {
                        URL.revokeObjectURL(attachment.url);
                    }
                });
                attachments = [];
                renderAttachments();

                if (activeConversationId) {
                    await loadChatHistory();
                }

                if (resultSection) {
                    resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
                }
            } catch (error) {
                const isAbort = error && error.name === "AbortError";
                const msg = isAbort
                    ? "The request took too long and timed out. Your input and attachments were preserved — click Prepare Brief to retry."
                    : "Network interruption while contacting the analysis server. Your input was preserved — click Prepare Brief to retry safely.";
                if (analyseMessage) {
                    analyseMessage.textContent = msg;
                }
                renderAnalysisFailureState(resultSection, isAbort ? "Request Timed Out" : "Connection Interrupted", msg);
            } finally {
                clearTimeout(timeoutHandle);
                hideProgressBox();
                isSubmittingAnalysis = false;
                analyseForm.removeAttribute("aria-busy");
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

    async function loadHistoryPage() {
        if (!historyContainer) return;
        if (!isLoggedIn()) {
            historyContainer.innerHTML = authStatus === "unavailable"
                ? `<p class="muted">Unable to reach the server to verify your session. Please try again later.</p>
                   <p class="form-switch"><a href="history.html">RETRY</a></p>`
                : `<p class="muted">${authStatus === "expired" ? "Your session has expired. Please log in again." : "Please log in to view your analysis history."}</p>
                   <p class="form-switch"><a href="login.html?redirect=history.html">LOGIN TO CONTINUE</a></p>`;
            return;
        }

        historyContainer.innerHTML = `<p class="muted">Loading your saved analyses...</p>`;
        try {
            const res = await fetch(`${API_BASE_URL}/api/history`, { credentials: "include" });
            const data = await parseJsonSafely(res);

            if (!res.ok || !data?.success) {
                const errMsg = getApiErrorMessage(res, data, "Unable to load history.");
                historyContainer.innerHTML = `
                    <p class="muted">${escapeHTML(errMsg)}</p>
                    <p class="form-switch"><button type="button" id="retryHistoryLoadBtn" class="secondary-btn">Retry</button></p>
                `;
                getElement("retryHistoryLoadBtn")?.addEventListener("click", loadHistoryPage);
                return;
            }

            if (!data.items || data.items.length === 0) {
                historyContainer.innerHTML = `<p class="muted">No saved analyses yet. Start your first analysis!</p>`;
                return;
            }

            historyContainer.innerHTML = `<p id="historyStatus" class="history-status" role="status" aria-live="polite" hidden></p><div class="history-list">` + data.items.map((item) => {
                const dateLabel = item.createdAt ? new Date(item.createdAt).toLocaleString() : "Saved";
                return `
                    <article class="history-card" data-id="${escapeHTML(item.id)}">
                        <div class="history-card__row">
                            <div class="history-card__info">
                                <strong class="history-card__title">${escapeHTML(item.projectTitle)}</strong>
                                <small class="history-card__meta">${escapeHTML(dateLabel)} • Provider: ${escapeHTML(item.providerUsed || "N/A")}</small>
                            </div>
                            <div class="history-card__actions">
                                <button type="button" class="secondary-btn view-history-btn" data-id="${escapeHTML(item.id)}">View Report</button>
                                <button type="button" class="secondary-btn delete-history-btn" data-id="${escapeHTML(item.id)}" aria-label="Delete ${escapeHTML(item.projectTitle)}">Delete</button>
                                <button type="button" class="danger-btn confirm-delete-history-btn" data-id="${escapeHTML(item.id)}" hidden>Confirm Delete</button>
                                <button type="button" class="secondary-btn cancel-delete-history-btn" hidden>Cancel</button>
                            </div>
                        </div>
                    </article>
                `;
            }).join("") + `</div><div id="historyDetailSection" class="history-detail-section" hidden></div>`;

            historyContainer.querySelectorAll(".view-history-btn").forEach((btn) => {
                btn.addEventListener("click", async function () {
                    const id = this.dataset.id;
                    const detailSection = getElement("historyDetailSection");
                    this.disabled = true;
                    this.textContent = "Loading...";
                    if (detailSection) {
                        detailSection.hidden = false;
                        detailSection.innerHTML = `<p class="muted">Loading saved report...</p>`;
                    }
                    try {
                        const detailRes = await fetch(`${API_BASE_URL}/api/history/${encodeURIComponent(id)}`, { credentials: "include" });
                        const detailData = await parseJsonSafely(detailRes);
                        if (detailRes.ok && detailData?.success && detailData.item) {
                            const savedPayload = detailData.item.analysis || detailData.item.result || {};
                            await renderAnalysisResult({
                                ...savedPayload,
                                analysisId: detailData.item.id,
                                providerUsed: detailData.item.providerUsed || savedPayload.providerUsed,
                                generatedAt: savedPayload.generatedAt || savedPayload.report?.generatedAt || detailData.item.createdAt || ""
                            }, detailSection);
                            detailSection.scrollIntoView({ behavior: "smooth", block: "start" });
                        } else if (detailSection) {
                            detailSection.hidden = false;
                            detailSection.innerHTML = `<p class="muted">${escapeHTML(getApiErrorMessage(detailRes, detailData, "Unable to load saved analysis."))}</p>`;
                        }
                    } catch (_err) {
                        if (detailSection) {
                            detailSection.hidden = false;
                            detailSection.innerHTML = `<p class="muted">Network error while loading saved analysis.</p>`;
                        }
                    } finally {
                        this.disabled = false;
                        this.textContent = "View Report";
                    }
                });
            });

            historyContainer.querySelectorAll(".delete-history-btn").forEach((btn) => {
                const card = btn.closest(".history-card");
                const confirmBtn = card.querySelector(".confirm-delete-history-btn");
                const cancelBtn = card.querySelector(".cancel-delete-history-btn");

                btn.addEventListener("click", () => {
                    btn.hidden = true;
                    if (confirmBtn) confirmBtn.hidden = false;
                    if (cancelBtn) cancelBtn.hidden = false;
                    confirmBtn?.focus();
                });

                cancelBtn?.addEventListener("click", () => {
                    btn.hidden = false;
                    if (confirmBtn) confirmBtn.hidden = true;
                    if (cancelBtn) cancelBtn.hidden = true;
                    btn.focus();
                });

                confirmBtn?.addEventListener("click", async function () {
                    const id = this.dataset.id;
                    const statusEl = getElement("historyStatus");
                    if (statusEl) statusEl.hidden = true;
                    confirmBtn.disabled = true;
                    confirmBtn.textContent = "Deleting...";
                    if (cancelBtn) cancelBtn.disabled = true;
                    try {
                        const delRes = await fetch(`${API_BASE_URL}/api/history/${encodeURIComponent(id)}`, {
                            method: "DELETE",
                            credentials: "include"
                        });
                        const delData = await parseJsonSafely(delRes);
                        if (delRes.ok && (delData === null || delData.success !== false)) {
                            card.remove();
                            if (statusEl) {
                                statusEl.textContent = "Analysis deleted.";
                                statusEl.hidden = false;
                            }
                            if (historyContainer.querySelectorAll(".history-card").length === 0) {
                                historyContainer.innerHTML = `<p class="muted">No saved analyses yet. <a href="analysepage.html">Start your first analysis</a>.</p>`;
                            }
                        } else {
                            if (statusEl) {
                                statusEl.textContent = getApiErrorMessage(delRes, delData, "Unable to delete this analysis. Please try again.");
                                statusEl.hidden = false;
                            }
                            confirmBtn.disabled = false;
                            confirmBtn.textContent = "Confirm Delete";
                            if (cancelBtn) cancelBtn.disabled = false;
                        }
                    } catch (_err) {
                        if (statusEl) {
                            statusEl.textContent = "Network error while deleting analysis.";
                            statusEl.hidden = false;
                        }
                        confirmBtn.disabled = false;
                        confirmBtn.textContent = "Confirm Delete";
                        if (cancelBtn) cancelBtn.disabled = false;
                    }
                });
            });
        } catch (_err) {
            historyContainer.innerHTML = `
                <p class="muted">Unable to load history from server.</p>
                <p class="form-switch"><button type="button" id="retryHistoryLoadBtn" class="secondary-btn">Retry</button></p>
            `;
            getElement("retryHistoryLoadBtn")?.addEventListener("click", loadHistoryPage);
        }
    }

    await loadHistoryPage();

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
