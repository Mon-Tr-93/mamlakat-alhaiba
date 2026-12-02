#!/usr/bin/env node
/* -------------------------------------------------------
   MAMLakat AL-HAIBA — daily flight price board
   Runs once a day (GitHub Actions) and writes data/prices.json:
     1) Travelpayouts (Aviasales Data API): cached cheapest price per day — wide coverage, approximate.
     2) Duffel: live prices for the most important routes/dates — strictly capped per month.
   Customers never call any API; the page only reads data/prices.json.

   Usage:
     node scripts/fetch-prices.mjs            real run (needs env tokens, see below)
     node scripts/fetch-prices.mjs --dry-run  show today's plan and budget, no API calls, no writes
     node scripts/fetch-prices.mjs --mock     write fake prices for local testing (no API calls, no usage change)

   Environment:
     TRAVELPAYOUTS_TOKEN   Travelpayouts API token (optional — skipped when missing)
     DUFFEL_TOKEN          Duffel access token (optional — skipped when missing)
-------------------------------------------------------- */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const SITE_DIR = join(SCRIPT_DIR, "..");
const CONFIG_PATH = join(SCRIPT_DIR, "routes.json");
const USAGE_PATH = join(SCRIPT_DIR, "state", "duffel-usage.json");
const OUTPUT_PATH = join(SITE_DIR, "data", "prices.json");

const TIME_ZONE = "Asia/Baghdad";

/* ---------- small helpers ---------- */

function readJson(path, fallback) {
    if (!existsSync(path)) {
        return fallback;
    }
    return JSON.parse(readFileSync(path, "utf8"));
}

function writeJson(path, value) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Today's date in Baghdad as YYYY-MM-DD. */
export function baghdadToday(now = new Date()) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(isoDate, days) {
    const date = new Date(`${isoDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

function monthKey(isoDate) {
    return isoDate.slice(0, 7);
}

function nextMonths(isoDate, count) {
    const months = [];
    const date = new Date(`${isoDate.slice(0, 7)}-01T00:00:00Z`);
    for (let index = 0; index < count; index += 1) {
        months.push(date.toISOString().slice(0, 7));
        date.setUTCMonth(date.getUTCMonth() + 1);
    }
    return months;
}

function applyMarkup(price, markup) {
    const value = Number(markup?.value) || 0;
    const withMarkup = markup?.type === "percent" ? price * (1 + value / 100) : price + value;
    return Math.ceil(withMarkup);
}

/* ---------- Duffel monthly budget ---------- */

/**
 * How many Duffel searches may run today.
 * The monthly cap is spread evenly over the days left in the month, so a missed
 * or failed day is redistributed — but the month total can never exceed the cap.
 */
export function computeDuffelBudget({ today, usage, monthlyCap, dailyHardMax, candidates }) {
    const month = monthKey(today);
    const state = usage && usage.month === month ? usage : { month, count: 0, days: {} };

    const [year, monthNumber] = month.split("-").map(Number);
    const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const dayOfMonth = Number(today.slice(8, 10));
    const daysLeft = daysInMonth - dayOfMonth + 1;

    const usedToday = state.days[today] || 0;
    const remaining = Math.max(0, monthlyCap - state.count);
    const todaysShare = Math.floor((remaining + usedToday) / daysLeft);

    const budget = Math.max(0, Math.min(
        todaysShare - usedToday,
        remaining,
        dailyHardMax - usedToday,
        candidates
    ));

    return { state, budget, remaining, daysLeft, usedToday, todaysShare };
}

/** Duffel search plan: every route at the nearest offset first, then the next offset, ... */
export function buildDuffelPlan(config, today) {
    const plan = [];
    for (const offset of config.duffel.dayOffsets) {
        for (const destination of config.destinations) {
            plan.push({ destination: destination.iata, date: addDays(today, offset) });
        }
    }
    return plan;
}

/* ---------- Travelpayouts (approximate, cached prices) ---------- */

async function fetchTravelpayouts(config, today, token) {
    const results = new Map(); // destination -> Map(date -> fare)
    const months = nextMonths(today, config.travelpayouts.months);
    let requests = 0;
    let failures = 0;

    for (const destination of config.destinations) {
        const fares = new Map();

        for (const month of months) {
            const url = new URL("https://api.travelpayouts.com/aviasales/v3/prices_for_dates");
            url.searchParams.set("origin", config.origin.iata);
            url.searchParams.set("destination", destination.iata);
            url.searchParams.set("departure_at", month);
            url.searchParams.set("one_way", "true");
            url.searchParams.set("currency", config.currency.toLowerCase());
            url.searchParams.set("sorting", "price");
            url.searchParams.set("unique", "false");
            url.searchParams.set("limit", "1000");

            requests += 1;

            try {
                const response = await fetch(url, {
                    headers: { "X-Access-Token": token, Accept: "application/json" },
                    signal: AbortSignal.timeout(30000)
                });

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                const body = await response.json();

                for (const item of Array.isArray(body?.data) ? body.data : []) {
                    const date = String(item.departure_at || "").slice(0, 10);
                    const price = Number(item.price);

                    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today || !Number.isFinite(price) || price <= 0) {
                        continue;
                    }

                    const current = fares.get(date);
                    if (!current || price < current.price) {
                        fares.set(date, {
                            date,
                            price,
                            currency: config.currency,
                            source: "approx",
                            airline: String(item.airline || "").slice(0, 3),
                            airlineName: "",
                            stops: Number.isFinite(Number(item.transfers)) ? Number(item.transfers) : null
                        });
                    }
                }
            } catch (error) {
                failures += 1;
                console.warn(`[travelpayouts] ${destination.iata} ${month}: ${error.message}`);
            }
        }

        results.set(destination.iata, fares);
    }

    console.log(`[travelpayouts] ${requests} requests, ${failures} failed`);
    return { results, ok: requests > failures };
}

/* ---------- Duffel (live prices, capped) ---------- */

async function duffelSearch(config, item, token) {
    const response = await fetch("https://api.duffel.com/air/offer_requests?return_offers=true&supplier_timeout=20000", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            "Duffel-Version": "v2",
            "Content-Type": "application/json",
            Accept: "application/json"
        },
        body: JSON.stringify({
            data: {
                slices: [{ origin: config.origin.iata, destination: item.destination, departure_date: item.date }],
                passengers: [{ type: "adult" }],
                cabin_class: config.duffel.cabinClass,
                max_connections: config.duffel.maxConnections
            }
        }),
        signal: AbortSignal.timeout(45000)
    });

    if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`);
        error.status = response.status;
        throw error;
    }

    const body = await response.json();
    const offers = Array.isArray(body?.data?.offers) ? body.data.offers : [];

    const priced = offers
        .map((offer) => ({ offer, amount: Number(offer.total_amount) }))
        .filter(({ amount }) => Number.isFinite(amount) && amount > 0);

    // Prefer offers in the board currency; otherwise take the cheapest in any currency.
    const inCurrency = priced.filter(({ offer }) => offer.total_currency === config.currency);
    const pool = inCurrency.length ? inCurrency : priced;
    pool.sort((a, b) => a.amount - b.amount);

    if (!pool.length) {
        return null;
    }

    const { offer, amount } = pool[0];
    const segments = offer.slices?.[0]?.segments || [];

    return {
        date: item.date,
        price: amount,
        currency: String(offer.total_currency || config.currency).slice(0, 3),
        source: "live",
        airline: String(offer.owner?.iata_code || "").slice(0, 3),
        airlineName: String(offer.owner?.name || "").slice(0, 60),
        stops: segments.length ? segments.length - 1 : null
    };
}

