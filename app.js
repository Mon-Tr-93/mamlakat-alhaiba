/* -------------------------------------------------------
   MAMLakat AL-HAIBA — site interactions and booking tools
   Readable source: one operation per line for easy editing.
-------------------------------------------------------- */
(function () {
    "use strict";

    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

    const OWNER_WA = "9647822507024";

    const BOOKING_TYPES = {
        flight: "حجز طيران",
        hotel: "حجز فندق",
        tour: "رحلة سياحية",
        program: "برنامج سياحي",
        offer: "عرض خاص",
        other: "استفسار"
    };

    const STATUSES = ["جديد", "قيد المعالجة", "تم الحجز فعلياً", "ملغي"];

    // Maximum length for each booking field (keep in sync with firestore.rules).
    const FIELD_LIMITS = {
        name: 100,
        phone: 25,
        item: 150,
        from: 80,
        to: 80,
        date: 10,
        back: 10,
        persons: 3,
        cls: 30,
        notes: 1000
    };

    function randomToken(length) {
        const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
        const values = new Uint32Array(length);
        window.crypto.getRandomValues(values);
        return Array.from(values, (value) => alphabet[value % alphabet.length]).join("");
    }

    const FIELD_LABELS = {
        name: "الاسم",
        phone: "الهاتف",
        item: "الخدمة",
        from: "من",
        to: "إلى",
        date: "التاريخ",
        back: "العودة",
        persons: "العدد",
        cls: "الدرجة",
        notes: "ملاحظات"
    };

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, (character) => {
            const entities = {
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            };
            return entities[character];
        });
    }

    // Converts Arabic-Indic / Persian digits to Latin digits.
    function toLatinDigits(value) {
        return String(value ?? "")
            .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
            .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0));
    }

    // Normalises a customer phone number into international format for wa.me links.
    function toWhatsAppNumber(value) {
        let digits = toLatinDigits(value).replace(/\D/g, "");

        if (digits.startsWith("00")) {
            digits = digits.slice(2);
        }

        if (digits.startsWith("0")) {
            digits = `964${digits.slice(1)}`;
        } else if (digits.length === 10 && digits.startsWith("7")) {
            digits = `964${digits}`;
        }

        return digits;
    }

    function isValidPhone(value) {
        const digits = toLatinDigits(value).replace(/\D/g, "");
        return digits.length >= 7 && digits.length <= 15;
    }

    function initMenu() {
        const toggle = $(".menu-toggle");
        const nav = $(".mobile-nav");

        if (!toggle || !nav) {
            return;
        }

        const setMenuState = (isOpen) => {
            nav.classList.toggle("is-open", isOpen);
            toggle.classList.toggle("is-open", isOpen);
            document.body.classList.toggle("menu-open", isOpen);
            toggle.setAttribute("aria-expanded", String(isOpen));
            toggle.setAttribute("aria-label", isOpen ? "إغلاق القائمة" : "فتح القائمة");
        };

        const closeMenu = () => setMenuState(false);

        toggle.addEventListener("click", () => {
            setMenuState(!nav.classList.contains("is-open"));
        });

        $$("a", nav).forEach((link) => {
            link.addEventListener("click", closeMenu);
        });

        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                closeMenu();
            }
        });
    }

    function initRevealAnimations() {
        const elements = $$('[data-reveal]');

        if (!elements.length) {
            return;
        }

        if (!("IntersectionObserver" in window)) {
            elements.forEach((element) => element.classList.add("is-visible"));
            return;
        }

        const observer = new IntersectionObserver((entries, currentObserver) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    entry.target.classList.add("is-visible");
                    currentObserver.unobserve(entry.target);
                }
            });
        }, {
            threshold: 0.12,
            rootMargin: "0px 0px -35px 0px"
        });

        elements.forEach((element) => observer.observe(element));
    }

    function initSceneAnimations() {
        const scenes = $$(".destination-scene");

        if (!scenes.length || !("IntersectionObserver" in window)) {
            return;
        }

        const sceneObserver = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                entry.target.classList.toggle("is-visible", entry.isIntersecting);
            });
        }, {
            threshold: 0.35
        });

        scenes.forEach((scene) => sceneObserver.observe(scene));
    }

    function initFooterYear() {
        $$('[data-year]').forEach((element) => {
            element.textContent = String(new Date().getFullYear());
        });
    }

    function initDateInputs() {
        const today = new Date();
        const localToday = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
            .toISOString()
            .slice(0, 10);

        $$('input[type="date"]').forEach((input) => {
            input.min = localToday;
        });
    }

    // Hero video: only on screens >= 768px, never with data-saver or reduced motion.
    // Phones keep the still hero image, which saves ~4 MB per visit.
    function initHeroVideo() {
        const video = $(".hero-video");

        if (!video) {
            return;
        }

        const connection = navigator.connection || {};
        const slowNetwork = /(^|-)2g$/.test(connection.effectiveType || "");
        const skipVideo = !window.matchMedia("(min-width: 768px)").matches
            || window.matchMedia("(prefers-reduced-motion: reduce)").matches
            || connection.saveData === true
            || slowNetwork;

        const markUnavailable = () => {
            video.classList.remove("is-playing");
            video.classList.add("video-unavailable");
        };

        if (skipVideo) {
            markUnavailable();
            return;
        }

        const source = window.matchMedia("(min-width: 1280px)").matches
            ? video.dataset.srcHd
            : video.dataset.srcSd;

        if (!source) {
            markUnavailable();
            return;
        }

        video.addEventListener("error", markUnavailable);
        video.addEventListener("playing", () => video.classList.add("is-playing"), { once: true });

        video.src = source;
        video.preload = "auto";

        const playPromise = video.play();

        if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(markUnavailable);
        }
    }

    // Background images marked with data-lazy-bg are loaded only when they come near
    // the screen, and are requested at the size actually needed by the element.
    function initLazyBackgrounds() {
        const elements = $$("[data-lazy-bg]");

        if (!elements.length) {
            return;
        }

        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

        // A few fixed sizes only, so the image CDN can serve cached copies to every visitor.
        const WIDTH_STEPS = [400, 800, 1200, 1600, 1800];
        const HEIGHT_STEPS = [1200, 1600, 2000];
        const pickStep = (value, steps) => steps.find((step) => step >= value) || steps[steps.length - 1];

        const loadBackground = (element) => {
            const match = (element.getAttribute("style") || "").match(/(--[\w-]+)\s*:\s*url\(['"]?([^'")]+)['"]?\)/);

            if (match) {
                const [, variable, originalUrl] = match;
                let url = originalUrl;

                try {
                    const parsed = new URL(originalUrl);

                    if (parsed.hostname === "images.unsplash.com") {
                        const maxWidth = Number(parsed.searchParams.get("w")) || 1800;
                        const rect = element.getBoundingClientRect();
                        const neededWidth = Math.max(rect.width, 320) * pixelRatio;
                        const neededHeight = Math.max(rect.height, 240) * pixelRatio;

                        parsed.searchParams.set("w", String(Math.min(maxWidth, pickStep(neededWidth, WIDTH_STEPS))));

                        // Portrait areas (phones) get a portrait crop so "cover" does not upscale a landscape photo.
                        if (rect.height > rect.width) {
                            parsed.searchParams.set("h", String(pickStep(neededHeight, HEIGHT_STEPS)));
                        }

                        url = parsed.toString();
                    }
                } catch (error) {
                    url = originalUrl;
                }

                element.style.setProperty(variable, `url('${url}')`);
            }

            element.classList.add("bg-ready");
        };

        if (!("IntersectionObserver" in window)) {
            elements.forEach(loadBackground);
            return;
        }

        const observer = new IntersectionObserver((entries, currentObserver) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    loadBackground(entry.target);
                    currentObserver.unobserve(entry.target);
                }
            });
        }, {
            rootMargin: "100% 0px"
        });

        elements.forEach((element) => observer.observe(element));
    }

    function initDestinationFilters() {
        const group = $("[data-filter-group]");
        const cards = $$(".travel-card");

        if (!group || !cards.length) {
            return;
        }

        const buttons = $$('[data-filter]', group);

        buttons.forEach((button) => {
            button.addEventListener("click", () => {
                const filter = button.dataset.filter;

                buttons.forEach((item) => {
                    const isSelected = item === button;
                    item.classList.toggle("is-selected", isSelected);
                    item.setAttribute("aria-pressed", String(isSelected));
                });

                // Each card declares its own region: data-region="inside" | "outside".
                cards.forEach((card) => {
                    card.hidden = filter !== "all" && card.dataset.region !== filter;
                });
            });
        });
    }

    function getSavedBookingIds() {
        try {
            return JSON.parse(localStorage.getItem("mh_ids") || "[]");
        } catch (error) {
            return [];
        }
    }

    function saveBookingId(id) {
        try {
            const ids = getSavedBookingIds();
            ids.push(id);
            localStorage.setItem("mh_ids", JSON.stringify(ids));
        } catch (error) {
            // The Firestore record is still saved even when local storage is unavailable.
        }
    }

    function buildSummary(record) {
        return Object.entries(record.data || {})
            .filter(([key, value]) => value && key !== "name" && key !== "phone")
            .map(([key, value]) => `${escapeHTML(FIELD_LABELS[key] || key)}: ${escapeHTML(value)}`)
            .join(" | ");
    }

    async function loadMyBookings() {
        const container = $("#mine");

        if (!container || !window.db) {
            return;
        }

        const ids = getSavedBookingIds();

        if (!ids.length) {
            container.innerHTML = '<div class="empty-state">لا توجد حجوزات مسجلة على هذا الجهاز بعد.</div>';
            return;
        }

        container.innerHTML = '<div class="empty-state">جاري تحميل حجوزاتك...</div>';

        try {
            const snapshots = await Promise.all(
                ids.map((id) => window.db.collection("bookings").doc(id).get().catch(() => null))
            );

            const records = snapshots
                .filter((snapshot) => snapshot && snapshot.exists)
                .map((snapshot) => snapshot.data())
                .reverse();

            if (!records.length) {
                container.innerHTML = '<div class="empty-state">لا توجد حجوزات محفوظة حالياً.</div>';
                return;
            }

            container.innerHTML = records.map((record) => {
                const status = escapeHTML(record.status || "جديد");
                const statusClass = status === "تم الحجز فعلياً" ? "ok" : status === "ملغي" ? "no" : "";

                return `
                    <article class="booking-record">
                        <strong>${escapeHTML(record.ref || "طلب حجز")}</strong>
                        <span class="status ${statusClass}">${status}</span>
                        <p>${escapeHTML(BOOKING_TYPES[record.type] || "")}</p>
                        <p>${buildSummary(record)}</p>
                    </article>
                `;
            }).join("");
        } catch (error) {
            container.innerHTML = '<div class="empty-state">تعذّر تحميل الحجوزات. تأكد من الاتصال بالإنترنت.</div>';
        }
    }

    function initBookingForms() {
        const forms = $$("form.bk");

        if (!forms.length) {
            return;
        }

        const query = new URLSearchParams(window.location.search);
        const itemInput = $('[name="item"]');
        const typeInput = $('[name="type"]');

        const applyQueryDefaults = () => {
            if (itemInput && query.has("item")) {
                itemInput.value = query.get("item").slice(0, FIELD_LIMITS.item);
            }

            if (typeInput && query.has("type") && BOOKING_TYPES[query.get("type")]) {
                typeInput.value = query.get("type");
            }
        };

        applyQueryDefaults();

        forms.forEach((form) => {
            const phoneInput = $('[name="phone"]', form);
            const dateInput = $('[name="date"]', form);
            const backInput = $('[name="back"]', form);

            if (phoneInput) {
                phoneInput.addEventListener("input", () => phoneInput.setCustomValidity(""));
            }

            // The return date can never be before the departure date.
            if (dateInput && backInput) {
                const syncReturnMin = () => {
                    backInput.min = dateInput.value || dateInput.min;
                    backInput.setCustomValidity("");
                };

                dateInput.addEventListener("change", syncReturnMin);
                backInput.addEventListener("input", () => backInput.setCustomValidity(""));
            }

            form.addEventListener("submit", async (event) => {
                event.preventDefault();

                if (phoneInput && !isValidPhone(phoneInput.value)) {
                    phoneInput.setCustomValidity("اكتب رقم هاتف صحيح (من 7 إلى 15 رقماً).");
                    phoneInput.reportValidity();
                    return;
                }

                if (dateInput && backInput && backInput.value && dateInput.value && backInput.value < dateInput.value) {
                    backInput.setCustomValidity("تاريخ العودة لازم يكون بعد تاريخ السفر أو بنفس اليوم.");
                    backInput.reportValidity();
                    return;
                }

                if (!window.db || !window.firebase) {
                    window.alert("خدمة الحجز غير متصلة حالياً. يرجى التواصل معنا هاتفياً أو عبر واتساب.");
                    return;
                }

                const submitButton = $('button[type="submit"]', form) || $("button", form);
                const originalText = submitButton ? submitButton.innerHTML : "";

                if (submitButton) {
                    submitButton.disabled = true;
                    submitButton.textContent = "جاري إرسال الطلب...";
                }

                const rawData = Object.fromEntries(new FormData(form));
                const requestedType = rawData.type || form.dataset.type || "other";
                const type = BOOKING_TYPES[requestedType] ? requestedType : "other";
                delete rawData.type;

                // Keep only known fields, trimmed and length-limited (matches firestore.rules).
                const formData = {};
                Object.keys(FIELD_LIMITS).forEach((key) => {
                    if (key in rawData) {
                        formData[key] = String(rawData[key]).trim().slice(0, FIELD_LIMITS[key]);
                    }
                });

                if (formData.phone) {
                    formData.phone = toLatinDigits(formData.phone);
                }

                const reference = `MH-${Date.now().toString().slice(-6)}`;
                const documentId = `${reference}-${randomToken(12)}`;

                const record = {
                    ref: reference,
                    type,
                    data: formData,
                    status: "جديد",
                    created: new Date().toLocaleString("ar-IQ"),
                    createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
                };

                try {
                    await window.db.collection("bookings").doc(documentId).set(record);
                    saveBookingId(documentId);

                    const message = `طلب حجز جديد (${reference})\n${BOOKING_TYPES[type] || ""}\n` +
                        Object.entries(formData)
                            .filter(([, value]) => value)
                            .map(([key, value]) => `${FIELD_LABELS[key] || key}: ${value}`)
                            .join("\n");

                    const done = $("#done");

                    if (done) {
                        done.style.display = "block";
                        done.innerHTML = `
                            <strong>تم تسجيل طلبك برقم ${escapeHTML(reference)}</strong>
                            <p>سنتواصل معك لمراجعة التفاصيل وتأكيد الحجز.</p>
                            <a href="https://wa.me/${OWNER_WA}?text=${encodeURIComponent(message)}" target="_blank" rel="noopener noreferrer">تأكيد سريع عبر واتساب</a>
                            <a class="alt-link" href="booking.html#mine-wrap">متابعة حجوزاتي</a>
                        `;
                        done.scrollIntoView({ behavior: "smooth", block: "center" });
                    }

                    form.reset();
                    applyQueryDefaults();
                    await loadMyBookings();
                } catch (error) {
                    window.alert("تعذّر إرسال الحجز. تأكد من الاتصال وحاول مرة ثانية.");
                } finally {
                    if (submitButton) {
                        submitButton.disabled = false;
                        submitButton.innerHTML = originalText;
                    }
                }
            });
        });

        loadMyBookings();
    }

    function initAdmin() {
        const adminBox = $("#admin");
        const loginForm = $("#loginForm");

        if (!adminBox || !loginForm || !window.auth || !window.db) {
            return;
        }

        const loginPanel = $("#admin-login");
        const adminPanel = $("#admin-panel");
        const loginError = $("#loginErr");
        const logoutButton = $("#logout");
        let unsubscribe = null;

        function renderBookings(snapshots) {
            if (snapshots.empty) {
                adminBox.innerHTML = '<div class="empty-state">لا توجد حجوزات حتى الآن.</div>';
                return;
            }

            adminBox.innerHTML = snapshots.docs.map((document) => {
                const record = document.data();
                const docId = escapeHTML(document.id);
                const personName = escapeHTML(record.data?.name || "بدون اسم");
                const rawPhone = toLatinDigits(record.data?.phone || "");
                const phone = escapeHTML(rawPhone);
                const telPhone = escapeHTML(rawPhone.replace(/[^\d+]/g, ""));
                const waPhone = toWhatsAppNumber(rawPhone);
                const typeName = escapeHTML(BOOKING_TYPES[record.type] || "طلب آخر");
                const reference = escapeHTML(record.ref || document.id);
                const summary = buildSummary(record);
                const status = STATUSES.includes(record.status) ? record.status : "جديد";
                const created = escapeHTML(record.created || "");
                const waLink = waPhone
                    ? `<a href="https://wa.me/${waPhone}" target="_blank" rel="noopener noreferrer">واتساب الزبون</a>`
                    : "";

                return `
                    <article class="admin-record">
                        <div class="admin-record-head">
                            <div>
                                <strong>${reference}</strong>
                                <p>${typeName} · ${created}</p>
                                <p>الاسم: ${personName} · الهاتف: <a href="tel:${telPhone}">${phone}</a></p>
                                <p>${summary}</p>
                            </div>
                            <span class="status">${escapeHTML(status)}</span>
                        </div>
                        <select data-status-id="${docId}" aria-label="تغيير حالة الحجز">
                            ${STATUSES.map((item) => `<option ${item === status ? "selected" : ""}>${item}</option>`).join("")}
                        </select>
                        <div class="admin-actions">
                            ${waLink}
                            <button type="button" data-delete-id="${docId}">حذف الطلب</button>
                        </div>
                    </article>
                `;
            }).join("");

            $$('[data-status-id]', adminBox).forEach((select) => {
                select.addEventListener("change", async () => {
                    select.disabled = true;

                    try {
                        await window.db.collection("bookings")
                            .doc(select.dataset.statusId)
                            .update({ status: select.value });
                    } catch (error) {
                        window.alert("تعذّر تحديث حالة الحجز. تأكد من الاتصال ومن صلاحيات الحساب.");
                    } finally {
                        select.disabled = false;
                    }
                });
            });

            $$('[data-delete-id]', adminBox).forEach((button) => {
                button.addEventListener("click", async () => {
                    const shouldDelete = window.confirm("تريد حذف هذا الحجز؟ لا يمكن التراجع عن الحذف.");

                    if (!shouldDelete) {
                        return;
                    }

                    button.disabled = true;

                    try {
                        await window.db.collection("bookings")
                            .doc(button.dataset.deleteId)
                            .delete();
                    } catch (error) {
                        button.disabled = false;
                        window.alert("تعذّر حذف الحجز. تأكد من الاتصال ومن صلاحيات الحساب.");
                    }
                });
            });
        }

        function startListening() {
            if (unsubscribe) {
                unsubscribe();
                unsubscribe = null;
            }

            unsubscribe = window.db.collection("bookings")
                .orderBy("createdAt", "desc")
                .onSnapshot(renderBookings, () => {
                    adminBox.innerHTML = '<div class="empty-state">لا تملك صلاحية عرض الحجوزات. راجع قواعد أمان Firebase.</div>';
                });
        }

        window.auth.onAuthStateChanged((user) => {
            loginPanel.hidden = Boolean(user);
            adminPanel.hidden = !user;

            if (unsubscribe) {
                unsubscribe();
                unsubscribe = null;
            }

            if (user) {
                startListening();
            }
        });

        loginForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            loginError.textContent = "";
            const formData = new FormData(loginForm);

            try {
                await window.auth.signInWithEmailAndPassword(
                    formData.get("email"),
                    formData.get("password")
                );
            } catch (error) {
                loginError.textContent = "البريد الإلكتروني أو كلمة المرور غير صحيحة.";
            }
        });

        logoutButton.addEventListener("click", () => {
            window.auth.signOut();
        });
    }

    /* -------------------------------------------------------
       Flight price board (flights.html)
       Reads data/prices.json, produced every morning by scripts/fetch-prices.mjs
       (Travelpayouts = approximate prices, Duffel = prices confirmed today).
    -------------------------------------------------------- */
    const AIRLINE_NAMES = {
        IA: "الخطوط الجوية العراقية",
        IF: "فلاي بغداد",
        TK: "الخطوط التركية",
        PC: "بيغاسوس",
        XQ: "صن إكسبرس",
        VF: "أجيت (AJet)",
        FZ: "فلاي دبي",
        EK: "طيران الإمارات",
        G9: "العربية للطيران",
        QR: "الخطوط القطرية",
        RJ: "الملكية الأردنية",
        MS: "مصر للطيران",
        ME: "طيران الشرق الأوسط",
        W5: "ماهان إير",
        IR: "إيران إير",
        EP: "آسمان",
        QB: "قشم إير",
        GF: "طيران الخليج",
        WY: "الطيران العُماني",
        SV: "الخطوط السعودية",
        XY: "طيران ناس",
        J9: "طيران الجزيرة",
        KU: "الخطوط الكويتية",
        ZZ: "شركة تجريبية"
    };

    const FARES_INITIAL_COUNT = 12;
    const FARES_MAX_AGE_DAYS = 7;

    function baghdadToday() {
        return new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Baghdad",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).format(new Date());
    }

    function daysBetween(fromIso, toIso) {
        return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
    }

    const fareDateFormat = new Intl.DateTimeFormat("ar-IQ-u-nu-latn", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC"
    });

    function formatFareDate(isoDate) {
        return fareDateFormat.format(new Date(`${isoDate}T00:00:00Z`));
    }

    function formatPrice(price, currency) {
        const amount = Math.round(Number(price)).toLocaleString("en-US");
        const text = currency === "USD" ? `${amount}$` : `${amount} ${currency}`;
        // Left-to-right isolate, so "147$" is not flipped to "$147" inside Arabic text.
        return `⁦${text}⁩`;
    }

    function describeStops(stops) {
        if (stops === 0) {
            return "رحلة مباشرة";
        }
        if (stops === 1) {
            return "توقف واحد";
        }
        if (Number.isFinite(stops) && stops > 1) {
            return `${stops} توقفات`;
        }
        return "";
    }

    function airlineLabel(fare) {
        return AIRLINE_NAMES[fare.airline] || fare.airlineName || fare.airline || "";
    }

    async function initFareBoard() {
        const section = $("#fares");

        if (!section) {
            return;
        }

        const tabs = $("#fares-destinations");
        const grid = $("#fare-grid");
        const summary = $("#fares-summary");
        const notice = $("#fares-notice");
        const updated = $("#fares-updated");
        const moreButton = $("#fares-more");
        const form = $("form.bk");
        const picked = $("#fare-picked");

        let board;

        try {
            const response = await fetch("data/prices.json", { cache: "no-cache" });
            if (!response.ok) {
                return;
            }
            board = await response.json();
        } catch (error) {
            return; // No board yet: the page keeps working with the request form only.
        }

        const today = baghdadToday();
        const age = board.generatedDate ? daysBetween(board.generatedDate, today) : Infinity;

        if (!Array.isArray(board.destinations) || age > FARES_MAX_AGE_DAYS) {
            return; // Too old to be useful — better to show nothing than wrong prices.
        }

        const destinations = board.destinations
            .map((destination) => ({
                ...destination,
                fares: (destination.fares || []).filter((fare) => fare.date >= today && Number(fare.price) > 0)
            }))
            .filter((destination) => destination.fares.length);

        if (!destinations.length) {
            return;
        }

        const notices = [];
        if (board.duffelMode === "test" || board.duffelMode === "mock") {
            notices.push("هذه بيانات تجريبية لعرض شكل الصفحة فقط، وليست أسعاراً حقيقية.");
        }
        if (age >= 2) {
            notices.push(`آخر تحديث للأسعار قبل ${age} أيام، وقد تكون تغيّرت.`);
        }
        if (notices.length) {
            notice.textContent = notices.join(" ");
            notice.hidden = false;
        }

        updated.textContent = `آخر تحديث: ${formatFareDate(board.generatedDate)} · الأسعار لشخص بالغ واحد، ذهاب فقط، درجة اقتصادية.`;

        let current = destinations[0];
        let showAll = false;

        const renderTabs = () => {
            tabs.innerHTML = destinations.map((destination) => {
                const isSelected = destination === current;
                return `<button class="filter-chip${isSelected ? " is-selected" : ""}" type="button" aria-pressed="${isSelected}" data-dest="${escapeHTML(destination.iata)}">${escapeHTML(destination.nameAr)}</button>`;
            }).join("");
        };

        const renderFares = () => {
            const fares = current.fares;
            const cheapest = fares.reduce((best, fare) => (!best || fare.price < best.price ? fare : best), null);
            const visible = showAll ? fares : fares.slice(0, FARES_INITIAL_COUNT);

            summary.innerHTML = cheapest
                ? `أرخص سعر إلى <strong>${escapeHTML(current.nameAr)}</strong> خلال الفترة القادمة: <strong>${escapeHTML(formatPrice(cheapest.price, cheapest.currency))}</strong> يوم ${escapeHTML(formatFareDate(cheapest.date))}`
                : "";

            grid.innerHTML = visible.map((fare, index) => {
                const isLive = fare.source === "live";
                const isCheapest = fare === cheapest;
                const details = [airlineLabel(fare), describeStops(fare.stops)].filter(Boolean).join(" · ");

                return `
                    <article class="fare-card${isLive ? " is-live" : ""}${isCheapest ? " is-cheapest" : ""}">
                        <div class="fare-card-top">
                            <span class="fare-badge ${isLive ? "is-live" : "is-approx"}">${isLive ? "مؤكد اليوم" : "تقريبي"}</span>
                            ${isCheapest ? '<span class="fare-badge is-best">الأرخص</span>' : ""}
                        </div>
                        <time datetime="${escapeHTML(fare.date)}">${escapeHTML(formatFareDate(fare.date))}</time>
                        <strong class="fare-price"><small>من</small> ${escapeHTML(formatPrice(fare.price, fare.currency))}</strong>
                        <p class="fare-details">${escapeHTML(details)}</p>
                        <button class="fare-book" type="button" data-index="${index}">احجز هذا السعر <span aria-hidden="true">←</span></button>
                    </article>
                `;
            }).join("");

            moreButton.hidden = showAll || fares.length <= FARES_INITIAL_COUNT;
        };

        const pickFare = (fare) => {
            if (!form) {
                return;
            }

            const toInput = $('[name="to"]', form);
            const dateInput = $('[name="date"]', form);
            const itemInput = $('[name="item"]', form);
            const nameInput = $('[name="name"]', form);
            const priceText = formatPrice(fare.price, fare.currency);
            const kind = fare.source === "live" ? "مؤكد اليوم" : "تقريبي";
            const airline = airlineLabel(fare);

            if (toInput) {
                toInput.value = current.nameAr;
            }
            if (dateInput) {
                dateInput.value = fare.date;
                dateInput.dispatchEvent(new Event("change"));
            }
            if (itemInput) {
                itemInput.value = `سعر معروض ${priceText} (${kind})${airline ? ` - ${airline}` : ""} - ${fare.date}`
                    .replace(/[⁦-⁩]/g, "")
                    .slice(0, FIELD_LIMITS.item);
            }
            if (picked) {
                picked.textContent = `اخترت: ${current.nameAr} يوم ${formatFareDate(fare.date)} بسعر يبدأ من ${priceText} (${kind}). أكمل بياناتك ونتواصل وياك لتأكيد السعر.`;
                picked.hidden = false;
            }

            $("#flight-request").scrollIntoView({ behavior: "smooth", block: "start" });
            if (nameInput) {
                window.setTimeout(() => nameInput.focus({ preventScroll: true }), 600);
            }
        };

        tabs.addEventListener("click", (event) => {
            const button = event.target.closest("[data-dest]");
            if (!button) {
                return;
            }
            current = destinations.find((destination) => destination.iata === button.dataset.dest) || current;
            showAll = false;
            renderTabs();
            renderFares();
        });

        grid.addEventListener("click", (event) => {
            const button = event.target.closest(".fare-book");
            if (!button) {
                return;
            }
            const visible = showAll ? current.fares : current.fares.slice(0, FARES_INITIAL_COUNT);
            const fare = visible[Number(button.dataset.index)];
            if (fare) {
                pickFare(fare);
            }
        });

        moreButton.addEventListener("click", () => {
            showAll = true;
            renderFares();
        });

        if (form) {
            // After a successful request the form is reset: forget the chosen fare too.
            form.addEventListener("reset", () => {
                window.setTimeout(() => {
                    const itemInput = $('[name="item"]', form);
                    if (itemInput) {
                        itemInput.value = "";
                    }
                    if (picked) {
                        picked.hidden = true;
                    }
                });
            });
        }

        // Show the "confirmed today" legend only when the board actually has live prices.
        const liveLegend = $("#fares-legend-live");
        if (liveLegend) {
            liveLegend.hidden = !destinations.some((destination) => destination.fares.some((fare) => fare.source === "live"));
        }

        renderTabs();
        renderFares();
        section.hidden = false;
    }

    document.addEventListener("DOMContentLoaded", () => {
        initMenu();
        initRevealAnimations();
        initSceneAnimations();
        initFooterYear();
        initDateInputs();
        initLazyBackgrounds();
        initHeroVideo();
        initDestinationFilters();
        initBookingForms();
        initFareBoard();
        initAdmin();
    });
})();
