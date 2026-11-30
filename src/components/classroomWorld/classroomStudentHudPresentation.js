function formatStudentHudLabel(field) {
  return field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toUpperCase();
}

function formatStudentHudValue(value) {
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
