import { useEffect, useState } from "react";
import { loadData } from "../data/index.ts";
import type { BasemapFile, PlacesFile, StopsFile } from "../network/format.ts";
import { readStops, type Stops } from "../network/network.ts";
import { Gazetteer } from "../places/gazetteer.ts";

export interface CityData {
  basemap: BasemapFile | null;
  stops: Stops | null;
  places: PlacesFile | null;
  gazetteer: Gazetteer | null;
  collectedOn: StopsFile["collectedOn"] | null;
}

const EMPTY: CityData = { basemap: null, stops: null, places: null, gazetteer: null, collectedOn: null };

/** 지도를 그리고 이름을 찾는 데 쓰는 자료. 받는 대로 하나씩 채운다. */
export function useCityData(): { city: CityData; error: Error | null } {
  const [city, setCity] = useState(EMPTY);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    const fill = (part: Partial<CityData>) => setCity((known) => ({ ...known, ...part }));
    const loadNames = async () => {
      const [stopsFile, places] = await Promise.all([loadData("stops"), loadData("places")]);
      const stops = readStops(stopsFile);
      fill({ stops, places, collectedOn: stopsFile.collectedOn });
      // 이름 사전을 만드는 동안 불빛이 먼저 보이게 한 박자 쉰다.
      await new Promise((resolve) => setTimeout(resolve));
      fill({ gazetteer: new Gazetteer(stops, places) });
    };
    Promise.all([loadData("basemap").then((basemap) => fill({ basemap })), loadNames()]).catch(setError);
  }, []);
  return { city, error };
}
