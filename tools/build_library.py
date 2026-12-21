#!/usr/bin/env python3
"""Genera data/esercizi.json e apps-script/Seed.gs da tools/esercizi.tsv.

Uso:  python3 tools/build_library.py
Regole:
- l'`id` è scritto nel TSV e NON va mai cambiato (lo storico nel foglio lo usa);
  per rinominare un esercizio cambia solo `nome`.
- righe nuove: lascia `id` vuoto, lo script lo genera dallo slug del nome.
"""
import csv, json, re, sys, unicodedata, datetime, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / "esercizi.tsv"
GRUPPI = ["Petto", "Dorsali", "Schiena alta", "Lombari", "Trapezi", "Spalle", "Bicipiti", "Tricipiti",
          "Avambracci", "Quadricipiti", "Femorali", "Glutei", "Polpacci", "Adduttori", "Abduttori",
          "Addominali", "Obliqui"]
ATTREZZI = ["bilanciere", "manubri", "cavi", "macchina", "corpo libero", "bilanciere EZ", "kettlebell",
            "Smith machine", "elastici"]
MISURE = ["peso_reps", "corpo_libero"]

def slug(s):
    s = unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")

def split(s):
    return [x.strip() for x in s.split(";") if x.strip()]

def main():
    rows = list(csv.DictReader(SRC.open(encoding="utf-8"), delimiter="\t"))
    out, errors, seen = [], [], set()
    for i, r in enumerate(rows, start=2):
        ex = {
            "id": r["id"].strip() or slug(r["nome"]),
            "nome": r["nome"].strip(),
            "gruppo": r["gruppo"].strip(),
            "secondari": split(r["secondari"]),
            "attrezzo": r["attrezzo"].strip(),
            "tipo_misura": r["tipo_misura"].strip(),
            "alias": split(r["alias"]),
            "img": "",
        }
        if ex["id"] in seen: errors.append(f"riga {i}: id duplicato {ex['id']}")
        seen.add(ex["id"])
        if ex["gruppo"] not in GRUPPI: errors.append(f"riga {i}: gruppo sconosciuto {ex['gruppo']}")
        for s in ex["secondari"]:
            if s not in GRUPPI: errors.append(f"riga {i}: secondario sconosciuto {s}")
        if ex["attrezzo"] not in ATTREZZI: errors.append(f"riga {i}: attrezzo sconosciuto {ex['attrezzo']}")
        if ex["tipo_misura"] not in MISURE: errors.append(f"riga {i}: tipo_misura {ex['tipo_misura']}")
        out.append(ex)
    if errors:
        print("\n".join(errors)); sys.exit(1)
    data = {"schema_version": 1, "generated": datetime.date.today().isoformat(),
            "gruppi": GRUPPI, "attrezzi": ATTREZZI, "exercises": out}
    (ROOT / "data").mkdir(exist_ok=True)
    (ROOT / "data" / "esercizi.json").write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    # Seed.gs: righe già nell'ordine delle colonne del tab Esercizi (vedi SCHEMA in Code.gs)
    seed = [[e["nome"], e["gruppo"], ", ".join(e["secondari"]), e["attrezzo"], e["tipo_misura"],
             "; ".join(e["alias"]), e["img"], False, e["id"]] for e in out]
    gs = ("// GENERATO da tools/build_library.py — non modificare a mano.\n"
          "// Colonne: nome, gruppo, secondari, attrezzo, tipo_misura, alias, img, nascosto, id\n"
          "const SEED_ESERCIZI = [\n" + ",\n".join("  " + json.dumps(r, ensure_ascii=False) for r in seed) + "\n];\n")
    (ROOT / "apps-script").mkdir(exist_ok=True)
    (ROOT / "apps-script" / "Seed.gs").write_text(gs, encoding="utf-8")
    print(f"OK: {len(out)} esercizi → data/esercizi.json, apps-script/Seed.gs")

if __name__ == "__main__":
    main()
