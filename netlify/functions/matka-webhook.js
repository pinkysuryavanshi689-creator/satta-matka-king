
const MARKET_TABLES = {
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

const isPana = (value) => /^\d{3}$/.test(String(value ?? "").trim());
const isDigit = (value) => /^\d$/.test(String(value ?? "").trim());

export default async (request) => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  try {
    const body = await request.json();

    const marketName = String(body.marketName ?? "").trim().toUpperCase();
    const table = MARKET_TABLES[marketName];

    if (!table) {
      return Response.json(
        { success: false, message: "Market not mapped", marketName },
        { status: 200 }
      );
    }

    const date = String(body.resultDate ?? "").trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return Response.json(
        { success: false, message: "Invalid resultDate" },
        { status: 400 }
      );
    }

    const openPana = isPana(body.apiOpenPana)
      ? String(body.apiOpenPana).trim()
      : null;

    const openDigit = isDigit(body.apiOpenDigit)
      ? String(body.apiOpenDigit).trim()
      : null;

    const closePana = isPana(body.apiClosePana)
      ? String(body.apiClosePana).trim()
      : null;

    const closeDigit = isDigit(body.apiCloseDigit)
      ? String(body.apiCloseDigit).trim()
      : null;

    if (!openPana || !openDigit) {
      return Response.json(
        { success: false, message: "Open result is missing" },
        { status: 400 }
      );
    }

    const supabaseUrl = Netlify.env.get("SUPABASE_URL");
    const serviceKey = Netlify.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceKey) {
      return Response.json(
        { success: false, message: "Supabase environment variables missing" },
        { status: 500 }
      );
    }

    const baseUrl = `${supabaseUrl}/rest/v1/${encodeURIComponent(table)}`;

    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json"
    };

    const search = new URLSearchParams({
      select: "record_date,open_panel,jodi,close_panel",
      record_date: `eq.${date}`
    });

    const findResponse = await fetch(`${baseUrl}?${search}`, {
      headers
    });

    if (!findResponse.ok) {
      throw new Error(`Supabase read failed: ${await findResponse.text()}`);
    }

    const rows = await findResponse.json();
    const old = rows[0] || {};

    const newJodi = closeDigit
      ? `${openDigit}${closeDigit}`
      : (String(old.jodi ?? "").length === 2
          ? old.jodi
          : openDigit);

    const record = {
      record_date: date,
      open_panel: openPana,
      jodi: newJodi,
      close_panel: closePana || old.close_panel || null
    };

    const saveUrl = rows.length
      ? `${baseUrl}?record_date=eq.${encodeURIComponent(date)}`
      : baseUrl;

    const saveResponse = await fetch(saveUrl, {
      method: rows.length ? "PATCH" : "POST",
      headers: {
        ...headers,
        Prefer: "return=representation"
      },
      body: JSON.stringify(record)
    });

    if (!saveResponse.ok) {
      throw new Error(`Supabase save failed: ${await saveResponse.text()}`);
    }

    return Response.json({
      success: true,
      market: marketName,
      table,
      date,
      saved: true
    });

  } catch (error) {
    return Response.json(
      { success: false, message: error.message },
      { status: 500 }
    );
  }
};
const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
