#!/usr/bin/env python3
"""Validate the structure and top-level object bounds of an editable PPTX."""
import argparse
import hashlib
import json
import math
import posixpath
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship"
TRANSFORMS = ("p:spPr/a:xfrm", "p:xfrm", "p:grpSpPr/a:xfrm")


def target_part(folder, relationship):
    target = relationship.attrib["Target"].split("#", 1)[0]
    return posixpath.normpath(posixpath.join(folder, target)).lstrip("/")


def check_bounds(slide, slide_number, canvas, errors):
    tree = slide.find("p:cSld/p:spTree", NS)
    if tree is None:
        errors.append(f"Slide {slide_number}: missing shape tree")
        return

    for obj in tree:
        transform = None
        for path in TRANSFORMS:
            transform = obj.find(path, NS)
            if transform is not None:
                break
        if transform is None:
            continue
        offset = transform.find("a:off", NS)
        extent = transform.find("a:ext", NS)
        if offset is None or extent is None:
            continue
        x, y = (int(offset.attrib[key]) for key in ("x", "y"))
        w, h = (int(extent.attrib[key]) for key in ("cx", "cy"))
        props = obj.find("./*/p:cNvPr", NS)
        name = props.get("name", obj.tag) if props is not None else obj.tag
        if min(w, h) < 0:
            errors.append(f"Slide {slide_number}: negative size for {name}")
            continue
        angle = math.radians(int(transform.get("rot", "0")) / 60000)
        half_w = (abs(w * math.cos(angle)) + abs(h * math.sin(angle))) / 2
        half_h = (abs(w * math.sin(angle)) + abs(h * math.cos(angle))) / 2
        center_x, center_y = x + w / 2, y + h / 2
        tolerance = 1  # EMU rounding
        if (center_x - half_w < -tolerance or center_y - half_h < -tolerance
                or center_x + half_w > canvas[0] + tolerance
                or center_y + half_h > canvas[1] + tolerance):
            errors.append(f"Slide {slide_number}: {name} extends outside the canvas")


# Visible copy is checked against the saved XML, independently of composition.
# Numeric data may be represented by geometry alone (e.g. histogram bins).
FIELDS = {
    "C01": "text subtitle date align calibration", "C02": "text subtitle date align calibration photo mode",
    "D01": "label items active", "D03": "text mode",
    "T01": "title heading text sub photo emphasis emphasisLines", "T02": "title photos items text details",
    "T03": "title items mode emphasis", "T04": "title items text emphasis", "T05": "title text entries result",
    "T06": "title rowHeader headers rows note focus focusRow focusColumn", "T07": "title value unit text",
    "T08": "title text series max note mode chartAlt", "T09": "title text series max note pieSeries pieTitle barTitle chartAlt",
    "T10": "title text note datasets xRange yRange xLabel yLabel showValues",
    "T11": "title text note datasets xRange yRange xLabel yLabel",
    "T12": "title text note headers rows max xLabel showTotals", "T13": "title text note bins max xLabel yLabel showValues",
    "T14": "title text note items", "T15": "title text note items",
    "U01": "lead text emphasis mode paragraphs accentPrefix", "U02": "lead text photo mode",
    "U03": "lead text photo mode", "U04": "text", "U05": "items text", "U06": "items", "O01": "title items",
}
COMMON = set("id layout language source sourceIds creditsOnSlide".split())
COPY = set("title subtitle text sub items details rowHeader headers rows entries result value unit note series pieSeries barTitle pieTitle xLabel yLabel lead paragraphs label".split())
PALETTE = set("""0563c1 151515 191919 2c2c2c 333333 424242 484848 4a4a4a 6b6b6b 707070 727272
777777 8b8b8b 91292a 929292 969696 979797 9b9b9b a3a3a3 a6a6a6 ababab b8b8b8 bfbfbf
c6c6c6 cccee0 d0d0d0 d5d5d5 dadada dedede e1e1e1 e2e2e2 e5e5e5 eeeeee ffffff""".split())


def normal(text):
    return "".join(text.replace(" • ", " · ").split())


def strings(value):
    if isinstance(value, str):
        yield normal(value)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


def check_copy(slide, spec, brand, theme, errors):
    layout = spec["layout"]
    prefix = f'Slide {spec["id"]}: '
    for field in spec.keys() - COMMON - set(FIELDS[layout].split()):
        errors.append(prefix + "unsupported field " + field)
    expected = []
    for field in spec.keys() & COPY:
        if layout != "O01" or field != "items":
            expected.extend(strings(spec[field]))
    for dataset in spec.get("datasets", []):
        if dataset.keys() - {"label", "points"}:
            errors.append(prefix + "unsupported dataset field")
        expected.append(normal(dataset["label"]))
    if layout != "D03" and brand:
        expected.append(normal(brand))
    actual = normal("".join(t.text or "" for t in slide.findall(".//a:t", NS)))
    for text in sorted(expected, key=len, reverse=True):
        if text and text not in actual:
            errors.append(prefix + "missing text " + text[:60])
        actual = actual.replace(text, "|", 1)
    for tag in ("latin", "ea", "cs"):
        for font in slide.findall(f".//a:{tag}", NS):
            if font.get("typeface") not in {"Arial", "Helvetica Neue", "Yu Gothic", theme.get("font", "Yu Gothic")}:
                errors.append(prefix + "unexpected font " + str(font.get("typeface")))
                break
    for color in slide.findall(".//a:srgbClr", NS):
        if color.get("val", "").lower() not in PALETTE and color.get("val", "").lower() != theme.get("ink", "#333333")[1:].lower():
            errors.append(prefix + "unexpected colour " + str(color.get("val")))
            break


