const WINDOWS_PATH = /^(?:[a-z]:\\(?:[^\\/:<>"|?*\x00-\x1f]+\\)*[^\\/:<>"|?*\x00-\x1f]*|\\\\[^\\/:<>"|?*\x00-\x1f]+\\[^\\/:<>"|?*\x00-\x1f]+(?:\\[^\\/:<>"|?*\x00-\x1f]+)*(?:\\)?)$/i;
export const WINDOWS_PATH_PROTOCOL = "echo-path";

export function pastedWindowsPath(text: string) {
  const path = text.trim().replace(/^"([^"]*)"$/, "$1");
  return WINDOWS_PATH.test(path) ? path : null;
}

export function windowsPathHref(path: string) {
  return WINDOWS_PATH_PROTOCOL + ":" + encodeURIComponent(path).replace(/[()]/g, (char) =>
    char === "(" ? "%28" : "%29"
  );
}

export function windowsPathFromHref(href: string) {
  const prefix = WINDOWS_PATH_PROTOCOL + ":";
  const driveFileUrl = /^file:\/\/\/([a-z]:\/[^?#]*)$/i.exec(href);
  try {
    const path = href.startsWith(prefix)
      ? decodeURIComponent(href.slice(prefix.length))
      : driveFileUrl && decodeURIComponent(driveFileUrl[1]).replaceAll("/", "\\");
    return path && WINDOWS_PATH.test(path) ? path : null;
  } catch {
    return null;
  }
}
