import type { GeoJsonProperties } from "geojson";

export const normalizeSearchText = (value: string) =>
  value.replace(/\s+/g, " ").trim().toLowerCase();

/** Splits "Mathematics and Science (38)" into the display name and its number. */
export function parseBuildingName(rawName: string, rawRef?: string) {
  const normalizedName = rawName.replace(/\s+/g, " ").trim();
  const trailingRefMatch = normalizedName.match(/\(([^()]+)\)\s*$/);

  const parsedRef = trailingRefMatch?.[1]?.trim();
  const displayName =
    trailingRefMatch && trailingRefMatch.index !== undefined
      ? normalizedName.slice(0, trailingRefMatch.index).trim()
      : normalizedName;

  return {
    displayName: displayName || normalizedName,
    buildingRef: rawRef?.trim() || parsedRef || undefined,
  };
}

/**
 * Canonical form of a building number for comparison: lowercase, no
 * separators, no leading zeros. "032-A" -> "32a", "Building 10" -> "10".
 * Returns null when the text isn't a building number.
 */
export function toBuildingNumberKey(value: string): string | null {
  const compact = normalizeSearchText(value)
    .replace(/^(building|bldg\.?|#)\s*/, "")
    .replace(/[\s-]/g, "");
  const match = compact.match(/^0*(\d+[a-z]?)$/);
  return match ? match[1] : null;
}

/** Building number written at the start of a name, e.g. "48K- EHS Greenhouse" or "Building 072 Offices". */
function leadingNumberInName(name: string): string | null {
  const match = name.match(/^\s*(?:building\s+|bldg\.?\s*)?(\d+[a-z]?)(?=[\s:-]|$)/i);
  return match ? toBuildingNumberKey(match[1]) : null;
}

// Lower tier = better match.
const Tier = {
  ExactNumber: 0,
  ExactName: 1,
  NumberPrefix: 2,
  NamePrefix: 3,
  WordPrefix: 4,
  Contains: 5,
} as const;
type Tier = (typeof Tier)[keyof typeof Tier];

interface Candidate<T> {
  item: T;
  tier: Tier;
  displayName: string;
  numberKey: string | null;
}

function scoreBuilding(
  properties: GeoJsonProperties,
  query: string,
  queryNumber: string | null,
): Omit<Candidate<unknown>, "item"> | null {
  const rawName = String(properties?.name ?? "");
  if (!rawName) return null;

  const rawRef = typeof properties?.ref === "string" ? properties.ref : undefined;
  const { displayName, buildingRef } = parseBuildingName(rawName, rawRef);

  // Prefer the official ref; fall back to a number written at the start of
  // the name for buildings that have no ref (e.g. "48K- EHS Greenhouse").
  const numberKey =
    (buildingRef ? toBuildingNumberKey(buildingRef) : null) ??
    leadingNumberInName(displayName);

  const name = normalizeSearchText(displayName);
  const fullName = normalizeSearchText(rawName);
  const ref = normalizeSearchText(buildingRef ?? "");

  let tier: Tier | null = null;
  // Each check runs only if the earlier, stronger ones didn't match.
  if (queryNumber && numberKey === queryNumber) tier = Tier.ExactNumber;
  else if (name === query) tier = Tier.ExactName;
  else if (queryNumber && numberKey?.startsWith(queryNumber)) tier = Tier.NumberPrefix;
  else if (name.startsWith(query)) tier = Tier.NamePrefix;
  else if (name.split(/[\s:()/-]+/).some((word) => word.startsWith(query)))
    tier = Tier.WordPrefix;
  else if (
    fullName.includes(query) ||
    (ref.length > 0 && (ref.includes(query) || `building ${ref}`.includes(query)))
  )
    tier = Tier.Contains;

  return tier === null ? null : { tier, displayName, numberKey };
}

const naturalCompare = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * Filters buildings matching `query` and ranks them so exact building
 * numbers come first (searching "10" puts Building 10 before Building 100),
 * then exact names, number prefixes, name prefixes, word prefixes and finally
 * substring matches. Ties sort naturally by number, then by name.
 * An empty query returns every named building, sorted by name.
 */
export function searchBuildings<T extends { properties: GeoJsonProperties }>(
  buildings: readonly T[],
  rawQuery: string,
): T[] {
  const query = normalizeSearchText(rawQuery);
  const queryNumber = query ? toBuildingNumberKey(query) : null;

  const candidates: Candidate<T>[] = [];
  for (const item of buildings) {
    if (!query) {
      const rawName = String(item.properties?.name ?? "");
      if (!rawName) continue;
      const { displayName } = parseBuildingName(rawName);
      candidates.push({ item, tier: Tier.Contains, displayName, numberKey: null });
      continue;
    }
    const scored = scoreBuilding(item.properties, query, queryNumber);
    if (scored) candidates.push({ item, ...scored });
  }

  const numberTier = (tier: Tier) =>
    tier === Tier.ExactNumber || tier === Tier.NumberPrefix;

  candidates.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (numberTier(a.tier) && a.numberKey && b.numberKey && a.numberKey !== b.numberKey) {
      return naturalCompare(a.numberKey, b.numberKey);
    }
    return naturalCompare(a.displayName, b.displayName);
  });

  return candidates.map((c) => c.item);
}
