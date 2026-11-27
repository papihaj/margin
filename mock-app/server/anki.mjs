// Your cards as one file that Anki can import.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const ankiField = (value) => {
  const plain = String(value).replace(/[\t\r\n]+/g, " ");
  return plain.includes('"') ? `"${plain.replaceAll('"', '""')}"` : plain;
};

// The first lines tell Anki how to read the file. The id column lets a second import update cards.
export function ankiText(cards) {
  const header = ["#separator:tab", "#html:false", "#notetype:Basic", "#deck:Learn", "#guid column:1", "#tags column:4"];
  const rows = cards.map((card) => [card.id, card.question, card.answer, "learn"].map(ankiField).join("\t"));
  return [...header, ...rows, ""].join("\n");
}

// Writes a new file and never over one that is there. Returns its path.
export function writeNew(directory, name, extension, text) {
  for (let n = 1; ; n++) {
    const path = join(directory, `${name}${n > 1 ? `-${n}` : ""}${extension}`);
    try {
      writeFileSync(path, text, { flag: "wx" });
      return path;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
}
