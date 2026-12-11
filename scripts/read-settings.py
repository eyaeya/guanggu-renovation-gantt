"""Read scheduling settings from the live archive without creating a plaintext file."""
import io
import json
import sys
import xml.etree.ElementTree as ET
import zipfile

with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    actual = ET.fromstring(archive.read("Actual.xml"))
    toc = ET.fromstring(archive.read("__TOC.xml"))

for root in (actual, toc):
    for element in root.iter():
        element.tag = element.tag.rsplit("}", 1)[-1]

weekdays = ("sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday")
weekly = [[] for _ in weekdays]
for day in actual.findall(".//schedule/schedule-day"):
    weekday = weekdays.index(day.attrib["day-of-week"])
    weekly[weekday] = sorted(
        [int(span.attrib["start-time"]), int(span.attrib["end-time"])]
        for span in day.findall("time-span")
    )

critical_targets = []
for element in actual.findall("./critical-path"):
    if element.attrib.get("enabled") == "true":
        color = element.find("color")
        critical_targets.append({
            "id": int(element.attrib["root"]),
            "color": dict(color.attrib) if color is not None else None,
            "resources": element.attrib.get("resources") == "true",
        })

print(json.dumps({
    "weekly": weekly,
    "effortHoursPerDay": float(toc.find(".//effort-format").attrib["hours-per-day"]),
    "durationHoursPerDay": float(toc.find(".//duration-format").attrib["hours-per-day"]),
    "criticalTargets": critical_targets,
    "criticalSlack": float(toc.findtext(".//critical-path-slack", "0")),
}))
