import type { BasemapFile, CrossroadsFile, DayType, PlacesFile, StopsFile, TimetableFile } from "../network/format.ts";

/** 이 폴더의 JSON 파일. pipeline/build.ts가 만들고, crossroads만 pipeline/crossroads.ts가 만든다. */
interface DataFiles extends Record<DayType, TimetableFile> {
  basemap: BasemapFile;
  crossroads: CrossroadsFile;
  places: PlacesFile;
  stops: StopsFile;
}

/** 배포할 때 파일 이름에 내용의 해시가 붙는다. 그래서 정류장 번호가 어긋난 옛 시각표와 섞일 일이 없다. */
const urls = import.meta.glob<string>("./*.json", { query: "?url", import: "default", eager: true });

export const dataUrls = Object.values(urls);

/** 화면과 작업자가 같은 파일을 읽어도 브라우저가 한 번만 받는다. */
export async function loadData<Name extends keyof DataFiles>(name: Name): Promise<DataFiles[Name]> {
  const response = await fetch(urls[`./${name}.json`]);
  if (!response.ok) throw new Error(`${name} 자료를 받지 못했다(${response.status})`);
  return response.json();
}
