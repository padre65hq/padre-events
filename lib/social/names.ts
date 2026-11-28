/**
 * Guest display labels — pure functions, no server dependencies, so the same
 * rules run in tests and anywhere else they are needed.
 *
 *   One Alex                  → "Alex"
 *   Alex Brown, Alex Smith    → "Alex B", "Alex S"
 *   Alex Brown, Alex Bryant   → "Alex Bro", "Alex Bry"
 *   Alex Brown, Alex Brown    → identical: needs an admin label. Until then
 *                               "Alex B (1)" / "Alex B (2)", flagged as a conflict.
 *
 * An admin override always wins. An email address is never used.
 */

export type NameInput = {
  id: string;
  firstName: string;
  lastName: string;
  override?: string | null;
  createdAt?: string | number | Date;
};

export type Label = { id: string; label: string; conflict: boolean };

/** Lower-case, accents stripped, whitespace collapsed: "  Zoë " → "zoe". */
export function nameKey(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' -]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tidyName(value: string): string {
  return value.normalize("NFC").replace(/\s+/g, " ").trim();
}

export function computeLabels(people: NameInput[]): Label[] {
  const out = new Map<string, Label>();
  const groups = new Map<string, NameInput[]>();

  for (const p of people) {
    const override = p.override ? tidyName(p.override) : "";
    if (override) {
      out.set(p.id, { id: p.id, label: override, conflict: false });
      continue;
    }
    const key = nameKey(p.firstName);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }

  // Overrides still occupy their label, so a generated label never collides
  // with one an admin chose.
  const taken = new Set([...out.values()].map((l) => nameKey(l.label)));

  for (const group of groups.values()) {
    if (group.length === 1 && !taken.has(nameKey(group[0].firstName))) {
      const p = group[0];
      out.set(p.id, { id: p.id, label: tidyName(p.firstName), conflict: false });
      continue;
    }

    const keys = group.map((p) => nameKey(p.lastName).replace(/[\s'-]+/g, ""));
    group.forEach((p, i) => {
      const first = tidyName(p.firstName);
      const last = tidyName(p.lastName);
      const mine = keys[i];
      const others = keys.filter((_, j) => j !== i);

      if (!mine) {
        // No surname: the bare first name, unless that is itself taken.
        const clash = others.includes("") || taken.has(nameKey(first));
        out.set(p.id, { id: p.id, label: first, conflict: clash });
        return;
      }

      // Shortest prefix no other surname in the group starts with.
      let n = 1;
      while (n <= mine.length && others.some((o) => o.startsWith(mine.slice(0, n)))) n++;
      if (n > mine.length) {
        out.set(p.id, { id: p.id, label: `${first} ${prefix(last, 1)}`, conflict: true });
        return;
      }
      out.set(p.id, { id: p.id, label: `${first} ${prefix(last, n)}`, conflict: false });
    });
  }

  // Identical names get an ordinal by creation order until an admin sets a label.
  const byLabel = new Map<string, Label[]>();
  for (const l of out.values()) {
    if (!l.conflict) continue;
    const k = nameKey(l.label);
    byLabel.set(k, [...(byLabel.get(k) ?? []), l]);
  }
  const order = new Map(people.map((p, i) => [p.id, [p.createdAt ? new Date(p.createdAt).getTime() : 0, i]]));
  for (const list of byLabel.values()) {
    list.sort((a, b) => {
      const [ta, ia] = order.get(a.id)!;
      const [tb, ib] = order.get(b.id)!;
      return ta - tb || ia - ib || a.id.localeCompare(b.id);
    });
    list.forEach((l, i) => (l.label = `${l.label} (${i + 1})`));
  }

  return people.map((p) => out.get(p.id)!);
}

/** The first n letters of a surname, keeping its own capitalisation. */
function prefix(lastName: string, n: number): string {
  const chars = [...lastName.replace(/[\s'-]+/g, "")];
  const s = chars.slice(0, n).join("");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
