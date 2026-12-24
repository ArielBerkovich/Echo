// Split a raw search string into its free-text portion and the structured
// filter tokens (in:/from:/has:). Mirrors the server-side parser so the
// results header can render the active filters as chips.
export function parseSearchQuery(raw) {
  let text = ` ${raw} `;
  const filters = [];

  const inM = text.match(/(?:^|\s)in:\s*#?(\S+)/i);
  if (inM) {
    filters.push({ type: "in", value: inM[1] });
    text = text.replace(inM[0], " ");
  }
  // Display names may contain spaces. Capture through the next filter token
  // (or the end of the query), while retaining username-style from: values.
  const fromM = text.match(/(?:^|\s)from:\s*@?(.+?)(?=\s+(?:in:|from:|has:)|\s*$)/i);
  if (fromM) {
    filters.push({ type: "from", value: fromM[1].trim() });
    text = text.replace(fromM[0], " ");
  }
  const hasM = text.match(/(?:^|\s)has:\s*(\w+)/i);
  if (hasM) {
    filters.push({ type: "has", value: hasM[1].toLowerCase() });
    text = text.replace(hasM[0], " ");
  }
  return { text: text.trim(), filters };
}

// Human-readable label for a filter chip.
export function filterChipLabel({ type, value }) {
  if (type === "in") return `in: #${value}`;
  if (type === "from") return `from: @${value.replace(/^@/, "")}`;
  return `has: ${value}`;
}
