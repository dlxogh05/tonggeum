import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

export const rawDir = join(root, "data", "raw");
export const schedulesDir = join(root, "data", "schedules");
export const dataDir = join(root, "src", "data");
export const shapesDir = join(dataDir, "shapes");
export const streetsDir = join(root, "public", "streets");
export const tracksFile = join(root, "data", "tracks.json");
