"""Infer catalog numbers from file and directory names before requesting metadata."""
import datetime
import re
import unicodedata
from dataclasses import dataclass

SEPARATORS = str.maketrans({ch: "-" for ch in "‐‑‒–—―−﹣"})
NOISE = set("""video vid movie file clip part cd dvd disc disk ep epi episode season vol
volume sample img dsc cam rec screen track fps hevc avc xvid hdr uhd hd fhd fullhd
bluray bdrip web hdtv hvec com www net org torrent bitrate mbps kbps audio aac av ch id
ppv ivi frame chapter stereo dolby""".split())
COMPACT = set("""gachig gajk ssis ssni midv mide ipx ipzz abp abw pred stars start jul
juq dasd dvaj heyzo ipvr prvr vrkm dsvr""".split())
LEFT = r"(?<![A-Za-z0-9])"
RIGHT = r"(?![A-Za-z0-9])"
FC2 = re.compile(LEFT + r"fc2[ ._-]*(?:ppv[ ._-]*)?(\d{2,9})" + RIGHT, re.I)
ALPHA = re.compile(LEFT + r"([A-Za-z]{2,10})([ ._-]*)(\d{2,7})" + RIGHT)
DATE = re.compile(LEFT + r"(\d{6})[-_](\d{2,4})" + RIGHT)
TOKYO = re.compile(LEFT + r"n(\d{4,5})" + RIGHT, re.I)
STUDIO = re.compile(LEFT + r"(\d{2,3})(MIUM|LUXU|GANA|ORE|ARA|SIRO)[ ._-]*(\d{2,7})" + RIGHT, re.I)
KIN8 = re.compile(LEFT + r"KIN8(?:TENGOKU)?[ ._-]*(\d{1,4})" + RIGHT, re.I)
# These catalog families occur with five-digit zero-padded distribution IDs.
PADDED_VR = {"ipvr", "prvr", "vrkm", "dsvr"}
HEYZO_ASSET = re.compile(LEFT + r"HEYZO[-_. ](?:LT|HD|SD)[-_. ](\d{4})" + RIGHT, re.I)
DATE_ASSET = re.compile(LEFT + r"(?:carib(?:beancom)?(?:pr)?|1pondo|10musume)[-_. ](?=\d{6}[-_]\d{2,4}" + RIGHT + ")", re.I)
STRUCTURAL = re.compile(r"BDMV|STREAM|VIDEO_TS|(?:CD|PART|DISC)[ _-]*\d+", re.I)


def valid_date(value):
    for year, month, day in ((value[4:], value[:2], value[2:4]), (value[:2], value[2:4], value[4:])):
        try:
            datetime.date(2000 + int(year), int(month), int(day))
            return True
        except ValueError:
            continue
    return False


def candidates(text):
    text = unicodedata.normalize("NFKC", str(text or "")).translate(SEPARATORS)
    text = re.sub(r"(?i)(?:https?://)?(?:[a-z0-9-]+\.)+[a-z]{2,8}[@!](?=[^/])", " ", text)
    text = DATE_ASSET.sub(" ", text)
    found = []
    for pattern, format_code in (
        (HEYZO_ASSET, lambda m: "HEYZO-" + m[1]),
        (FC2, lambda m: "FC2-" + m[1]),
        (STUDIO, lambda m: m[1] + m[2].upper() + "-" + m[3]),
        (KIN8, lambda m: "KIN8-" + m[1].zfill(4)),
    ):
        found.extend(format_code(match) for match in pattern.finditer(text))
        text = pattern.sub(" ", text)

    for match in ALPHA.finditer(text):
        prefix, separator, digits = match.groups()
        if prefix.lower() in NOISE:
            continue
        if separator or prefix.lower() in COMPACT or (prefix.isupper() and len(digits) >= 3):
            if prefix.lower() in PADDED_VR and len(digits) == 5 and digits.startswith("0"):
                digits = digits.lstrip("0").zfill(3)
            found.append(prefix.upper() + "-" + digits)

    for match in TOKYO.finditer(text):
        if match.start() == 0 or re.search(r"tokyo[ ._-]*hot", text, re.I):
            found.append("n" + match[1])
    found.extend(m[1] + "-" + m[2] for m in DATE.finditer(text) if valid_date(m[1]))
    return list(dict.fromkeys(found))


def identify(text):
    numbers = candidates(text)
    return numbers[0] if len(numbers) == 1 else ""


@dataclass(frozen=True)
class Identification:
    code: str = ""
    conflict: bool = False


def work_directory(path):
    for directory in list(path.parents)[:3]:
        if not STRUCTURAL.fullmatch(directory.name):
            return directory
    return path.parent


def inspect_path(path):
    names = candidates(path.stem)
    if not names and re.fullmatch(r"fc2(?:[-_ ]*ppv)?", path.parent.name, re.I):
        article = re.fullmatch(r"(\d{5,8})(?:[ _.-]+(?:cd|part)\d+)?", path.stem, re.I)
        if article:
            return Identification("FC2-" + article[1])

    parent = identify(work_directory(path).name)
    if parent and names:
        return Identification(parent) if parent in names else Identification(conflict=True)
    if len(names) > 1:
        return Identification(conflict=True)
    return Identification(names[0] if names else parent)


def identify_path(path):
    return inspect_path(path).code
