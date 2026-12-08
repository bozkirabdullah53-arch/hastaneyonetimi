import hashlib
import json
import re
import warnings
from pathlib import Path

import openpyxl
import pymupdf

ROOT = Path(r"C:\Users\Abdullah\OneDrive\Desktop\Hastane Yıllık")
OUT = Path(__file__).resolve().parents[1] / "src" / "audit-questions.json"
warnings.filterwarnings("ignore")

PDF_SPECS = [
    ("destek-kalite", "Destek kalite.pdf", [
        ("15", "Karşılama, temizlik ve bekleme alanları", 1, 8),
        ("16", "Hasta odası, mahremiyet ve destek koşulları", 2, 7),
        ("17", "Tesis yerleşimi, düşme ve güvenlik", 3, 8),
        ("18", "Yangın, acil durum ve teknik altyapı", 4, 10),
    ]),
    ("idari-mali-isler", "İdari Mali İşler.pdf", [
        ("19.1", "Biyomedikal cihaz envanteri", 1, 5), ("19.2", "Cihaz durum ve arıza takibi", 2, 5),
        ("19.3", "Bakım ve kalibrasyon", 2, 5), ("20.1", "İlaç ve tıbbi sarf ihtiyaç planlaması", 3, 5),
        ("20.2", "Birim stok ve miat kontrolü", 4, 4), ("20.3", "Beş günlük stok miktarı", 4, 5),
        ("20.4", "Miadı yaklaşan ürünler", 5, 4), ("20.5", "Miat uyarı mekanizması", 6, 4),
        ("20.6", "Kısmi doz bildirimi", 6, 4), ("20.7", "İade oranlarının izlenmesi", 7, 4),
        ("20.8", "Faturalandırılabilir ürünler", 8, 5), ("21.1", "Medikal depo stok doğruluğu", 8, 4),
        ("21.2", "Minimum ve kritik stok seviyeleri", 9, 5), ("21.3", "MKYS tüketim bildirimleri", 10, 4),
        ("21.4", "Tüketim ve faturalandırma", 10, 4), ("21.5", "Hareketsiz ürünlerin izlenmesi", 11, 5),
        ("21.6", "Stok gün süresi", 12, 4), ("21.7", "Tekil takip kayıtları", 13, 4),
        ("21.8", "Kemoterapi ilaç hazırlama", 13, 5), ("21.9", "Akılcı ilaç kullanımı", 14, 5),
        ("22.1", "Hasta kayıt süreçleri", 15, 5), ("22.2", "Hizmet kayıtları ve gelir kaybı", 15, 5),
        ("22.3", "Hasta ve ürün bazlı gelir analizi", 16, 6), ("22.4", "Branş bazlı gelir analizi", 17, 5),
        ("22.5", "Tahsil edilemeyen alacaklar", 18, 5), ("22.6", "Manuel faturalandırma", 18, 5),
        ("23.1", "Ana gider kalemleri", 19, 7), ("23.2", "İşletme ve tüketim giderleri", 20, 7),
        ("23.3", "Nöbet ve fazla mesai giderleri", 21, 6), ("23.4", "Birim maliyet göstergeleri", 22, 6),
    ]),
    ("saglik-bakim", "Sağlık Bakım.pdf", [
        ("4.1", "Acil servis hemşirelik personeli planlaması", 1, 5), ("8.1", "Ebe polikliniği", 2, 8),
        ("8.2", "Gebe okulu", 3, 6), ("8.5", "Ebelerin eşlik ettiği normal doğumlar", 3, 3),
        ("9.1", "Yoğun bakım hasta yakını bilgilendirmesi", 4, 2), ("9.2", "Bilgilendirme süreci", 4, 4),
        ("9.3", "Günlük bilgilendirme", 5, 2), ("9.4", "Yoğun bakım ziyaret kuralları", 5, 2),
        ("9.5", "Ziyaret kayıtları", 6, 3), ("10.5", "Basınç yaralanmalarının izlenmesi", 6, 5),
        ("10.6", "Enfeksiyon önleme uygulamaları", 7, 4), ("16.5", "Hasta öğünleri ve hijyen", 8, 2),
        ("16.6", "Aydınlatma ve havalandırma", 8, 2), ("16.7", "Hasta transfer güvenliği", 9, 4),
        ("20.4", "Klinik ilaç ve sarf miat kontrolü", 9, 3), ("20.5", "Klinik miat uyarıları", 10, 2),
        ("20.6", "Klinikte kısmi doz uygulaması", 11, 3), ("20.7", "Klinik ürün iadeleri", 11, 3),
        ("20.8", "Hasta bazlı malzeme kullanımı", 12, 3),
    ]),
]