async function fetchDuffel(config, today, token, options = {}) {
    const results = new Map();
    const plan = buildDuffelPlan(config, today);
    const usage = readJson(USAGE_PATH, null);

    const { state, budget, remaining, daysLeft, usedToday, todaysShare } = computeDuffelBudget({
        today,
        usage,
        monthlyCap: config.duffel.monthlyCap,
        dailyHardMax: config.duffel.dailyHardMax,
        candidates: plan.length
    });

    console.log(`[duffel] month ${state.month}: used ${state.count}/${config.duffel.monthlyCap}, remaining ${remaining}, days left ${daysLeft}`);
    console.log(`[duffel] today's share ${todaysShare}, already used today ${usedToday} -> searches allowed now: ${budget}`);

    if (options.dryRun) {
        plan.slice(0, budget).forEach((item) => console.log(`  would search ${config.origin.iata} -> ${item.destination} on ${item.date}`));
        return { results, mode: "off", searched: 0 };
    }

    const mode = token.startsWith("duffel_test_") ? "test" : "live";
    let searched = 0;

    for (const item of plan.slice(0, budget)) {
        // Count the search BEFORE sending it and save immediately, so a crash can never under-count.
        state.count += 1;
        state.days[today] = (state.days[today] || 0) + 1;
        writeJson(USAGE_PATH, state);
        searched += 1;

        try {
            const fare = await duffelSearch(config, item, token);

            if (fare) {
                if (!results.has(item.destination)) {
                    results.set(item.destination, new Map());
                }
                results.get(item.destination).set(item.date, fare);
            }
        } catch (error) {
            console.warn(`[duffel] ${item.destination} ${item.date}: ${error.message}`);

            if (error.status === 401 || error.status === 403 || error.status === 429) {
                console.warn("[duffel] stopping for today (auth or rate-limit error).");
                break;
            }
        }

        await sleep(config.duffel.delayBetweenRequestsMs);
    }

    console.log(`[duffel] searched ${searched}, month total now ${state.count}/${config.duffel.monthlyCap}`);
    return { results, mode, searched };
}

