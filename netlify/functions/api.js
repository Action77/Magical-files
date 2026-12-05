
exports.handler = async (event) => {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };

  const json = (data, statusCode = 200) => ({
    statusCode,
    headers,
    body: JSON.stringify(data)
  });

  try {
    const backendUrl = process.env.BACKEND_URL;
    const backendSecret = process.env.BACKEND_SECRET;

    if (!backendUrl || !backendSecret) {
      return json({
        ok: false,
        error: "Backend configuration is missing."
      }, 500);
    }

    const path = event.path || "";
    const method = event.httpMethod || "GET";

    if (method === "OPTIONS") {
      return {
        statusCode: 204,
        headers: {
          ...headers,
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        },
        body: ""
      };
    }

    const payload = {
      secret: backendSecret,
      method,
      path,
      body: {}
    };

    if (event.body) {
      try {
        payload.body = JSON.parse(event.body);
      } catch {
        return json({
          ok: false,
          error: "Invalid JSON request."
        }, 400);
      }
    }

    const response = await fetch(backendUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload),
      redirect: "follow"
    });

    const result = await response.text();

    return {
      statusCode: response.ok ? 200 : response.status,
      headers,
      body: result
    };

  } catch (error) {
    return json({
      ok: false,
      error: error.message || "Backend request failed."
    }, 500);
  }
};
