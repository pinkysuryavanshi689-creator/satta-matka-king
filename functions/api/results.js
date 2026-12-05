
const SUPABASE_URL = "https://ugbzzervmhejpicaayjc.supabase.co";
const API_URL = "https://sattamatkaapi.live/api/results/board";

// केवल 12 approved markets.
// Laxmi Day और Laxmi Day Night API से जुड़े नहीं हैं.
const MARKETS = {
  "sridevi": "sridevi",
  "time-bazar": "time bazar",
  "madhur-day": "madhur day",
  "milan-day": "milan day",
  "rajdhani-day": "rajdhani day",
  "kalyan": "kalyan records",
  "sridevi-night": "sridevi night",
  "madhur-night": "madhur night",
  "milan-night": "milan night",
  "rajdhani-night": "rajdhani night",
  "main-bazar": "main bazar",
  "kalyan-night": "kalyan night"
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

  const v = String(value).trim();

  if (!v || /^[*-]+$/.test(v)) return "";

  if (type === "jodi") {
    return /^\d{1,2}\*?$/.test(v) ? v : "";
  }

  return /^\d{3}$/.test(v) ? v : "";
}

function isTrue(value) {
  return value === true || value === "true" || value === 1;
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

  const authorization = request.headers.get("Authorization") || "";

  if (
    !env.SYNC_TRIGGER_SECRET ||
    authorization !== `Bearer ${env.SYNC_TRIGGER_SECRET}`
  ) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  if (!env.MTK_API_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return json({ ok: false, error: "Cloudflare secrets missing" }, 500);
  }

  try {
    const apiResponse = await fetch(API_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${env.MTK_API_KEY}`,
        Accept: "application/json"
      }
    });

    if (!apiResponse.ok) {
      return json({
        ok: false,
        error: "MTK API request failed",
        status: apiResponse.status,
        details: (await apiResponse.text()).slice(0, 400)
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

    let matched = 0;
    let saved = 0;
    let unchanged = 0;
    let skipped = 0;
    const errors = [];
    const preview = [];

    for (const item of rows) {
      const slug = String(item.slug || "").trim().toLowerCase();
      const table = MARKETS[slug];

      if (!table) {
        skipped++;
        continue;
      }

      matched++;

      const date = String(item.resultDate || "").slice(0, 10);

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        skipped++;
        continue;
      }

      // Holiday में API का खाली डेटा लिखकर पुराने रिजल्ट को न मिटाएँ.
      const incoming = {
        open_panel: cleanValue(item.openPana, "pana"),
        jodi: cleanValue(item.jodi, "jodi"),
        close_panel: cleanValue(item.closePana, "pana")
      };

      const hasResult = Object.values(incoming).some(Boolean);

      if (!hasResult) {
        skipped++;
        continue;
      }

      preview.push({
        market: slug,
        date,
        open: incoming.open_panel,
        jodi: incoming.jodi,
        close: incoming.close_panel,
        complete: isTrue(item.isComplete)
      });

      try {
        const params = new URLSearchParams({
          select: "id,open_panel,jodi,close_panel",
          record_date: `eq.${date}`,
          limit: "2"
        });

        const findResponse = await supabaseFetch(
          table,
          env,
          `?${params.toString()}`
        );

        if (!findResponse.ok) {
          throw new Error(
            `Read failed: ${(await findResponse.text()).slice(0, 300)}`
          );
        }

        const existing = await findResponse.json();

        if (existing.length > 1) {
          throw new Error(
            `Duplicate records found for ${date}; refusing ambiguous update`
          );
        }

        if (existing.length === 1) {
          const old = existing[0];
          const update = {};

          for (const column of [
            "open_panel",
            "jodi",
            "close_panel"
          ]) {
            const nextValue = incoming[column];
            const oldValue = String(old[column] ?? "").trim();

            if (!nextValue || nextValue === oldValue) continue;

            // API का नया उपलब्ध डेटा पुराने partial/गलत मान को अपडेट कर सकता है.
            update[column] = nextValue;
          }

          if (Object.keys(update).length === 0) {
            unchanged++;
            continue;
          }

          const writeResponse = await supabaseFetch(
            table,
            env,
            `?id=eq.${encodeURIComponent(old.id)}`,
            {
              method: "PATCH",
              body: JSON.stringify(update),
              headers: { Prefer: "return=minimal" }
            }
          );

          if (!writeResponse.ok) {
            throw new Error(
              `Update failed: ${(await writeResponse.text()).slice(0, 300)}`
            );
          }
        } else {
          const record = {
            record_date: date,
            ...Object.fromEntries(
              Object.entries(incoming).filter(([, value]) => Boolean(value))
            )
          };

          const writeResponse = await supabaseFetch(
            table,
            env,
            "",
            {
              method: "POST",
              body: JSON.stringify(record),
              headers: { Prefer: "return=minimal" }
            }
          );

          if (!writeResponse.ok) {
            throw new Error(
              `Insert failed: ${(await writeResponse.text()).slice(0, 300)}`
            );
          }
        }

        saved++;
      } catch (error) {
        errors.push({
          market: slug,
          date,
          message: String(error.message || error)
        });
      }
    }

    return json({
      ok: errors.length === 0,
      mode: "LIVE SYNC",
      apiStatus: apiResponse.status,
      received: rows.length,
      approvedMarketsFound: matched,
      saved,
      unchanged,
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
