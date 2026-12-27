/** A stable hue (0-359) for a person or chat, so everyone sees the same colors. */
export function hueOf(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 360;
}

/** Up to two initials: "Asha Rao" -> "AR", "ravi" -> "R", "goa trip" -> "GT". */
export function initials(name: string) {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0]![0], words[1]![0]] : [...(words[0] ?? "?")].slice(0, 1);
  return letters.join("").toUpperCase();
}

export function Avatar({
  id,
  name,
  size,
  group = false,
  online = false,
}: {
  id: string;
  name: string;
  size?: "sm" | "lg";
  group?: boolean;
  online?: boolean;
}) {
  return (
    <span
      className={`avatar ${size ?? ""} ${group ? "group" : ""}`}
      style={{ ["--hue" as string]: hueOf(id) }}
      aria-hidden="true"
    >
      {group ? "👥" : initials(name)}
      {online && <span className="presence" />}
    </span>
  );
}
