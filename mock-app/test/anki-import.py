# Imports Learn's exported Anki file into a brand new throwaway Anki collection. Your Anki cards are not opened.
# Run with the Python that ships inside Anki, giving two versions of the file.
import os, sys, tempfile
from anki.collection import Collection, ImportCsvRequest

folder = tempfile.mkdtemp(prefix="learn-anki-")
col = Collection(os.path.join(folder, "collection.anki2"))
failed = False
for path in sys.argv[1:]:
    metadata = col.get_csv_metadata(path=path, delimiter=None)
    log = col.import_csv(ImportCsvRequest(path=path, metadata=metadata)).log
    notes = [col.get_note(n) for n in col.find_notes("deck:Learn")]
    print(f"imported {os.path.basename(path)}: new={len(log.new)} updated={len(log.updated)} total in deck Learn={len(notes)}")
    for note in notes:
        print("   Q:", note.fields[0], "| A:", note.fields[1], "| tags:", note.tags)
col.close()
