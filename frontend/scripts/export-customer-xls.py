import json
import re
import sys

import xlrd


def digits(value):
    if isinstance(value, float):
        if value == int(value):
            value = str(int(value))
        else:
            value = str(value)
    return re.sub(r"\D", "", str(value))


def display_phone(value):
    raw = digits(value)
    if not raw or raw == "0":
        return ""
    if raw.startswith("00"):
        return "0" + raw[4:]
    if raw.startswith("49") and len(raw) >= 11:
        return "0" + raw[2:]
    if raw.startswith("0"):
        return raw
    return "0" + raw


def phone_key(value):
    raw = digits(display_phone(value))
    if not raw:
        return None
    if raw.startswith("00"):
        raw = raw[2:]
    if raw.startswith("0"):
        raw = "49" + raw[1:]
    return raw if len(raw) >= 6 else None


def split_person(raw):
    name = re.sub(r"[\s\-]*\+?\d[\d\s\-/]{5,}$", "", str(raw)).strip(" -")
    if not name or name in {"0", "0.0"}:
        return "Kunde", "—"
    parts = name.split()
    if len(parts) < 2:
        return parts[0] if parts else "Kunde", "—"
    return parts[0], " ".join(parts[1:])


def house_number(text):
    match = re.search(r"(\d+\s*[a-zA-Z]?)$", text.strip())
    if not match:
        return ""
    return re.sub(r"\s+", "", match.group(1))


def postal_code(value):
    if isinstance(value, float):
        if value <= 0:
            return ""
        text = str(int(value))
    else:
        text = str(value).strip()
    if not text.isdigit():
        return ""
    if len(text) == 5:
        return text
    if len(text) == 4:
        return text.zfill(5)
    return ""


def note_text(value, city):
    if isinstance(value, float):
        return ""
    text = str(value).strip()
    if text in {"", "0", "0.0"}:
        return ""
    raw = digits(text)
    compact = re.sub(r"\s+", "", text)
    if raw and len(raw) >= 6 and len(raw) >= len(compact) - 1:
        return ""
    if city and text.casefold() == city.casefold():
        return ""
    return text


def main():
    source = sys.argv[1]
    target = sys.argv[2]
    sheet = xlrd.open_workbook(source).sheet_by_index(0)
    with open(target, "w", encoding="utf8") as handle:
        for row in range(1, sheet.nrows):
            city = str(sheet.cell_value(row, 4)).strip()
            if city.endswith(".0"):
                city = city[:-2]
            street = str(sheet.cell_value(row, 2)).strip()
            first, last = split_person(sheet.cell_value(row, 1))
            phone = display_phone(sheet.cell_value(row, 6))
            extra_parts = []
            remark = note_text(sheet.cell_value(row, 7), city)
            region = note_text(sheet.cell_value(row, 5), city)
            if remark:
                extra_parts.append(remark)
            if region and region.casefold() not in {part.casefold() for part in extra_parts}:
                extra_parts.append(region)
            if not street and not phone and first == "Kunde":
                continue
            handle.write(json.dumps({
                "firstName": first,
                "lastName": last,
                "phone": phone,
                "phoneKey": phone_key(phone),
                "street": street,
                "houseNumber": house_number(street),
                "postalCode": postal_code(sheet.cell_value(row, 3)),
                "city": city,
                "extra": " · ".join(extra_parts)[:300],
            }, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
