
const SUPABASE_URL = "https://ugbzzervmhejpicaayjc.supabase.co";
const API_URL = "https://sattamatkaapi.live/api/results/board";

// केवल 12 approved markets.
// Laxmi Day और Laxmi Day Night इसमें शामिल नहीं हैं.
const MARKETS = {
  "sridevi": {
    table: "sridevi",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
  "time-bazar": {
    table: "time bazar",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
  "madhur-day": {
    table: "madhur day",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
  "milan-day": {
    table: "milan day",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
  "rajdhani-day": {
    table: "rajdhani day",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
 "kalyan": {
  table: "kalyan records",
  date: "record_date",
  open: "open_panel",
  jodi: "jodi",
  close: "close_panel"
  },
  "sridevi-night": {
    table: "sridevi night",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
  "madhur-night": {
    table: "madhur night",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
  "milan-night": {
    table: "milan night",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
  "rajdhani-night": {
    table: "rajdhani night",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
  "main-bazar": {
    table: "main bazar",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  },
  "kalyan-night": {
    table: "kalyan night",
    date: "record_date",
    open: "open_panel",
    jodi: "jodi",
    close: "close_panel"
  }
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });
}

function cleanValue(value, type) {
  if (value === undefined || value === null) return "";

  const valueText = String(value).trim();

  if (!valueText || /^[*-]+$/.test(valueText)) return "";

  if (type === "jodi") {
    return /^\d{1,2}\*?$/.test(valueText) ? valueText : "";
  }

  return /^\d{3}$/.test(valueText) ? valueText : "";
}

function isTrue(value) {
  return value === true || value === "true" || value === 1;
}

function shouldReplace(oldValue, newValue) {
  const oldText = String(oldValue ?? "").trim();
  const newText = String(newValue ?? "").trim();

  if (!newText) return false;
  if (!oldText || /^[*-]+$/.test(oldText)) return true;

  // Partial jodi जैसे 4* को final jodi जैसे 45 से बदलने दें.
  if (oldText.includes("*") && !newText.includes("*")) return true;

  // पहले से मौजूद पूरा result सुरक्षित रखें.
  return false;
}

async function supabaseFetch(table, env, query = "", options = {}) {
  const url =
    `${SUPABASE_URL}/rest/v1/${encodeURIComponent(table)}${query}`;

  return fetch(url, {
    ...options,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...options.headers
    }
  });
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") {
    return json({ ok: false, error: "Method not allowed" }, 405);
  }

  if (!env.SYNC_TRIGGER_SECRET) {
    return json({ ok: false, error: "SYNC_TRIGGER_SECRET missing" }, 500);
  }

  const authorization = request.headers.get("Authorization") || "";

  if (authorization !== `Bearer ${env.SYNC_TRIGGER_SECRET}`) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  if (!env.MTK_API_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return json({ ok: false, error: "Cloudflare secrets missing" }, 500);
  }

  // Default = TEST ONLY. Database writes require ?mode=sync.
  const url = new URL(request.url);
  const dryRun = url.searchParams.get("mode") !== "sync";

  try {
    const apiResponse = await fetch(API_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${env.MTK_API_KEY}`,
        Accept: "application/json"
      }
    });

    if (!apiResponse.ok) {
      const details = await apiResponse.text();

      return json({
        ok: false,
        error: "SattaMatkaAPI request failed",
        status: apiResponse.status,
        details: details.slice(0, 400)
      }, 502);
    }

    const payload = await apiResponse.json();
    const rows = payload?.data;

if (!Array.isArray(rows)) {
  return json({
    ok: false,
    error: "Invalid API response",
    receivedKeys: Object.keys(payload || {})
  }, 502);
}

const approvedApiDebug = rows
  .filter(item => MARKETS[String(item.slug || "").trim().toLowerCase()])
  .map(item => ({
    market: item.slug,
    date: item.resultDate,
    fields: Object.keys(item),
    apiData: item
  }));

console.log(
  "ALL 12 MARKETS API DATA:",
  JSON.stringify(approvedApiDebug)
);

    let matched = 0;
    let saved = 0;
    let skipped = 0;
    const preview = [];
    const errors = [];

    for (const item of rows) {
      const slug = String(item.slug || "").trim().toLowerCase();
      const config = MARKETS[slug];

      // Unknown and unapproved markets are ignored.
      if (!config) {
        skipped++;
        continue;
      }

      matched++;

      if (isTrue(item.holiday) || isTrue(item.offToday)) {
        skipped++;
        continue;
      }

      const date = String(item.resultDate || "").slice(0, 10);
      if (date !== "2026-12-05") continue;

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        skipped++;
        continue;
      }

      const incoming = {
        [config.open]: cleanValue(item.openPana, "pana"),
        [config.jodi]: cleanValue(item.jodi, "jodi"),
        [config.close]: cleanValue(item.closePana, "pana")
      };

      const hasResult = Object.values(incoming).some(Boolean);

      if (!hasResult) {
        skipped++;
        continue;
      }

      preview.push({
        market: slug,
        date,
        status: item.status || "unknown",
        openAvailable: Boolean(incoming[config.open]),
        jodiAvailable: Boolean(incoming[config.jodi]),
        closeAvailable: Boolean(incoming[config.close])
      });

      // Test mode never reads or writes Supabase.
      if (dryRun) continue;

      try {
        const params = new URLSearchParams();

        params.set(
          "select",
          `id,${config.open},${config.jodi},${config.close}`
        );
        params.set(config.date, `eq.${date}`);
        params.set("limit", "1");

        const findResponse = await supabaseFetch(
          config.table,
          env,
          `?${params.toString()}`
        );

        if (!findResponse.ok) {
          throw new Error(await findResponse.text());
        }

        const existing = await findResponse.json();

        if (existing.length > 0) {
          const old = existing[0];
          const update = {};

          for (const column of [
            config.open,
            config.jodi,
            config.close
          ]) {
            if (shouldReplace(old[column], incoming[column])) {
              update[column] = incoming[column];
            }
          }

          if (Object.keys(update).length === 0) {
            skipped++;
            continue;
          }

          const writeResponse = await supabaseFetch(
            config.table,
            env,
            `?id=eq.${encodeURIComponent(old.id)}`,
            {
              method: "PATCH",
              body: JSON.stringify(update),
              headers: { Prefer: "return=minimal" }
            }
          );

          if (!writeResponse.ok) {
            throw new Error(await writeResponse.text());
          }
        } else {
          const record = {
            [config.date]: date,
            ...Object.fromEntries(
              Object.entries(incoming).filter(([, value]) => Boolean(value))
            )
          };

          const writeResponse = await supabaseFetch(
            config.table,
            env,
            "",
            {
              method: "POST",
              body: JSON.stringify(record),
              headers: { Prefer: "return=minimal" }
            }
          );

          if (!writeResponse.ok) {
            throw new Error(await writeResponse.text());
          }
        }

        saved++;
      } catch (error) {
        errors.push({
          market: slug,
          message: String(error.message || error)
        });
      }
    }

    return json({
      ok: errors.length === 0,
      mode: dryRun ? "TEST ONLY - NO DATABASE WRITES" : "SYNC",
      apiStatus: apiResponse.status,
      apiDate: payload.date || null,
      received: rows.length,
      approvedMarketsFound: matched,
      saved,
      skipped,
      preview,
      errors
    }, errors.length ? 207 : 200);

  } catch (error) {
    return json({
      ok: false,
      error: String(error.message || error)
    }, 500);
  }
}
