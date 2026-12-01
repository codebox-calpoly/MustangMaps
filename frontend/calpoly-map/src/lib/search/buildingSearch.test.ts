import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FeatureCollection, GeoJsonProperties } from "geojson";
import {
  parseBuildingName,
  searchBuildings,
  toBuildingNumberKey,
} from "./buildingSearch";

type B = { properties: GeoJsonProperties };
const b = (name: string, ref?: string): B => ({
  properties: ref === undefined ? { name } : { name, ref },
});
const names = (results: B[]) => results.map((r) => r.properties?.name);

const fixture: B[] = [
  b("100 Shasta Hall", "100"),
  b("Alan A. Erhart Agriculture", "10"),
  b("101 Diablo Hall", "101"),
  b("Research Development Center", "4"),
  b("Engineering South", "40"),
  b("1901 Dining Complex", "19"),
  b("Mathematics and Science (38)"),
  b("48K- EHS Greenhouse"),
  b("Equine Center Pavilion (032-A)"),
  b("Kennedy Library", "35"),
  b("Building 072 Offices"),
  b("Unnamed"),
  { properties: { ref: "99" } }, // no name -> never listed
];

// ── toBuildingNumberKey ─────────────────────────────────────────────────

test("toBuildingNumberKey normalizes building numbers", () => {
  assert.equal(toBuildingNumberKey("10"), "10");
  assert.equal(toBuildingNumberKey("010"), "10");
  assert.equal(toBuildingNumberKey("Building 10"), "10");
  assert.equal(toBuildingNumberKey("032-A"), "32a");
  assert.equal(toBuildingNumberKey("171F"), "171f");
  assert.equal(toBuildingNumberKey("library"), null);
  assert.equal(toBuildingNumberKey("10 shasta"), null);
});

// ── ranking ─────────────────────────────────────────────────────────────

test("exact building number ranks before longer numbers with the same prefix", () => {
  assert.deepEqual(names(searchBuildings(fixture, "10")), [
    "Alan A. Erhart Agriculture",
    "100 Shasta Hall",
    "101 Diablo Hall",
  ]);
});

test("building 4 ranks before building 40", () => {
  const results = names(searchBuildings(fixture, "4"));
  assert.equal(results[0], "Research Development Center");
  assert.ok(results.indexOf("Engineering South") > 0);
});

test("'building N', leading zeros and whitespace still find the exact number", () => {
  for (const q of ["building 10", "Building 10", "010", "  10  "]) {
    assert.equal(names(searchBuildings(fixture, q))[0], "Alan A. Erhart Agriculture", q);
  }
});

test("number in a name only counts when the building has no ref", () => {
  // Building 19's name starts with 1901, but its ref is what identifies it.
  assert.equal(names(searchBuildings(fixture, "19"))[0], "1901 Dining Complex");
  assert.equal(names(searchBuildings(fixture, "48k"))[0], "48K- EHS Greenhouse");
  assert.equal(names(searchBuildings(fixture, "38"))[0], "Mathematics and Science (38)");
  assert.equal(names(searchBuildings(fixture, "32a"))[0], "Equine Center Pavilion (032-A)");
  assert.equal(names(searchBuildings(fixture, "72"))[0], "Building 072 Offices");
});

test("repeated spaces in the query are ignored", () => {
  assert.deepEqual(names(searchBuildings(fixture, "kennedy  library")), ["Kennedy Library"]);
});

test("partial number searches still return every building with that prefix", () => {
  const results = names(searchBuildings(fixture, "1"));
  for (const n of ["100 Shasta Hall", "Alan A. Erhart Agriculture", "101 Diablo Hall", "1901 Dining Complex"]) {
    assert.ok(results.includes(n), n);
  }
  // Numeric order among prefix matches: 10, 19, 100, 101.
  assert.deepEqual(results.slice(0, 4), [
    "Alan A. Erhart Agriculture",
    "1901 Dining Complex",
    "100 Shasta Hall",
    "101 Diablo Hall",
  ]);
});

test("name searches rank prefix matches before substring matches", () => {
  assert.deepEqual(names(searchBuildings(fixture, "eng")), ["Engineering South"]);
  assert.deepEqual(names(searchBuildings(fixture, "library")), ["Kennedy Library"]);
  // "hall": word-prefix matches, sorted by name.
  assert.deepEqual(names(searchBuildings(fixture, "hall")), ["100 Shasta Hall", "101 Diablo Hall"]);
  // substring inside a word still matches
  assert.deepEqual(names(searchBuildings(fixture, "nnedy")), ["Kennedy Library"]);
});

test("exact name beats prefix match", () => {
  const data = [b("Library Annex"), b("Library")];
  assert.deepEqual(names(searchBuildings(data, "library")), ["Library", "Library Annex"]);
});

test("empty query lists all named buildings and nothing matches junk", () => {
  assert.equal(searchBuildings(fixture, "").length, fixture.length - 1);
  assert.deepEqual(searchBuildings(fixture, "zzzz"), []);
});

test("does not mutate the input array", () => {
  const copy = [...fixture];
  searchBuildings(fixture, "10");
  assert.deepEqual(fixture, copy);
});

// ── parseBuildingName (used to open the selected result) ───────────────

test("parseBuildingName keeps display name and number consistent", () => {
  assert.deepEqual(parseBuildingName("Mathematics and Science (38)"), {
    displayName: "Mathematics and Science",
    buildingRef: "38",
  });
  assert.deepEqual(parseBuildingName("Alan A. Erhart Agriculture", "10"), {
    displayName: "Alan A. Erhart Agriculture",
    buildingRef: "10",
  });
});

// ── real campus data ────────────────────────────────────────────────────

const campus = (
  JSON.parse(
    readFileSync(join(__dirname, "../../../geojson_files/buildings.geojson"), "utf8"),
  ) as FeatureCollection
).features as B[];

const top = (q: string) => {
  const r = searchBuildings(campus, q)[0];
  return { name: r?.properties?.name, ref: r?.properties?.ref };
};

test("campus data: '10' returns Building 10 before Building 100", () => {
  const results = searchBuildings(campus, "10");
  const refs = results.map((r) => r.properties?.ref);
  assert.equal(top("10").ref, "10");
  assert.match(String(top("10").name), /Erhart/);
  assert.ok(refs.indexOf("10") < refs.indexOf("100"));
});

test("campus data: '4' returns Building 4 before Building 40", () => {
  const refs = searchBuildings(campus, "4").map((r) => r.properties?.ref);
  assert.equal(refs[0], "4");
  assert.ok(refs.indexOf("4") < refs.indexOf("40"));
});

test("campus data: alias 'aglish' finds buildings 10 and 22", () => {
  for (const q of ["aglish", "Aglish", "agli"]) {
    const refs = searchBuildings(campus, q).map((r) => r.properties?.ref);
    assert.deepEqual(refs.slice(0, 2).sort(), ["10", "22"], q);
  }
});

test("campus data: name searches still work", () => {
  assert.match(String(top("shasta").name), /Shasta/);
  assert.match(String(top("engineering").name), /^Engineering/);
});
