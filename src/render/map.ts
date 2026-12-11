// Geographic data for the "map" template, and the check that routes stay at sea.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { geoArea, geoBounds, geoContains, geoDistance } from "d3-geo";
import type { Feature, MultiPolygon, Polygon, Position } from "geojson";
import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import type { Visual } from "./templates.ts";
import "./web/geo.js";

const require = createRequire(import.meta.url);

type MapVisual = Extract<Visual, { template: "map" }>;
type Land = Topology<{ land: GeometryCollection }>;
type Countries = Topology<{ countries: GeometryCollection<{ name: string }> }>;
type Shape = Polygon | MultiPolygon;

export interface DocGeo {
  curve(waypoints: Position[], step?: number): [number, number][];
}
export const docGeo = () => (globalThis as unknown as { DocGeo: DocGeo }).DocGeo;

const files = (detail: string) => [`world-atlas/land-${detail}.json`, `world-atlas/countries-${detail}.json`];

function polygons(shapes: Feature[]): Feature<Polygon>[] {
  return shapes.flatMap(({ geometry }) => {
    const { type, coordinates } = geometry as Shape;
    const list = type === "Polygon" ? [coordinates] : coordinates;
    return list.map((c) => {
      const polygon: Feature<Polygon> = { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: c as Position[][] } };
      // A ring wound the wrong way means "the whole globe except this", which floods the sea.
      if (geoArea(polygon) > 2 * Math.PI) polygon.geometry.coordinates = polygon.geometry.coordinates.map((ring) => [...ring].reverse());
      return polygon;
    });
  });
}

/** Close-ups carry only the coastlines near where the camera goes, to keep frames fast. */
function near(visual: MapVisual) {
  const centers = visual.camera.map((c) => c.center);
  const [west, east] = [Math.min(...centers.map((c) => c[0])) - 25, Math.max(...centers.map((c) => c[0])) + 25];
  const [south, north] = [Math.min(...centers.map((c) => c[1])) - 20, Math.max(...centers.map((c) => c[1])) + 20];
  return (shape: Feature) => {
    const [[w, s], [e, n]] = geoBounds(shape);
    return s <= north && n >= south && (w > e || (w <= east && e >= west));
  };
}

/** Names the model and owners tend to use, mapped to the Natural Earth spelling. */
const ALIASES: Record<string, string> = {
  "united states": "United States of America",
  usa: "United States of America",
  us: "United States of America",
  "u.s.": "United States of America",
  america: "United States of America",
  uk: "United Kingdom",
  "great britain": "United Kingdom",
  britain: "United Kingdom",
  uae: "United Arab Emirates",
  "czech republic": "Czechia",
  "south korea": "South Korea",
  "republic of korea": "South Korea",
  "democratic republic of the congo": "Dem. Rep. Congo",
  "drc": "Dem. Rep. Congo",
  "bosnia and herzegovina": "Bosnia and Herz.",
  "dominican republic": "Dominican Rep.",
  "central african republic": "Central African Rep.",
  "ivory coast": "Côte d'Ivoire",
  eswatini: "eSwatini",
  swaziland: "eSwatini",
  turkiye: "Turkey",
  "türkiye": "Turkey",
  burma: "Myanmar",
};

export function mapData(visual: MapVisual) {
  const [landFile, countriesFile] = files(visual.detail) as [string, string];
  const landTopology = require(landFile) as Land;
  const countryTopology = require(countriesFile) as Countries;
  const all = polygons(feature(landTopology, landTopology.objects.land).features);
  const countries = feature(countryTopology, countryTopology.objects.countries).features;

  return {
    land: { type: "FeatureCollection", features: visual.detail === "10m" ? all.filter(near(visual)) : all },
    borders: mesh(countryTopology, countryTopology.objects.countries, (a, b) => a !== b),
    highlights: visual.countries.map(({ name }) => {
      const country = countries.find((c) => c.properties.name === (ALIASES[name.trim().toLowerCase()] ?? name));
      if (!country) throw new Error(`Unknown country "${name}"; use Natural Earth names such as "Egypt"`);
      return country;
    }),
  };
}

export interface Allowance {
  at: [number, number];
  /** Radius in kilometres around the point where touching land is expected (ports, canals). */
  km: number;
}

/** Points of the drawn curve that fall on land outside the allowed areas. */
export function landCrossings(waypoints: Position[], allowed: Allowance[] = []): [number, number][] {
  const topology = require(files("50m")[0]!) as Land;
  const shapes = polygons(feature(topology, topology.objects.land).features).map((shape) => ({ shape, bounds: geoBounds(shape) }));
  return docGeo()
    .curve(waypoints, 0.25)
    .filter((point) => {
      if (allowed.some((a) => geoDistance(point, a.at) * 6371 <= a.km)) return false;
      return shapes.some(({ shape, bounds: [[w, s], [e, n]] }) => {
        const inside = point[1] >= s && point[1] <= n && (w > e || (point[0] >= w && point[0] <= e));
        return inside && geoContains(shape, point);
      });
    });
}

export function mapSources(detail: string): Buffer[] {
  return [
    readFileSync(new URL("./map.ts", import.meta.url)),
    readFileSync(new URL("./web/geo.js", import.meta.url)),
    ...files(detail).map((file) => readFileSync(require.resolve(file))),
  ];
}

/** Outlines of the continents and islands (110 m detail) as [lon, lat] rings, for the globe templates. */
export function landRings(): [number, number][][] {
  const topology = require("world-atlas/land-110m.json") as Land;
  const round = (v: number) => Math.round(v * 10) / 10;
  return polygons(feature(topology, topology.objects.land).features).map((polygon) =>
    (polygon.geometry.coordinates[0] as Position[]).map(([lon, lat]) => [round(lon!), round(lat!)] as [number, number]),
  );
}

/** The bytes the globe templates are drawn from, for the render cache. */
export const landSource = () => readFileSync(require.resolve("world-atlas/land-110m.json"));
