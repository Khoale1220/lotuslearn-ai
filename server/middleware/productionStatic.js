import express from "express";
import path from "node:path";
import { lstatSync } from "node:fs";

function acceptsHtmlNavigation(req) {
  const accept = req.get("accept") || "";

  const explicit = accept.split(",").some(value => {
    const [media, ...params] = value.split(";");

    if (media.trim().toLowerCase() !== "text/html") {
      return false;
    }

    const q = params.find(p => /^\s*q\s*=/i.test(p));

    if (q === undefined) return true;

    const weight = Number(q.split("=")[1]?.trim());

    return Number.isFinite(weight) && weight > 0 && weight <= 1;
  });

  return explicit && Boolean(req.accepts("html"));
}

export function mountProductionStatic(app, clientPath) {
  const indexPath = path.join(clientPath, "index.html");

  if (
    !lstatSync(clientPath).isDirectory() ||
    !lstatSync(indexPath).isFile()
  ) {
    throw new Error("PRODUCTION_CLIENT_ARTIFACTS_REQUIRED");
  }

  app.use((req, res, next) => {
    let decoded;

    try {
      decoded = decodeURIComponent(req.path);
    } catch {
      return res.sendStatus(400);
    }

    if (
      /[\\%\u0000-\u001f\u007f]/.test(decoded) ||
      decoded.includes("//") ||
      decoded.split("/").some(s => s === "." || s === "..") ||
      /^\/(?:api|health|healthz|dist|client|qa-client)(?:\/|$)/i.test(decoded)
    ) {
      return res.sendStatus(404);
    }

    res.locals.productionRequestPath = decoded;

    return next();
  });

  app.use(express.static(clientPath, {
    dotfiles: "deny",
    redirect: false
  }));

  app.get("*", (req, res) => {
    res.vary("Accept");

    const decoded = res.locals.productionRequestPath;

    if (
      /^\/assets(?:\/|$)/i.test(decoded) ||
      decoded.split("/").some(
        s => s.includes(".") || s.startsWith("@")
      ) ||
      !acceptsHtmlNavigation(req)
    ) {
      return res.sendStatus(404);
    }

    return res.sendFile(indexPath);
  });
}