/* ---------- mock data (local testing only) ---------- */

function mockSources(config, today) {
    const approx = new Map();
    const live = new Map();
    const airlines = ["IA", "TK", "FZ", "QR", "RJ", "MS", "W5", "ME", "PC"];

    config.destinations.forEach((destination, index) => {
        const fares = new Map();
        for (let day = 1; day <= 60; day += 1) {
            if ((day + index) % 3 === 0) {
                continue;
            }
            const date = addDays(today, day);
            fares.set(date, {
                date,
                price: 120 + index * 35 + ((day * 37) % 90),
                currency: config.currency,
                source: "approx",
                airline: airlines[(index + day) % airlines.length],
                airlineName: "",
                stops: day % 4 === 0 ? 1 : 0
            });
        }
        approx.set(destination.iata, fares);

        const liveFares = new Map();
        config.duffel.dayOffsets.forEach((offset) => {
            const date = addDays(today, offset);
            liveFares.set(date, {
                date,
                price: 140 + index * 35 + offset,
                currency: config.currency,
                source: "live",
                airline: airlines[index % airlines.length],
                airlineName: "",
                stops: offset > 30 ? 1 : 0
            });
        });
        live.set(destination.iata, liveFares);
    });

    return { approx, live };
}

/* ---------- merge + write ---------- */

export function mergeFares(config, approx, live) {
    return config.destinations.map((destination) => {
        const byDate = new Map(approx.get(destination.iata) || []);

        // A live Duffel price always replaces the cached one for the same date.
        for (const [date, fare] of live.get(destination.iata) || []) {
            byDate.set(date, fare);
        }

        const fares = [...byDate.values()]
            .sort((a, b) => a.date.localeCompare(b.date))
            .map((fare) => ({ ...fare, price: applyMarkup(fare.price, config.markup) }));

        return {
            iata: destination.iata,
            nameAr: destination.nameAr,
            countryAr: destination.countryAr,
            fares
        };
    });
}

async function main() {
    const args = new Set(process.argv.slice(2));
    const dryRun = args.has("--dry-run");
    const mock = args.has("--mock");

    const config = readJson(CONFIG_PATH, null);
    if (!config) {
        throw new Error(`Missing ${CONFIG_PATH}`);
    }

    const today = baghdadToday();
    console.log(`Flight price board — ${today} (${TIME_ZONE})${dryRun ? " [dry run]" : ""}${mock ? " [mock]" : ""}`);

    let approx = new Map();
    let live = new Map();
    let duffelMode = "off";
    let travelpayoutsOk = false;

    if (mock) {
        ({ approx, live } = mockSources(config, today));
        duffelMode = "mock";
        travelpayoutsOk = true;
    } else {
        const tpToken = process.env.TRAVELPAYOUTS_TOKEN || "";
        const duffelToken = process.env.DUFFEL_TOKEN || "";

        if (dryRun) {
            await fetchDuffel(config, today, "", { dryRun: true });
            return;
        }

        if (tpToken) {
            const tp = await fetchTravelpayouts(config, today, tpToken);
            approx = tp.results;
            travelpayoutsOk = tp.ok;
        } else {
            console.warn("[travelpayouts] TRAVELPAYOUTS_TOKEN not set — skipped.");
        }

        if (duffelToken) {
            const duffel = await fetchDuffel(config, today, duffelToken);
            live = duffel.results;
            duffelMode = duffel.mode;
        } else {
            console.warn("[duffel] DUFFEL_TOKEN not set — skipped.");
        }
    }

    const destinations = mergeFares(config, approx, live);
    const total = destinations.reduce((sum, destination) => sum + destination.fares.length, 0);
    const liveCount = destinations.reduce((sum, destination) => sum + destination.fares.filter((fare) => fare.source === "live").length, 0);

    if (!total) {
        // Never replace a working board with an empty one.
        console.warn("No prices collected — keeping the previous data/prices.json.");
        process.exitCode = 1;
        return;
    }

    writeJson(OUTPUT_PATH, {
        generatedAt: new Date().toISOString(),
        generatedDate: today,
        currency: config.currency,
        origin: config.origin,
        duffelMode,
        travelpayoutsOk,
        destinations
    });

    console.log(`Wrote ${OUTPUT_PATH}: ${total} fares (${liveCount} live).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
}