def check(path, expected_count, expected_width, expected_height, source=None, digest=None):
    visible = hashlib.sha256()
    errors = []
    with ZipFile(path) as package:
        damaged = package.testzip()
        if damaged:
            return 0, [f"Corrupt ZIP member: {damaged}"]
        members = set(package.namelist())

        def xml(name):
            return ET.fromstring(package.read(name))

        # Internal references are relative to each part owning the .rels file.
        for name in sorted(m for m in members if m.endswith(".rels")):
            folder = posixpath.dirname(posixpath.dirname(name))
            for relationship in xml(name).findall(REL):
                if relationship.get("TargetMode") == "External":
                    continue
                part = target_part(folder, relationship)
                if part not in members:
                    errors.append(f"{name}: missing target {part}")

        presentation = xml("ppt/presentation.xml")
        relationships = {
            rel.attrib["Id"]: rel
            for rel in xml("ppt/_rels/presentation.xml.rels").findall(REL)
        }
        size = presentation.find("p:sldSz", NS)
        if size is None:
            return 0, errors + ["Missing slide dimensions"]
        canvas = tuple(int(size.attrib[key]) for key in ("cx", "cy"))
        if canvas != (expected_width * 9525, expected_height * 9525):
            errors.append(f"Canvas is {canvas} EMU, expected {expected_width} × {expected_height} px")
        slide_ids = presentation.findall("p:sldIdLst/p:sldId", NS)
        if not slide_ids:
            errors.append("Presentation contains no slides")
        if expected_count is not None and len(slide_ids) != expected_count:
            errors.append(f"Expected {expected_count} slides, found {len(slide_ids)}")

        slide_parts = set()
        for index, entry in enumerate(slide_ids, 1):
            rel_id = entry.attrib[f"{{{NS['r']}}}id"]
            relationship = relationships.get(rel_id)
            if relationship is None:
                errors.append(f"Slide {index}: missing presentation relationship {rel_id}")
                continue
            if (relationship.get("Type") != f"{NS['r']}/slide"
                    or relationship.get("TargetMode") == "External"):
                errors.append(f"Slide {index}: {rel_id} is not an internal slide relationship")
                continue
            name = target_part("ppt", relationship)
            if name in slide_parts:
                errors.append(f"Slide {index}: repeated slide part {name}")
                continue
            slide_parts.add(name)
            if name in members:
                slide = xml(name)
                if slide.tag != f"{{{NS['p']}}}sld":
                    errors.append(f"Slide {index}: {name} is not a slide part")
                    continue
                check_bounds(slide, index, canvas, errors)
                if digest:
                    visible.update(b"\0")
                    for node in slide.findall(".//a:t", NS):
                        visible.update((node.text or "").replace("\r", "").replace("\n", "").encode("utf8"))
                if source and index <= len(source["slides"]):
                    check_copy(slide, source["slides"][index-1], source.get("branding", ""), source.get("theme") or {}, errors)
    if digest and visible.hexdigest() != digest:
        errors.append("Saved text differs from composed text")
    return len(slide_ids), errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pptx", type=Path)
    parser.add_argument("--slides", type=int, help="Expected slide count")
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    parser.add_argument("--source", type=Path, help="Verify visible copy and theme against deck JSON")
    parser.add_argument("--digest", help="SHA-256 of composed slide text")
    args = parser.parse_args()
    try:
        source = json.loads(args.source.read_text(encoding="utf8")) if args.source else None
        count, errors = check(args.pptx, args.slides, args.width, args.height, source, args.digest)
        if source:
            if source.get("expectedSlides", count) != count:
                errors.append("Requested slide count differs from output")
            if len(source["slides"]) != count:
                errors.append("Source slide count differs from output")
            for field in source.keys() - {"version", "title", "language", "branding", "theme", "sources", "slides", "expectedSlides", "preserveOrder", "focal"}:
                errors.append("Unsupported deck field " + field)
    except (OSError, BadZipFile, ET.ParseError, KeyError, ValueError) as exc:
        print(f"{args.pptx}: {exc}", file=sys.stderr)
        return 1
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"PASS {args.pptx.name}: {count} slides, {args.width} × {args.height}, package and object bounds")
    return 0


if __name__ == "__main__":
    sys.exit(main())
