function splitEliteGraphemes(value) {
  if (typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, {
      granularity: "grapheme"
    });
    return Array.from(segmenter.segment(value), item => item.segment);
  }
  return Array.from(value);
}

function findTwoLines(ctx, glyphs, maxWidth, wordOnly) {
  let best = null;

  for (let i = 1; i < glyphs.length; i++) {
    const boundary =
      /\s/.test(glyphs[i - 1]) || /\s/.test(glyphs[i]);

    if (wordOnly && !boundary) continue;

    const left = glyphs.slice(0, i).join("").trim();
    const right = glyphs.slice(i).join("").trim();

    if (!left || !right) continue;

    const leftWidth = ctx.measureText(left).width;
    const rightWidth = ctx.measureText(right).width;

    if (leftWidth > maxWidth || rightWidth > maxWidth) {
      continue;
    }

    const score = Math.abs(leftWidth - rightWidth);

    if (!best || score < best.score) {
      best = { lines: [left, right], score };
    }
  }

  return best?.lines ?? null;
}

function drawEliteLessonTitle(ctx, title, {
  mode,
  width,
  height
}) {
  if (mode !== "retro" && mode !== "hd") {
    throw new RangeError("Unsupported board mode");
  }

  const maxWidth = width * 0.86;
  const maximum = mode === "retro" ? 22 : 76;
  const minimum = mode === "retro" ? 12 : 28;
  const family = mode === "retro"
    ? "monospace" : "Arial, sans-serif";
  const glyphs = splitEliteGraphemes(title);

  let lines = null;
  let fontSize = minimum;
  let truncated = title.endsWith("…");

  const setFont = size => {
    ctx.font = `600 ${size}px ${family}`;
  };

  // Prefer one line or two complete, word-safe lines.
  for (let size = maximum; size >= minimum; size -= 2) {
    setFont(size);

    if (ctx.measureText(title).width <= maxWidth) {
      lines = [title];
      fontSize = size;
      break;
    }

    const result = findTwoLines(ctx, glyphs, maxWidth, true);
    if (result) {
      lines = result;
      fontSize = size;
      break;
    }
  }

  // Only split inside a word if word boundaries cannot fit.
  if (!lines) {
    for (let size = maximum; size >= minimum; size -= 2) {
      setFont(size);
      const result = findTwoLines(ctx, glyphs, maxWidth, false);

      if (result) {
        lines = result;
        fontSize = size;
        break;
      }
    }
  }

  // Last resort: visible ellipsis, never invisible overflow.
  if (!lines) {
    setFont(minimum);
    const remaining = [...glyphs];

    function fitLine() {
      let value = "";
      while (
        remaining.length &&
        ctx.measureText(value + remaining[0]).width <= maxWidth
      ) {
        value += remaining.shift();
      }
      return value;
    }

    const first = fitLine();
    let second = fitLine();

    if (remaining.length) {
      while (
        second.length &&
        ctx.measureText(second + "…").width > maxWidth
      ) {
        const units = splitEliteGraphemes(second);
        units.pop();
        second = units.join("");
      }

      second += "…";
      truncated = true;
    }

    lines = second ? [first, second] : [first];
    fontSize = minimum;
  }

  setFont(fontSize);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const lineHeight = fontSize * 1.3;
  const firstY =
    height / 2 - ((lines.length - 1) * lineHeight) / 2;

  lines.forEach((line, i) => {
    ctx.fillText(line, width / 2, firstY + i * lineHeight);
  });

  return Object.freeze({
    lines: Object.freeze([...lines]),
    fontSize,
    truncated
  });
}

export { splitEliteGraphemes, drawEliteLessonTitle };