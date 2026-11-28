import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { emptyData, fromCards, arrange } from "./core.mjs";

const isNote = (note) => note && typeof note.id === "string" && typeof note.text === "string" && typeof note.url === "string";

const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} is not valid JSON, so nothing was changed. Fix or move the file. ${error.message}`);
  }
};

export function openStore(directory) {
  mkdirSync(directory, { recursive: true });
  const file = join(directory, "notes.json");
  const cards = join(directory, "cards.json");
  const save = (data) => {
    writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
    renameSync(`${file}.tmp`, file);
  };
  return {
    file,
    save,
    load() {
      if (!existsSync(file)) {
        const data = emptyData();
        if (existsSync(cards)) data.notes = fromCards(read(cards).cards ?? []);
        arrange(data);
        save(data);
        return data;
      }
      const data = read(file);
      if (data?.version !== 1 || !Array.isArray(data.notes) || !data.notes.every(isNote)) {
        throw new Error(`${file} is not a note file this version understands, so nothing was changed.`);
      }
      return arrange(data);
    },
  };
}
