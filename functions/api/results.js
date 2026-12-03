
const SUPABASE_URL = "https://ugbzzervmhejpicaayjc.supabase.co";
const MTK_API_URL = "http://mtkresultapi.com/api/v1/results.php";

const MARKETS = {
  "SRIDEVI": "sridevi",
  "TIME BAZAR": "time bazar",
  "MADHUR DAY": "madhur day",
  "MILAN DAY": "milan day",
  "RAJDHANI DAY": "rajdhani day",
  "KALYAN": "kalyan records",
  "SRIDEVI NIGHT": "sridevi night",
  "MADHUR NIGHT": "madhur night",
  "MILAN NIGHT": "milan night",
  "RAJDHANI NIGHT": "rajdhani night",
  "MAIN BAZAR": "main bazar",
  "KALYAN NIGHT": "kalyan night"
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

function getValue(item, keys) {
  for (const key of keys) {
    if (item[key] !== undefined && item[key] !== null) {
      return String(item[key]);
    }
  }
  return "";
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
      ...options.headers
    }
  });
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") {
    return json({ ok: false, error: "Method not allowed" }, 405);
  }

  // Worker security: only requests with the shared secret are allowed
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

  try {
    const apiUrl = new URL(MTK_API_URL);
    apiUrl.searchParams.set("api_key", env.MTK_API_KEY);

    if (env.MTK_DOMAIN_KEY) {
      apiUrl.searchParams.set("domain_key", env.MTK_DOMAIN_KEY);
    }

    const apiResponse = await fetch(apiUrl.toString(), {
      method: "GET",
      headers: {
        "Accept": "application/json",
        "Origin": "https://satta-matka-king.pages.dev",
        "Referer": "https://satta-matka-king.pages.dev/"
      }
    });

    if (!apiResponse.ok) {
      const errorText = await apiResponse.text();

      return json({
        ok: false,
        error: "MTK API request failed",
        status: apiResponse.status,
        details: errorText.slice(0, 500)
      }, 502);
    }

    const payload = await apiResponse.json();
    const results = payload?.results?.data;

    if (!Array.isArray(results)) {
      return json({
        ok: false,
        error: "MTK API response format is not valid",
        response: payload
      }, 502);
    }

    let saved = 0;
    let skipped = 0;
    const errors = [];

    for (const item of results) {
      const market = String(
        item.name || item.market || ""
      ).trim().toUpperCase().replace(/\s+/g, " ");

      const table = MARKETS[market];

      // Only the 12 approved markets are allowed
      if (!table) {
        skipped++;
        continue;
      }

      const date = String(item.date || "").slice(0, 10);

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        skipped++;
        continue;
      }

      const dateCol = "record_date";
      const openCol = "open_panel";
      const jodiCol = "jodi";
      const closeCol = "close_panel";

      const open = getValue(item, ["open", "open_panel", "open_result"]);
      const jodi = getValue(item, ["jodi", "jodi_result"]);
      const close = getValue(item, ["close", "close_panel", "close_result"]);

      if (!open && !jodi && !close) {
        skipped++;
        continue;
      }

      try {
        const filter =
          `?select=id,${encodeURIComponent(openCol)},${jodiCol},${encodeURIComponent(closeCol)}` +
          `&${encodeURIComponent(dateCol)}=eq.${encodeURIComponent(date)}&limit=1`;

        const findResponse = await supabaseFetch(table, env, filter);

        if (!findResponse.ok) {
          throw new Error(await findResponse.text());
        }

        const existing = await findResponse.json();

        const record = {
          [dateCol]: date
        };

        if (open) record[openCol] = open;
        if (jodi) record[jodiCol] = jodi;
        if (close) record[closeCol] = close;

        let writeResponse;

        if (existing.length > 0) {
          writeResponse = await supabaseFetch(
            table,
            env,
            `?id=eq.${encodeURIComponent(existing[0].id)}`,
            {
              method: "PATCH",
              body: JSON.stringify(record),
              headers: { Prefer: "return=minimal" }
            }
          );
        } else {
          const newRecord = {
            [dateCol]: date,
            [openCol]: open,
            [jodiCol]: jodi,
            [closeCol]: close
          };

          writeResponse = await supabaseFetch(
            table,
            env,
            "",
            {
              method: "POST",
              body: JSON.stringify(newRecord),
              headers: { Prefer: "return=minimal" }
            }
          );
        }

        if (!writeResponse.ok) {
          throw new Error(await writeResponse.text());
        }

        saved++;
      } catch (error) {
        errors.push({
          market,
          message: String(error.message || error)
        });
      }
    }

    return json({
      ok: errors.length === 0,
      saved,
      skipped,
      errors
    }, errors.length ? 207 : 200);

  } catch (error) {
    return json({
      ok: false,
      error: String(error.message || error)
    }, 500);
  }
}