def clean(text):
    return re.sub(r"\s+", " ", text).strip()

sources, criteria, questions = [], [], []
for source_id, filename, specs in PDF_SPECS:
    path = ROOT / filename
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    sources.append({"id": source_id, "name": filename, "count": sum(x[3] for x in specs), "imported": 0, "version": f"SHA-256 {digest}"})
    doc = pymupdf.open(path)
    found_by_criterion = {code: [] for code, *_ in specs}
    current = None
    pending = []
    checkbox_seen = 0
    for page_number, page in enumerate(doc, 1):
        for raw in page.get_text().splitlines():
            line = clean(raw)
            head = re.match(r"^(\d+(?:\.\d+)?)(?:\s*\||\s+\S)", line)
            if head and head.group(1) in found_by_criterion:
                if current is not None and current != head.group(1) and pending:
                    prompt = clean(" ".join(pending))
                    if prompt and "?" in prompt:
                        found_by_criterion[current].append((page_number, prompt))
                    pending = []
                current = head.group(1)
                continue
            if current is None:
                continue
            if line in {"E", "H", "UD"}:
                continue
            checkbox_count = raw.count("☐")
            if checkbox_count:
                text = clean(line.replace("☐", " "))
                if text:
                    pending.append(text)
                checkbox_seen += checkbox_count
                if checkbox_seen >= 3:
                    prompt = clean(" ".join(pending))
                    if prompt and "?" in prompt:
                        found_by_criterion[current].append((page_number, prompt))
                    pending = []
                    checkbox_seen = 0
                continue
            if line in {"E", "H", "UD"}:
                continue
            if "İNCELEME VE SAHA" in line or line.startswith("Kanıt belgeleri"):
                continue
            if line and not re.match(r"^\d+\s*$", line) and not line.startswith(("SDS |", "Kontrol tarihi", "Kontrolü yapan", "Hayır yanıtlarında", "Saha kontrol sorusu")):
                pending.append(line)
    for code, title, expected_page, expected_count in specs:
        items = found_by_criterion[code]
        if len(items) != expected_count:
            raise SystemExit(f"{filename} ölçüt {code}: {len(items)} soru bulundu, {expected_count} bekleniyordu; aktarım durduruldu")
        criterion_id = f"{source_id}-{code}"
        ids = []
        criteria.append({"id": criterion_id, "sourceId": source_id, "sourceName": filename, "code": code, "title": title, "page": expected_page, "questionIds": ids})
        for order, (page_no, text) in enumerate(items, 1):
            qid = f"{criterion_id}-{order}"
            ids.append(qid)
            question = {"id": qid, "sourceId": source_id, "sourceName": filename, "code": code, "criterionId": criterion_id, "page": page_no, "order": order, "text": text}
            if source_id == "destek-kalite" and code == "17" and order == 6:
                question.update({"polarity": "reverse", "meaning": "Ters ifade; kaynaktaki olumsuz cümle korunur."})
            if source_id == "idari-mali-isler" and code == "21.8" and order in (3, 4):
                question["condition"] = "İlgili kemoterapi/otomatik hazırlama hizmeti varsa uygulanır; aksi halde gerekçe ile uygulanamaz değerlendirilebilir."
            questions.append(question)

