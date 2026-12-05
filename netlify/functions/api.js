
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

    const prefix = "/.netlify/functions/api";
    let path = event.path || "";

    if (path.startsWith(prefix)) {
      path = path.substring(prefix.length);
    }

    if (!path.startsWith("/")) {
      path = "/" + path;
    }

    if (!path.startsWith("/api/")) {
      path = "/api" + path;
    }

    const method = (event.httpMethod || "GET").toUpperCase();

    let body = {};

    if (event.body) {
      try {
        body = JSON.parse(event.body);
      } catch {
        return json({
          ok: false,
          error: "Invalid JSON request."
        }, 400);
      }
    }

    const authorization =
      event.headers?.authorization ||
      event.headers?.Authorization ||
      "";

    const payload = {
      secret: backendSecret,
      method,
      path,
      body,
      authorization: authorization.startsWith("Bearer ")
        ? authorization.slice(7)
        : ""
    };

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
      statusCode: 200,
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
