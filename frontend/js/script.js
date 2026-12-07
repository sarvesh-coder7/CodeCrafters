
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

            window.location.replace("login.html?redirect=analysepage.html");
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
            if (window.innerWidth > 800 && navLinks.classList.contains("open")) {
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
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || "CREATE ACCOUNT";
                }
            }

        });

        if (verifyRegBtn) {
            verifyRegBtn.addEventListener("click", async function () {
                const otp = regOtpInputs.getValue();
                if (!/^\d{6}$/.test(otp)) {
                    if (regOtpMessage) regOtpMessage.textContent = "Please enter the 6-digit verification code.";
                    return;
                }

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
                message.textContent = getConnectionErrorMessage();
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || "LOGIN";
                }
            }

        });

        if (verifyLoginBtn) {
            verifyLoginBtn.addEventListener("click", async function () {
                const otp = loginOtpInputs.getValue();
                if (!/^\d{6}$/.test(otp)) {
                    if (loginOtpMessage) loginOtpMessage.textContent = "Please enter the 6-digit login verification code.";
                    return;
                }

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

                    const params = new URLSearchParams(window.location.search);
                    const redirectPage = params.get("redirect");
                    const destination =
                        redirectPage === "analysepage.html"
                            ? "analysepage.html"
                            : "profile.html";

                    setTimeout(function () {
                        window.location.href = destination;
                    }, 600);
                } catch (_err) {
                    if (loginOtpMessage) loginOtpMessage.textContent = "Unable to connect to the server. Please try again.";
                } finally {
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

    function buildLegacyMixedReport(data) {
        const handoff = data.developerHandoff || {};
        const confirmed = Array.isArray(data.confirmed) ? data.confirmed.filter(Boolean) : [];
        const unclear = Array.isArray(data.unclear) ? data.unclear.filter(Boolean) : [];
        const missing = Array.isArray(data.missing) ? data.missing.filter(Boolean) : [];
        const questions = Array.isArray(data.clientQuestions) ? data.clientQuestions.filter(Boolean) : [];
        const functional = Array.isArray(data.functionalRequirements) ? data.functionalRequirements.filter(Boolean) : [];
        const pages = Array.isArray(data.pagesAndModules) ? data.pagesAndModules.filter(Boolean) : [];
        const deliverables = Array.isArray(data.deliverables) ? data.deliverables.filter(Boolean) : [];
        const suggestions = Array.isArray(data.suggestionsNotConfirmed) ? data.suggestionsNotConfirmed.filter(Boolean) : [];

        const sections = [
            {
                title: "1. Project Explanation",
                blocks: [
                    { type: "paragraph", text: data.projectOverview || "Project requirement specification generated from client input." },
                    {
                        type: "table",
                        title: "Project Overview Details",
                        columns: ["Field", "Details"],
                        rows: [
                            ["Project Title", data.projectTitle || "Untitled Project"],
                            ["Objective", data.projectObjective || "Not specified"],
                            ["Implementation Readiness", data.implementationReadiness || "Requires clarification"]
                        ]
                    }
                ]
            }
        ];

        if (confirmed.length) {
            sections.push({
                title: "2. Project Objectives and Scope",
                blocks: [
                    { type: "paragraph", text: handoff.projectScope || "Confirmed scope items extracted from client-provided information." },
                    { type: "list", ordered: false, items: confirmed }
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
            normalizeBriefReport,
            renderMixedBriefReport,
            attachBriefPDFExport
        } = await loadBriefExportModule();

        const isHistory = container.id === "historyDetailSection";
        const canonicalReport = normalizeBriefReport(
            data.report && Array.isArray(data.report.sections) && data.report.sections.length > 0
                ? data.report
                : buildLegacyMixedReport(data)
        );

        if (isHistory) {
            currentHistoryReport = canonicalReport;
        } else {
            currentReport = canonicalReport;
        }

        container.innerHTML = `
            <div class="brief-report__toolbar">
                <div>
                    <p class="eyebrow">BRIEFREADY TECHNICAL SPECIFICATION</p>
                    <small class="muted">
                        Readiness: <strong>${escapeHTML(data.implementationReadiness || "Requires clarification")}</strong>
                        ${data.providerUsed ? ` • Provider: ${escapeHTML(data.providerUsed)}` : ""}
                    </small>
                </div>
                <div class="brief-report__actions">
                    <button type="button" class="main-btn brief-export-pdf-btn">Export Project Report PDF</button>
                    <button type="button" class="secondary-btn brief-copy-btn">Copy Brief</button>
                </div>
            </div>
            <div class="brief-report-host"></div>
        `;

        const host = container.querySelector(".brief-report-host");
        renderMixedBriefReport(host, canonicalReport);
        container.hidden = false;

        const exportBtn = container.querySelector(".brief-export-pdf-btn");
        if (exportBtn) {
            attachBriefPDFExport(exportBtn, () => (isHistory ? currentHistoryReport : currentReport));
        }

        const copyBtn = container.querySelector(".brief-copy-btn");
        if (copyBtn) {
            copyBtn.addEventListener("click", async function () {
                const textToCopy = host ? host.innerText : canonicalReport.projectTitle;
                try {
                    await navigator.clipboard.writeText(textToCopy);
                    copyBtn.textContent = "Copied!";
                    setTimeout(() => { copyBtn.textContent = "Copy Brief"; }, 2000);
                } catch (_err) {
                    copyBtn.textContent = "Copy failed";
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

            const summaryText = parsed
                ? `${parsed.projectTitle || "Project Brief"} — ${(parsed.projectOverview || "").slice(0, 180)}${(parsed.projectOverview || "").length > 180 ? "..." : ""}`
                : String(msg.content || "");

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
                    await renderAnalysisResult(parsed, resultSection);
                    resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
                }
            });
        });

        if (latestAssistantIdx !== -1 && resultSection) {
            const latestParsed = parseAssistantMessage(messages[latestAssistantIdx].content);
            if (latestParsed) {
                renderAnalysisResult(latestParsed, resultSection);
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
            chatHistoryList.innerHTML = `<p class="muted chat-empty-text">No previous conversations yet. Start your first brief!</p>`;
            return;
        }

        if (filtered.length === 0) {
            chatHistoryList.innerHTML = `<p class="muted chat-empty-text">No matching conversations.</p>`;
            return;
        }

        chatHistoryList.innerHTML = filtered.map((conv) => {
            const isActive = conv.id === activeConversationId;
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

        chatHistoryList.querySelectorAll(".chat-history-item").forEach((row) => {
            const id = row.dataset.id;

            row.querySelector(".chat-history-select")?.addEventListener("click", () => {
                openConversation(id);
            });

            row.querySelector(".rename-chat-btn")?.addEventListener("click", async (e) => {
                e.stopPropagation();
                const current = chatConversations.find((c) => c.id === id);
                const nextTitle = window.prompt("Rename conversation:", current?.title || "");
                if (nextTitle === null) return;
                const trimmed = nextTitle.trim();
                if (!trimmed) return;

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
                        setSidebarStatus(data?.error || data?.message || "Unable to rename conversation.");
                        return;
                    }
                    const updated = data.conversation || data.data?.conversation;
                    if (updated) {
                        chatConversations = chatConversations.map((c) => (c.id === id ? updated : c));
                        renderChatSidebar();
                    }
                } catch (_err) {
                    setSidebarStatus("Network error while renaming conversation.");
                }
            });

            row.querySelector(".delete-chat-btn")?.addEventListener("click", async (e) => {
                e.stopPropagation();
                setSidebarStatus("");
                try {
                    const res = await fetch(`${API_BASE_URL}/api/chats/${encodeURIComponent(id)}`, {
                        method: "DELETE",
                        credentials: "include"
                    });
                    const data = await parseJsonSafely(res);
                    if (!res.ok || !data?.success) {
                        setSidebarStatus(data?.error || data?.message || "Unable to delete conversation.");
                        return;
                    }
                    chatConversations = chatConversations.filter((c) => c.id !== id);
                    if (activeConversationId === id) {
                        startNewChat();
                    } else {
                        renderChatSidebar();
                    }
                } catch (_err) {
                    setSidebarStatus("Network error while deleting conversation.");
                }
            });
        });
    }

    async function openConversation(conversationId, options = {}) {
        if (!conversationId) return;
        const resultSection = getElement("analysisResultSection");
        setSidebarStatus("");

        try {
            const res = await fetch(`${API_BASE_URL}/api/chats/${encodeURIComponent(conversationId)}`, {
                credentials: "include"
            });
            const data = await parseJsonSafely(res);
            if (!res.ok || !data?.success) {
                if (res.status === 404) {
                    activeConversationId = null;
                    syncChatUrl(null);
                    renderChatSidebar();
                    return;
                }
                setSidebarStatus(data?.error || data?.message || "Unable to load conversation.");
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
                }
            }
        } catch (_err) {
            chatHistoryList.innerHTML = `<p class="muted chat-empty-text">Unable to reach server to load chat history.</p>`;
        }
    }

    if (newChatBtn) {
        newChatBtn.addEventListener("click", startNewChat);
    }

    if (chatSearchInput) {
        chatSearchInput.addEventListener("input", renderChatSidebar);
    }

    if (analysePage && isLoggedIn()) {
        loadChatHistory();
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
            if (activeConversationId) {
                formData.append("conversationId", activeConversationId);
            }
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

                if (res.status === 401) {
                    currentUser = null;
                    updateNavbar();
                    updateAnalyseAccess();
                    return;
                }

                if (!res.ok || !data.success) {
                    if (analyseMessage) {
                        analyseMessage.textContent = data.error || "Analysis failed. Please try again.";
                    }
                    return;
                }

                if (analyseMessage) {
                    analyseMessage.textContent = "Project brief generated and saved to your chat history.";
                }

                if (data.conversationId) {
                    activeConversationId = data.conversationId;
                    syncChatUrl(activeConversationId);
                }

                await renderAnalysisResult(data, resultSection);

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

                // Refresh sidebar & thread from Supabase so conversation persists across refreshes
                if (activeConversationId) {
                    await loadChatHistory();
                }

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
                                await renderAnalysisResult({ ...detailData.item.result, providerUsed: detailData.item.providerUsed }, detailSection);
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
