// Original outlines designed for small medal faces on a 24 × 24 grid.
const outlines = {
  submarine: '<path d="M2 13.7C2 11 4.4 9.5 7.1 10c5.3 1 10.3 4.5 14 7.2-4.6.9-10.8 1.4-15 .4C3.6 17 2 15.8 2 13.7ZM9.3 10.5V7.3q0-1 1-1 2.4.4 3.3 2v4.1M11.3 6.6V3.4m1.5 3.8V5M18.8 15.7l1.2-2 1.7.6-.9 2.5m-1 1.1 1.2 2.3h1l-.8-2.8M7.8 18l1 1.8h6.4l-.8-1.5"/>',
  "tall-ship": '<path d="M11 2v3m0-2 4 2M7 5h8q2.8 3.5 2.3 7.4-4.7-.2-8.7 1.9Q10.5 10 7 5ZM5.5 8.5H8m-2.5 0q2 2.1.1 4.5 1.2-.5 3.2-.4M15.3 5.7l6.2 6.2q-2.4-.3-4.1 1M3.7 17.3q9-.8 17-4.8l-2.3 5.6q-6.8 3.7-13.7 1.7ZM2.5 21q2.4 1.2 4.8 0t4.8 0 4.8 0 4.6 0"/>',
  "ship-wheel": '<ellipse cx="12" cy="12" rx="7.3" ry="8.3" transform="rotate(-28 12 12)"/><circle cx="12" cy="12" r="2"/><path d="M12 2v7.7m0 4.6V22M2 12h7.7m4.6 0H22M5 5l5.4 5.4m3.2 3.2L19 19M5 19l5.4-5.4m3.2-3.2L19 5"/>',
  "compass-rose": '<circle cx="12" cy="12" r="7.6"/><path d="M12 1.8 14 9.2 22.2 12 14 14.8 12 22.2 10 14.8 1.8 12 10 9.2z"/>',
  anchor: '<circle cx="12" cy="4.3" r="2"/><path d="M11 6.5v3H7v1.7h4v8.2Q6 18.4 5.8 15.8l1.6.3L4 12.8l-1.6 4.3 1.7-.6q1.6 3.8 7.9 5.2 6.3-1.4 7.9-5.2l1.7.6-1.6-4.3-3.4 3.3 1.6-.3q-.2 2.6-5.2 3.6v-8.2h4V9.5h-4v-3"/>',
  lighthouse: '<path d="M5 20.5h13m-11 0 2-10h5l2 10m-8-10h7V6H8zM7 6l4.5-3.4L16 6M18 6l3-1.3m-3 4 3 1.2M3 22q2-1 4 0t4 0 4 0 4 0 3-.3"/>',
  hackathon: '<path d="m5 7 11-2 3 2v10L8 19l-3-2zM8 19V9l11-2M6.7 6.7V4.5m3-.6v2.2m3-.6V3.3m3-.5V5M19 10l2.2.8M19 13l2.2.8M19 16l2.2.8M8.8 19v2.1m3-.5v-2.2m3-.5v2.2m3-.5v-2.3"/>',
  "mechanical-iris": '<circle cx="12" cy="12" r="9.5"/><path d="m12 8.2 3.3 1.9v3.8L12 15.8l-3.3-1.9v-3.8zM12 8.2q.1-3 4-4.7m-.7 6.6q2.5-1.5 5.6.9m-5.6 2.9q2.6 1.5 2.1 5.5M12 15.8q-.1 3-4 4.7m.7-6.6q-2.5 1.5-5.6-.9m5.6-2.9Q6.1 8.6 6.6 4.6"/>',
  trophy: '<ellipse cx="12" cy="4.9" rx="5.7" ry="1.5"/><path d="M6.3 4.9v3.3a5.7 5.7 0 0 0 11.4 0V4.9M6.3 6.2H3.4v1.6q0 2.5 3.6 3.2m10.7-4.8h2.9v1.6q0 2.5-3.6 3.2M12 14v3.2l-4.8 2.3v1.2h9.6v-1.2L12 17.2"/>',
  excellence: '<path d="m12 2.4 1.9 5.7 4.3-2.3-2.3 4.3 5.7 1.9-5.7 1.9 2.3 4.3-4.3-2.3L12 21.6l-1.9-5.7-4.3 2.3 2.3-4.3L2.4 12l5.7-1.9-2.3-4.3 4.3 2.3z"/>',
};

// A lighter stroke keeps the internal engraving below the silhouette in visual weight.
const engraving: Record<string, string> = {
  submarine: '<path d="M3 12.4c3.5-2.1 10.3 1.5 15.7 4.3M4.2 12.1q1.2 2.1-.2 3.8m5.8-7.1 3.1 1.2M10 16.6q3.4.7 6.6.4"/><circle cx="7" cy="13.3" r=".64"/><circle cx="9.2" cy="14" r=".55"/><circle cx="11.2" cy="14.7" r=".47"/>',
  "tall-ship": '<path d="M8.9 9.5q4-1.3 7.4-.6m-7.2 5.4-1 2.2m3.7-3.4-.2 2.5m3-2.8.3 1.7M6 18.6q6.6-.1 12.8-3.8"/>',
  "ship-wheel": '<ellipse cx="12" cy="12" rx="6.1" ry="7" transform="rotate(-28 12 12)"/><path d="M11.3 11.7l.9-.6.8.7-.5 1-1-.1z"/>',
  "compass-rose": '<path d="M12 4v8l7.8 0M12 20v-8H4.2m2.4-5.4 1.2 1.2m9.6 0 1.2-1.2m0 10.8-1.2-1.2m-9.6 0-1.2 1.2"/>',
  anchor: '<path d="M13 7q4 1.9 1.2 4.2t-2.7 3.4q.3 1.1 2.1 1.5"/>',
  lighthouse: '<path d="M10.2 6.8v2.8m2.7-2.8v2.8m-4.7 5.8 6.6-2.2m-7.1 5.1 7.7-2.5"/>',
  hackathon: '<path d="m13.7 9-3.1 4.1 2.6-.5-1.1 3.7 3.8-5-2.6.5zM9.5 10l1.4-.3m4.3 6.5 2.1-.4"/>',
  "mechanical-iris": '<circle cx="12" cy="12" r="8.2" stroke-dasharray="2.4 4.8"/>',
  trophy: '<path d="M8.7 7.2v1.5q0 2.1 1.6 2.8m5-4.3v1.5q0 2.1-1.6 2.8M9 19.3h6"/>',
  excellence: '<path d="M12 3v18m-9-9h18m-9 0 5.6-5.6m-5.6 5.6 5.6 5.6m-5.6-5.6-5.6 5.6m5.6-5.6L6.4 6.4"/>',
};

export const honorsOutlines = Object.fromEntries(
  Object.entries(outlines).map(([name, art]) => [
    `outline-${name}`,
    `<g fill="none" stroke="currentColor" color="#fff2cb" stroke-width="1.65" stroke-linecap="square" stroke-linejoin="miter" stroke-miterlimit="2.5">${art}<g stroke-width=".65" opacity=".72">${engraving[name]}</g></g>`,
  ]),
);