workbook_path = ROOT / "Hastane_Gelir_Gider_Analiz_Sistemi (1).xlsm"
wb = openpyxl.load_workbook(workbook_path, read_only=True, data_only=True, keep_vba=False)
excel_specs = [
    ("excel-income", "Gelir Analizi", "SDS.FR.15", [(8,"22.1",5),(71,"22.2",6),(136,"22.3",7),(155,"22.4",4),(175,"22.5",5),(190,"22.6",5),(206,"22.7",3)]),
    ("excel-expense", "Gider Analizi", "SDS.FR.16", [(8,"23.1",7),(23,"23.2",9),(55,"23.3",4),(74,"23.4",7),(90,"23.5",3)]),
]
for source_id, sheet, form, blocks in excel_specs:
    source_name = f"{sheet} · {form}"
    sources.append({"id":source_id,"name":source_name,"count":sum(x[2] for x in blocks),"imported":0,"version":f"Kaynak çalışma sayfası {sheet}; soru satırları D sütunu"})
    ws = wb[sheet]
    for index, (start, code, expected) in enumerate(blocks):
        end = blocks[index+1][0] if index+1 < len(blocks) else ws.max_row + 1
        prompts = []
        for row_no, (text,) in enumerate(ws.iter_rows(min_row=start+1, max_row=end-1, min_col=4, max_col=4, values_only=True), start+1):
            if not isinstance(text, str):
                continue
            value = clean(text)
            if not value or value == "DEĞERLENDİRME SORULARI":
                continue
            if "?" in value or re.search(r"\b(mı|mi|mu|mü)$", value, re.I):
                if value.casefold() in {"bestami", "mevlüt"}:
                    continue
                prompts.append((row_no, value))
        if len(prompts) != expected:
            raise SystemExit(f"{sheet} ölçüt {code}: {len(prompts)} soru bulundu, {expected} bekleniyordu; aktarım durduruldu")
        criterion_id = f"{source_id}-{code}"
        ids = []
        criteria.append({"id":criterion_id,"sourceId":source_id,"sourceName":source_name,"code":code,"title":f"{form} ölçüt {code}","sheet":sheet,"page":1,"questionIds":ids})
        for order, (row_no, text) in enumerate(prompts, 1):
            qid = f"{criterion_id}-{order}"
            ids.append(qid)
            q = {"id":qid,"sourceId":source_id,"sourceName":source_name,"code":code,"criterionId":criterion_id,"sheet":sheet,"row":row_no,"page":1,"order":order,"text":text}
            if text.lower().startswith("uygunsuzluk tespit edilmiş mi"):
                q.update({"answerMeaning":"finding-status","polarity":"status","rule":"Hayır tek başına uygunsuzluk değildir; bulgu varlığı ayrıca değerlendirilir."})
            questions.append(q)

expected_counts = {"destek-kalite":33,"idari-mali-isler":147,"saglik-bakim":66,"excel-income":35,"excel-expense":30}
actual = {source["id"]: sum(1 for q in questions if q["sourceId"] == source["id"]) for source in sources}
if actual != expected_counts or sum(actual[s] for s in ("destek-kalite","idari-mali-isler","saglik-bakim")) != 246 or len(questions) != 311 or len({q["id"] for q in questions}) != 311:
    raise SystemExit(f"Inventory count mismatch; refusing output: {actual}, total={len(questions)}")
for source in sources:
    source["imported"] = actual[source["id"]]
OUT.write_text(json.dumps({"inventoryStatus":"verified-source-question-bank","totalExpected":311,"sources":sources,"criteria":criteria,"questions":questions},ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print(json.dumps({"total":len(questions),"sources":actual,"criteria":len(criteria),"output":str(OUT)},ensure_ascii=False))
