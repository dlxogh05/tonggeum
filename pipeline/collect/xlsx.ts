import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" };
const decodeXml = (text: string) => text.replace(/&(?:lt|gt|quot|apos|amp);/g, (entity) => ENTITIES[entity]);

/** 첫 번째 시트를 첫 줄(열 이름)을 키로 하는 객체들로 읽는다. */
export async function readXlsx(path: string): Promise<Record<string, string>[]> {
  const files = unzipSync(await readFile(path), {
    filter: ({ name }) => name === "xl/sharedStrings.xml" || name === "xl/worksheets/sheet1.xml"
  });
  const strings = [...strFromU8(files["xl/sharedStrings.xml"]).matchAll(/<si>(.*?)<\/si>/gs)].map(([, item]) =>
    decodeXml([...item.matchAll(/<t[^>]*>(.*?)<\/t>/gs)].map(([, text]) => text).join(""))
  );

  let header: Record<string, string> | undefined;
  const rows: Record<string, string>[] = [];
  for (const [, row] of strFromU8(files["xl/worksheets/sheet1.xml"]).matchAll(/<row[^>]*>(.*?)<\/row>/gs)) {
    const cells: Record<string, string> = {};
    for (const [, column, attributes, value] of row.matchAll(/<c r="([A-Z]+)\d+"([^>]*)><v>(.*?)<\/v>/gs)) {
      cells[column] = attributes.includes('t="s"') ? strings[Number(value)] : decodeXml(value);
    }
    if (!header) {
      header = cells;
      continue;
    }
    rows.push(Object.fromEntries(Object.entries(header).map(([column, name]) => [name, cells[column] ?? ""])));
  }
  return rows;
}
