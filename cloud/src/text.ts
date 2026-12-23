// Text sicher kuerzen: JavaScript zaehlt Emojis als zwei Haelften (UTF-16). Wird mitten durch ein
// Emoji geschnitten, bleibt eine halbe Haelfte uebrig, und die Claude-API lehnt die ganze Anfrage ab
// ("no low surrogate in string"). Deshalb hier immer ganze Zeichen behalten.

const EINZELNE_HAELFTE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Entfernt einzelne, unvollstaendige Emoji-Haelften (z. B. aus kaputten Quelltexten). */
export function sauber(text: string): string {
  return text.replace(EINZELNE_HAELFTE, "");
}

/** Kuerzt auf hoechstens max UTF-16-Einheiten, ohne ein Zeichen zu zerschneiden. */
export function kuerze(text: string, max: number): string {
  let s = sauber(text);
  if (s.length <= max) return s;
  s = s.slice(0, max);
  const letztes = s.charCodeAt(s.length - 1);
  if (letztes >= 0xd800 && letztes <= 0xdbff) s = s.slice(0, -1);
  return s;
}

/** trumpstruth.org schreibt bei Posts ohne Text nur "View image" oder "View video". Fuer dich lesbar machen, sonst null. */
export function nurMedien(text: string): string | null {
  const teile = text.trim().toLowerCase().split(/\s*\n\s*/);
  if (!teile.every((t) => t === "view image" || t === "view video")) return null;
  if (teile.includes("view video")) return "Video ohne Text";
  return teile.length > 1 ? "Bilder ohne Text" : "Bild ohne Text";
}
