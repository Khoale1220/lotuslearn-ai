function formatStudentHudLabel(field) {
  return field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toUpperCase();
}

function formatStudentHudValue(value, field = "") {
  if (field === "provenance") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return "—";
    }
    const sourceType = typeof value.sourceType === "string"
      ? value.sourceType.trim() : "";
    const analysisVersion = typeof value.analysisVersion === "string"
      ? value.analysisVersion.trim() : "";
    const displaySource = sourceType.replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .replace(/\bQa\b/g, "QA");
    const parts = [
      displaySource ? "SOURCE: " + displaySource : null,
      analysisVersion ? "VERSION: " + analysisVersion : null
    ].filter(Boolean);
    return parts.length ? parts.join(" • ") : "—";
  }
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (Array.isArray(value)) {
    return value.length > 0
      ? value.map((item) => String(item)).join(" • ")
      : "—";
  }

  if (typeof value === "boolean") {
    return value ? "YES" : "NO";
  }

  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    if (value >= 0 && value <= 1) {
      return `${Math.round(value * 100)}%`;
    }

    return String(value);
  }

  if (typeof value === "object") {
    return JSON.stringify(value);
  }

  return String(value);
}

export {
  formatStudentHudLabel,
  formatStudentHudValue
};
