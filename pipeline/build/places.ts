import type { PlaceFile, PlacesFile } from "../../src/network/format.ts";
import { distance, toPlane, type LatLon } from "../../src/network/geo.ts";
import { readOsm, type OsmElement } from "../collect/openStreetMap.ts";
import { readSubwayRiders, type RidersRow } from "../collect/subwayRiders.ts";
import { districtOf, type District } from "./districts.ts";
import type { Stop } from "./schedule.ts";

/** 하루에 이만큼은 밤 10시 넘어 타야 밤에 사람이 모이는 동네로 본다. */
const MIN_NIGHT_RIDERS = 400;
/** 이보다 가까운 역은 같은 동네로 묶고 사람이 많은 역 이름을 쓴다. */
const AREA_SPACING_METERS = 650;

/** 밤에 붐비지만 놀러 가는 곳은 아니다. */
const TERMINALS = /^(인천공항|김포공항)/;

/** 서울 교통카드 자료에 없는 인천·신분당선·김포의 번화가 */
const EXTRA_AREAS = ["예술회관", "인천터미널", "센트럴파크", "계산", "주안", "광교중앙", "구래", "사우"];

export async function buildPlaces(
  osmDir: string,
  ridersDir: string,
  districts: District[],
  stations: Stop[]
): Promise<PlacesFile> {
  const toPlaceFile = (name: string, at: LatLon): PlaceFile => ({
    name,
    lat: Number(at.lat.toFixed(4)),
    lon: Number(at.lon.toFixed(4)),
    district: districts[districtOf(districts, at)]?.name ?? ""
  });
  const elements = (await readOsm(osmDir, "neighborhoods")).filter((element) => element.tags?.name);
  const [suburbs, neighborhoods] = [true, false].map((isSuburb) =>
    elements
      .filter((element) => (element.tags!.place === "suburb") === isSuburb)
      .map((element) => toPlaceFile(nameOf(element), { lat: element.lat!, lon: element.lon! }))
  );
  return {
    areas: findAreas(await readSubwayRiders(ridersDir), stations).map((station) =>
      toPlaceFile(station.name.replace(/역$/, ""), station)
    ),
    districts: districts.map((district) => ({ ...toPlaceFile(district.name, district.center), district: "" })),
    suburbs,
    neighborhoods: withoutRepeats(neighborhoods)
  };
}

/** 일산신도시는 다들 일산이라고 부른다. 한강신도시처럼 떼면 다른 곳이 되는 이름은 그대로 둔다. */
const nameOf = ({ tags }: OsmElement) =>
  (tags!["name:ko"] ?? tags!.name).replace(/(?<!한강|공항|국제|혁)신도시$/, "");

/** 밤 10시 넘어 타는 사람이 많은 역부터 고르고, 그 둘레의 역은 건너뛴다. */
function findAreas(rows: RidersRow[], stations: Stop[]): Stop[] {
  const byName = new Map(stations.map((station) => [station.name.replace(/역$/, ""), station]));
  const nightRiders = new Map<string, number>();
  for (const row of rows) {
    const name = row.STTN.replace(/\(.*\)$/, "").replace(/역$/, "");
    const riders = row.HR_22_GET_ON_NOPE + row.HR_23_GET_ON_NOPE + row.HR_0_GET_ON_NOPE;
    nightRiders.set(name, (nightRiders.get(name) ?? 0) + riders / 30);
  }

  const busiest = [...nightRiders]
    .filter(([name, riders]) => riders >= MIN_NIGHT_RIDERS && !TERMINALS.test(name))
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);
  const areas: Stop[] = [];
  for (const name of [...busiest, ...EXTRA_AREAS]) {
    const station = byName.get(name);
    if (!station) {
      console.log(`  번화가 "${name}"역은 노선망에 없어 뺐다`);
      continue;
    }
    const isNew = areas.every((area) => distance(toPlane(area), toPlane(station)) > AREA_SPACING_METERS);
    if (isNew) areas.push(station);
  }
  return areas;
}

function withoutRepeats(places: PlaceFile[]): PlaceFile[] {
  return [...new Map(places.map((place) => [`${place.district} ${place.name}`, place])).values()];
}
