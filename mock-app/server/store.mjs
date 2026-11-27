import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { emptyData } from "./core.mjs";

const isCard = (card) =>
  card && typeof card.id === "string" && typeof card.question === "string" && typeof card.answer === "string" &&
  typeof card.source?.url === "string" && Number.isFinite(card.schedule?.due);

const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const words = (value, missing) => String(value ?? missing);

// Fills in what a file edited by hand may lack, so nothing broken is ever served or written back.
// Every card and every other field is kept.
function repair({ daily, cards, ...data }) {
  return {
    ...data,
    daily: { ...daily, date: words(daily?.date, ""), reviewed: number(daily?.reviewed) },
    cards: cards.map((card) => ({
      ...card,
      source: { ...card.source, title: words(card.source.title, "Untitled page"), highlight: words(card.source.highlight, "") },
      schedule: {
        ...card.schedule,
        intervalDays: number(card.schedule.intervalDays),
        reps: number(card.schedule.reps),
        lapses: number(card.schedule.lapses),
        lastReviewedAt: card.schedule.lastReviewedAt ?? null,
      },
    })),
  };
}

export function openStore(directory) {
  mkdirSync(directory, { recursive: true });
  const file = join(directory, "cards.json");
  return {
    file,
    load() {
      if (!existsSync(file)) return emptyData();
      let data;
      try {
        data = JSON.parse(readFileSync(file, "utf8"));
      } catch (error) {
        throw new Error(`${file} is not valid JSON, so nothing was changed. Fix or move the file. ${error.message}`);
      }
      if (data?.version !== 1 || !Array.isArray(data.cards) || !data.cards.every(isCard)) {
        throw new Error(`${file} is not a card file this version understands, so nothing was changed.`);
      }
      return repair(data);
    },
    // Write to a second file and rename, so a crash cannot leave half a file.
    save(data) {
      writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
      renameSync(`${file}.tmp`, file);
    },
  };
}
